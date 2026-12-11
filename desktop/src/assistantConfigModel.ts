import type {
  AlertsSniperToolResult,
  AppActionExecutionReceipt,
  AppActionProposalPlan,
  ArbitrationToolResult,
  ExtendedAppControlResult,
} from './assistant/appCapabilitiesModel.ts';
import type {
  CustomOrdisToolRecord,
  CustomOrdisToolUpsertInput,
  OrdisStandingWatcherRecord,
  OrdisStandingWatcherUpsertInput,
  SandboxAuditTrace,
  ToolVerificationReport,
  WidgetSandboxSpec,
} from './assistant/agentNative/contractsModel.ts';
import type {
  MarketOrderActionPlan,
  MarketOrderExecutionReceipt,
} from './assistantMarketModel.ts';
import type {
  AssistantAppPage,
  AssistantMarketTradeTarget,
  AssistantToolName,
  AssistantToolResponse,
  DailyPriority,
  PlanFarmingRoute,
} from './assistantModel.ts';
import type {
  MissingPurchaseItemPlan,
  ResolvedBuildLoadout,
} from './assistant/loadoutModel.ts';
import type {
  WebSearchResponse,
  WebSearchResultItem,
} from './assistant/webSearchModel.ts';
import { validateWikiUrl, type WikiLanguage, type WikiProvider } from './wiki.ts';

export const ASSISTANT_SAVED_KEY_SENTINEL = '__TENNO_SAVED_KEY__';
export const ASSISTANT_SAVED_KEY_PREFIX = '__TENNO_SAVED_KEY:';
export const ASSISTANT_SAVED_KEY_SUFFIX = '__';
export const ASSISTANT_CONFIG_STORAGE_KEY = 'tennoledger.assistant.config.v1';
export const ASSISTANT_PROFILES_STORAGE_KEY = 'tennoledger.assistant.profiles.v2';
export const ASSISTANT_CONFIG_UPDATED_EVENT = 'myframe-assistant-config-updated';

export const ASSISTANT_PROVIDER_ENV_VARS: Readonly<Record<string, readonly string[]>> = {
  deepseek: ['DEEPSEEK_API_KEY'],
  openai: ['OPENAI_API_KEY'],
  anthropic: ['ANTHROPIC_API_KEY'],
  google: ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY'],
  qwen: ['DASHSCOPE_API_KEY', 'QWEN_API_KEY'],
  kimi: ['MOONSHOT_API_KEY', 'KIMI_API_KEY'],
  glm: ['ZHIPUAI_API_KEY', 'GLM_API_KEY', 'BIGMODEL_API_KEY'],
  siliconflow: ['SILICONFLOW_API_KEY'],
  openrouter: ['OPENROUTER_API_KEY'],
  groq: ['GROQ_API_KEY'],
  xai: ['XAI_API_KEY'],
  volcengine: ['ARK_API_KEY', 'VOLCENGINE_API_KEY'],
  minimax: ['MINIMAX_API_KEY'],
};

/**
 * Official domain suffixes enforced by Rust `assistant_proxy::allowed_host_suffixes_for_profile`
 * when binding saved DPAPI keys for built-in provider presets.
 */
export const OFFICIAL_PRESET_HOST_SUFFIXES: Readonly<Record<string, readonly string[]>> = {
  deepseek: ['deepseek.com'],
  openai: ['openai.com'],
  anthropic: ['anthropic.com'],
  google: ['generativelanguage.googleapis.com'],
  qwen: ['dashscope.aliyuncs.com', 'dashscope-intl.aliyuncs.com'],
  kimi: ['moonshot.cn', 'moonshot.ai'],
  glm: ['bigmodel.cn', 'z.ai'],
  siliconflow: ['siliconflow.cn', 'siliconflow.com'],
  openrouter: ['openrouter.ai'],
  groq: ['groq.com'],
  xai: ['x.ai'],
  volcengine: ['volces.com'],
  minimax: ['minimaxi.com', 'minimax.io'],
};

function hostMatchesAllowedSuffix(host: string, allowedSuffix: string): boolean {
  const normalized = host.replace(/\.+$/, '').toLowerCase();
  const suffix = allowedSuffix.toLowerCase();
  return (
    normalized === suffix ||
    (normalized.length > suffix.length &&
      normalized.endsWith(suffix) &&
      normalized.charAt(normalized.length - suffix.length - 1) === '.')
  );
}

export function getOfficialPresetHostWarning(
  config: Pick<AssistantConfig, 'presetId' | 'baseUrl'>,
): { mismatch: boolean; host?: string; expectedDomains?: readonly string[] } {
  const expectedDomains = OFFICIAL_PRESET_HOST_SUFFIXES[config.presetId];
  if (!expectedDomains || expectedDomains.length === 0) {
    return { mismatch: false };
  }
  const trimmed = config.baseUrl.trim();
  if (!trimmed) {
    return { mismatch: false };
  }
  let host: string;
  try {
    host = new URL(trimmed).hostname.replace(/\.+$/, '').toLowerCase();
  } catch {
    return { mismatch: false };
  }
  if (!host) {
    return { mismatch: false };
  }
  const matched = expectedDomains.some(suffix => hostMatchesAllowedSuffix(host, suffix));
  if (matched) {
    return { mismatch: false, host, expectedDomains };
  }
  return {
    mismatch: true,
    host,
    expectedDomains,
  };
}

export function getProviderEnvVarHints(presetId: string): readonly string[] {
  return Object.prototype.hasOwnProperty.call(ASSISTANT_PROVIDER_ENV_VARS, presetId)
    ? ASSISTANT_PROVIDER_ENV_VARS[presetId]
    : [];
}

export function buildProfileKeySentinel(profileId: string): string {
  const safe = profileId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  if (!safe) return ASSISTANT_SAVED_KEY_SENTINEL;
  return `${ASSISTANT_SAVED_KEY_PREFIX}${safe}${ASSISTANT_SAVED_KEY_SUFFIX}`;
}

export type AssistantProtocol = 'openai-compatible' | 'openai' | 'anthropic' | 'google';

export type AssistantPresetId =
  | 'deepseek'
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'qwen'
  | 'kimi'
  | 'glm'
  | 'siliconflow'
  | 'openrouter'
  | 'groq'
  | 'xai'
  | 'volcengine'
  | 'minimax'
  | 'ollama'
  | 'lmstudio'
  | 'custom';

export type AssistantProviderPreset = {
  id: AssistantPresetId;
  nameZh: string;
  nameEn: string;
  protocol: AssistantProtocol;
  baseUrl: string;
  defaultModel: string;
  requiresApiKey: boolean;
  suggestedModels?: readonly string[];
};

export type AssistantModelAvailability =
  | 'available'
  | 'busy'
  | 'quota_exhausted'
  | 'not_found'
  | 'unavailable'
  | 'unknown';

export type AssistantRemoteModel = {
  id: string;
  label: string;
  ownedBy?: string;
  contextLength?: number;
  pricingPerMillion?: {
    input: number;
    output: number;
  };
  availability?: AssistantModelAvailability;
  availabilityNote?: string;
  latencyMs?: number;
};

export type AssistantModelsEndpointRequest = {
  url: string;
  headers: Record<string, string>;
  fallbackUrls?: string[];
};

export type AssistantReasoningEffort = 'low' | 'medium' | 'high';

export type AssistantProxyMode = 'auto' | 'direct' | 'custom' | 'env';

export const ASSISTANT_PROXY_MODES: readonly {
  id: AssistantProxyMode;
  labelZh: string;
  labelEn: string;
}[] = [
  { id: 'auto', labelZh: '自动（系统代理 / TUN）', labelEn: 'Auto (System Proxy / TUN)' },
  { id: 'direct', labelZh: '直连（绕过代理）', labelEn: 'Direct (Bypass Proxy)' },
  { id: 'custom', labelZh: '自定义代理地址', labelEn: 'Custom Proxy URL' },
  { id: 'env', labelZh: '环境变量（HTTP_PROXY）', labelEn: 'Environment (HTTP_PROXY)' },
] as const;

export type AgenticVisionConsent = 'off' | 'warframe_only' | 'active_window';

export type AssistantConfig = {
  presetId: AssistantPresetId;
  protocol: AssistantProtocol;
  baseUrl: string;
  model: string;
  requiresApiKey: boolean;
  proxyMode?: AssistantProxyMode;
  proxyUrl?: string;
  allowPrivateNetwork?: boolean;
  fallbackModelId?: string;
  fastModelId?: string;
  temperature?: number;
  reasoningEffort?: AssistantReasoningEffort;
  semanticMemoryEnabled?: boolean;
  episodicMemoryEnabled?: boolean;
  proactiveLlmEnabled?: boolean;
  agenticVisionConsent?: AgenticVisionConsent;
  embeddingMode?: AssistantEmbeddingMode;
  embeddingModelId?: string;
};

export type AssistantEmbeddingMode = 'local_hybrid' | 'api_hybrid';

export type AssistantToolCallingSupport = 'supported' | 'unsupported' | 'unknown';

export type AssistantProfileCapabilities = {
  toolCalling?: AssistantToolCallingSupport;
  checkedAt?: string;
  checkedModel?: string;
};

export type AssistantProfile = AssistantConfig & {
  id: string;
  capabilities?: AssistantProfileCapabilities;
};

export type AssistantConfigStoreV2 = {
  version: 2;
  activeProfileId: string;
  profiles: Record<string, AssistantProfile>;
  persona: 'ordis' | 'concise';
  showDeveloperTrace: boolean;
};

export type AssistantConfigErrorField = 'baseUrl' | 'model' | 'apiKey' | 'proxyUrl';

export type AssistantConfigError = {
  field: AssistantConfigErrorField;
  code: string;
  messageZh: string;
  messageEn: string;
};

export type AssistantConfigValidation = {
  ok: boolean;
  errors: AssistantConfigError[];
};

export type AssistantExtendedToolResponse =
  | { ok: true; tool: 'web_search'; data: WebSearchResponse }
  | { ok: false; tool: 'web_search'; error: string }
  | { ok: true; tool: 'propose_build_loadout'; data: { loadout: ResolvedBuildLoadout; warnings: string[] } }
  | { ok: false; tool: 'propose_build_loadout'; error: string }
  | {
      ok: true;
      tool: 'prepare_missing_purchases';
      data: {
        title: string;
        items: MissingPurchaseItemPlan[];
        playerPlatinum: number | null;
      };
    }
  | { ok: false; tool: 'prepare_missing_purchases'; error: string }
  | {
      ok: true;
      tool: 'manage_loadouts';
      data: {
        action: 'list' | 'compare' | 'save' | 'rename' | 'delete';
        totalSaved: number;
        affectedId?: string;
        proposalPlan?: AppActionProposalPlan;
        loadouts: {
          id: string;
          title: string;
          equipmentId: string;
          equipmentName: string;
          modCount: number;
          sourceLabel?: string;
          shareCode: string;
          updatedAtMs: number;
          mods?: string[];
        }[];
      };
    }
  | { ok: false; tool: 'manage_loadouts'; error: string }
  | {
      ok: true;
      tool: 'manage_arbitrations';
      data: ArbitrationToolResult;
    }
  | { ok: false; tool: 'manage_arbitrations'; error: string }
  | {
      ok: true;
      tool: 'manage_alerts_and_snipers';
      data: AlertsSniperToolResult;
    }
  | { ok: false; tool: 'manage_alerts_and_snipers'; error: string }
  | {
      ok: true;
      tool: 'propose_app_actions';
      data: {
        plan: AppActionProposalPlan;
      };
    }
  | { ok: false; tool: 'propose_app_actions'; error: string }
  | {
      ok: true;
      tool: 'extended_app_control';
      data: ExtendedAppControlResult;
    }
  | { ok: false; tool: 'extended_app_control'; error: string }
  | {
      ok: true;
      tool: 'extended_account_query';
      data: {
        dataset: 'inventory_changes' | 'trade_inbox' | 'routine';
        payload: unknown;
      };
    }
  | { ok: false; tool: 'extended_account_query'; error: string }
  | {
      ok: true;
      tool: 'extended_market_read';
      data: {
        kind: 'market_analytics' | 'riven_comps';
        weapon?: string;
        weaponSlug?: string;
        payload: unknown;
      };
    }
  | { ok: false; tool: 'extended_market_read'; error: string }
  | {
      ok: true;
      tool: 'ordis_perform';
      data: {
        performed: boolean;
        cueId: string;
        beats: number;
        steps: readonly unknown[];
      };
    }
  | { ok: false; tool: 'ordis_perform'; error: string }
  | { ok: true; tool: 'manage_memory'; data: Record<string, unknown> }
  | { ok: false; tool: 'manage_memory'; error: string }
  | { ok: true; tool: 'manage_goals'; data: Record<string, unknown> }
  | { ok: false; tool: 'manage_goals'; error: string }
  | { ok: true; tool: 'inspect_game_screen'; data: Record<string, unknown> }
  | {
      ok: false;
      tool: 'inspect_game_screen';
      error: string;
      consentRequired?: boolean;
      messageZh?: string;
      messageEn?: string;
    }
  | { ok: true; tool: 'search_past_sessions'; data: Record<string, unknown> }
  | { ok: false; tool: 'search_past_sessions'; error: string }
  | { ok: true; tool: 'compare_riven_rolls'; data: RivenComparisonResult }
  | { ok: false; tool: 'compare_riven_rolls'; error: string }
  | {
      ok: true;
      tool: 'sandbox_exec';
      data: {
        purpose: string;
        value: unknown;
        trace: SandboxAuditTrace;
      };
    }
  | { ok: false; tool: 'sandbox_exec'; error: string }
  | {
      ok: true;
      tool: 'tool_forge';
      data: {
        action: string;
        saved?: boolean;
        toolRecord?: CustomOrdisToolRecord;
        watcherRecord?: OrdisStandingWatcherRecord;
        pendingToolCandidate?: CustomOrdisToolUpsertInput;
        pendingWatcherCandidate?: OrdisStandingWatcherUpsertInput;
        rawCandidateArgs?: Record<string, unknown>;
        verificationReport?: ToolVerificationReport;
        tools?: CustomOrdisToolRecord[];
        watchers?: OrdisStandingWatcherRecord[];
        deleted?: boolean;
      };
    }
  | {
      ok: false;
      tool: 'tool_forge';
      error: string;
      verificationReport?: ToolVerificationReport;
      pendingToolCandidate?: CustomOrdisToolUpsertInput;
      pendingWatcherCandidate?: OrdisStandingWatcherUpsertInput;
      rawCandidateArgs?: Record<string, unknown>;
    }
  | { ok: true; tool: 'semantic_ui'; data: Record<string, unknown> }
  | { ok: false; tool: 'semantic_ui'; error: string }
  | {
      ok: true;
      tool: 'delegate_subtask';
      data: {
        objective: string;
        findings: string;
        toolCallCount: number;
      };
    }
  | { ok: false; tool: 'delegate_subtask'; error: string };

export type RivenRollStatInput = {
  stat: string;
  value: number;
};

export type RivenRollStatBreakdown = {
  stat: string;
  value: number;
  impact: number;
  verdict: 'meta' | 'good' | 'neutral' | 'harmless_neg' | 'harmful_neg';
};

export type RivenRollEvaluation = {
  label: string;
  stats: RivenRollStatInput[];
  score: number;
  grade: 'S+' | 'S' | 'A' | 'B' | 'C' | 'D';
  positiveScore: number;
  negativeBonus: number;
  negativePenalty: number;
  harmlessNegative: boolean;
  breakdown: RivenRollStatBreakdown[];
};

export type RivenComparisonResult = {
  weapon: string;
  disposition?: number;
  rollA: RivenRollEvaluation;
  rollB: RivenRollEvaluation;
  winner: 'A' | 'B' | 'tie';
  margin: number;
  summaryZh: string;
  summaryEn: string;
};

export type AssistantToolRunRecord = {
  tool:
    | AssistantToolName
    | 'web_search'
    | 'propose_build_loadout'
    | 'prepare_missing_purchases'
    | 'manage_loadouts'
    | 'manage_memory'
    | 'manage_goals'
    | 'inspect_game_screen'
    | 'search_past_sessions'
    | 'ordis_perform'
    | string;
  args?: unknown;
  result: AssistantToolResponse | AssistantExtendedToolResponse;
};

export type AssistantWikiCard = {
  kind: 'wiki';
  id: string;
  title: string;
  subtitle?: string;
  provider: WikiProvider;
  url: string;
  direct: boolean;
  opened?: boolean;
};

export type AssistantFarmRouteCard = {
  kind: 'farm_route';
  id: string;
  location: string;
  rotation: string | null;
  sourceKind: PlanFarmingRoute['sourceKind'];
  targetCount: number;
  combinedChance: number | null;
  suggested: boolean;
  rewards: {
    itemId: string;
    name: string;
    zh?: string;
    missing: number;
    bestChance: number | null;
  }[];
};

export type AssistantDailyPriorityCard = {
  kind: 'daily_priority';
  id: string;
  priorityKind: DailyPriority['kind'];
  urgency: DailyPriority['urgency'];
  title: string;
  detail: string;
};

export type AssistantItemInspectCard = {
  kind: 'item_inspect';
  id: string;
  itemId: string;
  name: string;
  zh?: string;
  category?: string;
  prime?: boolean;
  vaulted?: boolean | null;
  owned: number | null;
  mastered: boolean | null;
  favorite: boolean;
  price: number | null;
  relicCount: number;
  wikiUrl?: string;
  wikiProvider?: WikiProvider;
  tradeTarget?: AssistantMarketTradeTarget;
};

export type AssistantMasteryCard = {
  kind: 'mastery_summary';
  id: string;
  masteryRank: number | null;
  percent: number | null;
  remainingXp: number | null;
  primeCompletionPercent: number | null;
  highlights: {
    group: 'ready' | 'relics' | 'cheapest';
    itemId: string;
    name: string;
    zh?: string;
    detail: string;
  }[];
};

export type AssistantRelicCard = {
  kind: 'relic_plan';
  id: string;
  base: string;
  name: string;
  era: string;
  vaulted: boolean | null;
  owned: number | null;
  expectedPlatinum?: number | null;
  expectedDucats?: number | null;
  favoriteMatch?: boolean;
  rewards: {
    itemId: string;
    name: string;
    zh?: string;
    chanceLabel: string;
    price?: number | null;
  }[];
};

export type AssistantValuationCard = {
  kind: 'valuation_summary';
  id: string;
  platinum: number | null;
  ducats: number | null;
  completeSetsTotal: number | null;
  duplicatesOnlyTotal: number | null;
  completeSetsCount: number;
  topHighlights: {
    label: string;
    valueLabel: string;
  }[];
};

export type AssistantActionNoticeCard = {
  kind: 'action_notice';
  id: string;
  actionKind: 'favorites' | 'navigate' | 'market_status';
  title: string;
  detail: string;
  navigateTarget?: { page: AssistantAppPage; view?: string };
  tradeTarget?: AssistantMarketTradeTarget;
};

export type AssistantTodoActionCard = {
  kind: 'todo_action';
  id: string;
  action: 'list' | 'add' | 'update' | 'increment' | 'complete' | 'remove' | 'reorder';
  saved: boolean;
  title: string;
  detail: string;
  todoId?: string;
  status?: 'ready' | 'waiting' | 'completed';
  isTriggeredWindow?: boolean;
  badgeZh?: string;
  badgeEn?: string;
  current?: number;
  target?: number;
  readyNowCount: number;
  totalCount: number;
};

export type AssistantMarketBookCard = {
  kind: 'market_book';
  id: string;
  slug: string;
  nameZh: string;
  nameEn: string;
  platform: string;
  rank?: number;
  subtype?: string;
  owned: number | null;
  lowestIngameSell: number | null;
  highestIngameBuy: number | null;
  spread: number | null;
  suggestedCompetitiveSell: number | null;
  totalIngameSellers: number;
  totalIngameBuyers: number;
  priceSparkline?: number[];
  tradeTarget?: AssistantMarketTradeTarget;
};

export type AssistantMarketPlanCard = {
  kind: 'market_plan';
  id: string;
  needsLogin?: boolean;
  error?: string;
  plan?: MarketOrderActionPlan;
  executionReceipt?: MarketOrderExecutionReceipt;
  executionReceipts?: Record<string, MarketOrderExecutionReceipt>;
  executionPhase?: 'completed' | 'cancelled';
};

export type AssistantAyaExchangeCard = {
  kind: 'aya_exchange';
  id: string;
  active: boolean;
  rotationCountdown: string;
  totalAya: number | null;
  voidTraces: number | null;
  maxRefinableRadiants: number | null;
  bestTotalEstimatedPlatinum: number | null;
  topPicks: {
    relicBase: string;
    era: string;
    ayaCost: number;
    bestPlatPerAya: number;
    radsharePlatPerAya: number;
    directSellPlatPerAya: number | null;
    bestStrategy: 'radshare' | 'direct_sell' | 'intact_share' | 'hold_for_next_rotation';
    relicSlug: string | null;
    missingFavoriteCount: number;
  }[];
};

export type AssistantWebSearchCard = {
  kind: 'web_search';
  id: string;
  query: string;
  usedLayer: WebSearchResponse['usedLayer'];
  results: WebSearchResultItem[];
  proxyHint?: 'international_unreachable';
  unsupportedSiteFocus?: 'overframe' | 'youtube';
  degradedNote?: string;
  noticeZh?: string;
  noticeEn?: string;
};

export type AssistantBuildLoadoutCard = {
  kind: 'build_loadout';
  id: string;
  loadout: ResolvedBuildLoadout;
  warnings?: string[];
  adopted?: boolean;
  adoptedDraftId?: string;
};

export type AssistantMissingPurchaseCard = {
  kind: 'missing_purchase';
  id: string;
  title: string;
  items: MissingPurchaseItemPlan[];
  playerPlatinum: number | null;
};

export type AssistantAppActionProposalCard = {
  kind: 'app_action_proposal';
  id: string;
  plan: AppActionProposalPlan;
  executionReceipts?: Record<string, AppActionExecutionReceipt>;
  executionPhase?: 'completed' | 'cancelled';
};

export type AssistantRivenCompareCard = {
  kind: 'riven_compare';
  id: string;
  comparison: RivenComparisonResult;
};

export type AssistantWidgetSandboxCard = {
  kind: 'widget_sandbox';
  id: string;
  spec: WidgetSandboxSpec;
  auditTrace?: SandboxAuditTrace;
  pinnedToPalette?: boolean;
};

export type AssistantToolForgeVerificationCard = {
  kind: 'tool_forge_verification';
  id: string;
  target:
    | { kind: 'tool'; record: CustomOrdisToolRecord | CustomOrdisToolUpsertInput }
    | { kind: 'watcher'; record: OrdisStandingWatcherRecord | OrdisStandingWatcherUpsertInput };
  report: ToolVerificationReport | null;
  auditTrace?: SandboxAuditTrace;
  rawCandidateArgs?: Record<string, unknown>;
  pinnedToPalette?: boolean;
};

export type AssistantResultCard =
  | AssistantWikiCard
  | AssistantFarmRouteCard
  | AssistantDailyPriorityCard
  | AssistantItemInspectCard
  | AssistantMasteryCard
  | AssistantRelicCard
  | AssistantValuationCard
  | AssistantActionNoticeCard
  | AssistantTodoActionCard
  | AssistantMarketBookCard
  | AssistantMarketPlanCard
  | AssistantAyaExchangeCard
  | AssistantWebSearchCard
  | AssistantBuildLoadoutCard
  | AssistantMissingPurchaseCard
  | AssistantAppActionProposalCard
  | AssistantRivenCompareCard
  | AssistantWidgetSandboxCard
  | AssistantToolForgeVerificationCard;

export const ASSISTANT_PROTOCOLS: readonly {
  id: AssistantProtocol;
  labelZh: string;
  labelEn: string;
}[] = [
  { id: 'openai-compatible', labelZh: 'OpenAI 兼容接口', labelEn: 'OpenAI-Compatible' },
  { id: 'openai', labelZh: 'OpenAI 官方接口', labelEn: 'OpenAI' },
  { id: 'anthropic', labelZh: 'Anthropic Claude', labelEn: 'Anthropic' },
  { id: 'google', labelZh: 'Google Gemini', labelEn: 'Google Gemini' },
] as const;

export const ASSISTANT_PROVIDER_PRESETS: readonly AssistantProviderPreset[] = [
  {
    id: 'deepseek',
    nameZh: 'DeepSeek（深度求索）',
    nameEn: 'DeepSeek',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: '',
    requiresApiKey: true,
  },
  {
    id: 'openai',
    nameZh: 'OpenAI',
    nameEn: 'OpenAI',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: '',
    requiresApiKey: true,
  },
  {
    id: 'anthropic',
    nameZh: 'Anthropic Claude',
    nameEn: 'Anthropic Claude',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: '',
    requiresApiKey: true,
  },
  {
    id: 'google',
    nameZh: 'Google Gemini',
    nameEn: 'Google Gemini',
    protocol: 'google',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: '',
    requiresApiKey: true,
  },
  {
    id: 'qwen',
    nameZh: '通义千问（DashScope）',
    nameEn: 'Qwen (DashScope)',
    protocol: 'openai-compatible',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: '',
    requiresApiKey: true,
  },
  {
    id: 'kimi',
    nameZh: 'Kimi（月之暗面 Moonshot）',
    nameEn: 'Kimi (Moonshot)',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: '',
    requiresApiKey: true,
  },
  {
    id: 'glm',
    nameZh: '智谱 GLM',
    nameEn: 'Zhipu GLM',
    protocol: 'openai-compatible',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: '',
    requiresApiKey: true,
  },
  {
    id: 'siliconflow',
    nameZh: '硅基流动（SiliconFlow）',
    nameEn: 'SiliconFlow',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: '',
    requiresApiKey: true,
  },
  {
    id: 'openrouter',
    nameZh: 'OpenRouter',
    nameEn: 'OpenRouter',
    protocol: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: '',
    requiresApiKey: true,
  },
  {
    id: 'groq',
    nameZh: 'Groq',
    nameEn: 'Groq',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: '',
    requiresApiKey: true,
  },
  {
    id: 'xai',
    nameZh: 'xAI Grok',
    nameEn: 'xAI Grok',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: '',
    requiresApiKey: true,
  },
  {
    id: 'volcengine',
    nameZh: '火山方舟 / 豆包',
    nameEn: 'Volcengine Ark (Doubao)',
    protocol: 'openai-compatible',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: '',
    requiresApiKey: true,
  },
  {
    id: 'minimax',
    nameZh: 'MiniMax',
    nameEn: 'MiniMax',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.minimaxi.com/v1',
    defaultModel: '',
    requiresApiKey: true,
  },
  {
    id: 'ollama',
    nameZh: 'Ollama（本地模型）',
    nameEn: 'Ollama (Local)',
    protocol: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: '',
    requiresApiKey: false,
  },
  {
    id: 'lmstudio',
    nameZh: 'LM Studio（本地模型）',
    nameEn: 'LM Studio (Local)',
    protocol: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:1234/v1',
    defaultModel: '',
    requiresApiKey: false,
  },
  {
    id: 'custom',
    nameZh: '自定义（OpenAI 兼容）',
    nameEn: 'Custom (OpenAI-Compatible)',
    protocol: 'openai-compatible',
    baseUrl: '',
    defaultModel: '',
    requiresApiKey: false,
  },
] as const;

const PRESET_MAP: ReadonlyMap<AssistantPresetId, AssistantProviderPreset> = new Map(
  ASSISTANT_PROVIDER_PRESETS.map(preset => [preset.id, preset]),
);

const VALID_PROTOCOLS: ReadonlySet<string> = new Set(ASSISTANT_PROTOCOLS.map(p => p.id));

export function getAssistantPreset(presetId: string): AssistantProviderPreset | undefined {
  return PRESET_MAP.get(presetId as AssistantPresetId);
}

export function defaultAssistantConfig(): AssistantConfig {
  const preset = PRESET_MAP.get('deepseek')!;
  return {
    presetId: preset.id,
    protocol: preset.protocol,
    baseUrl: preset.baseUrl,
    model: preset.defaultModel,
    requiresApiKey: preset.requiresApiKey,
  };
}

export function applyPresetToConfig(
  config: AssistantConfig,
  presetId: AssistantPresetId,
): AssistantConfig {
  const preset = PRESET_MAP.get(presetId);
  if (!preset) return config;
  if (preset.id === 'custom') {
    return {
      presetId: 'custom',
      protocol: config.presetId === 'custom' ? config.protocol : 'openai-compatible',
      baseUrl: config.presetId === 'custom' ? config.baseUrl : '',
      model: config.presetId === 'custom' ? config.model : '',
      requiresApiKey: false,
    };
  }
  return {
    presetId: preset.id,
    protocol: preset.protocol,
    baseUrl: preset.baseUrl,
    model: preset.defaultModel,
    requiresApiKey: preset.requiresApiKey,
  };
}

const VALID_REASONING_EFFORTS = new Set<AssistantReasoningEffort>(['low', 'medium', 'high']);
const VALID_PROXY_MODES = new Set<AssistantProxyMode>(['auto', 'direct', 'custom', 'env']);

function sanitizeProxyMode(raw: unknown): AssistantProxyMode | undefined {
  if (typeof raw !== 'string') return undefined;
  const lower = raw.trim().toLowerCase() as AssistantProxyMode;
  return VALID_PROXY_MODES.has(lower) ? lower : undefined;
}

function sanitizeProxyUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().slice(0, 512);
  if (!trimmed) return undefined;
  const check = validateAssistantProxyUrl(trimmed, { allowPrivateNetwork: true });
  return check.ok ? check.normalizedUrl : undefined;
}

function sanitizeNetworkPreferenceFields(
  raw: Partial<Record<keyof AssistantConfig, unknown>>,
): Pick<AssistantConfig, 'proxyMode' | 'proxyUrl' | 'allowPrivateNetwork'> {
  const proxyMode = sanitizeProxyMode(raw.proxyMode);
  const proxyUrl = sanitizeProxyUrl(raw.proxyUrl);
  return {
    ...(proxyMode ? { proxyMode } : {}),
    ...(proxyUrl ? { proxyUrl } : {}),
    ...(typeof raw.allowPrivateNetwork === 'boolean'
      ? { allowPrivateNetwork: raw.allowPrivateNetwork }
      : {}),
  };
}

function sanitizeMemoryPreferenceFields(
  raw: Partial<Record<keyof AssistantConfig, unknown>>,
): Pick<
  AssistantConfig,
  | 'semanticMemoryEnabled'
  | 'episodicMemoryEnabled'
  | 'proactiveLlmEnabled'
  | 'agenticVisionConsent'
  | 'embeddingMode'
  | 'embeddingModelId'
> {
  const embeddingModelId = sanitizeOptionalModelId(raw.embeddingModelId);
  const visionConsent: AgenticVisionConsent | undefined =
    raw.agenticVisionConsent === 'off' ||
    raw.agenticVisionConsent === 'warframe_only' ||
    raw.agenticVisionConsent === 'active_window'
      ? raw.agenticVisionConsent
      : undefined;
  return {
    ...(typeof raw.semanticMemoryEnabled === 'boolean'
      ? { semanticMemoryEnabled: raw.semanticMemoryEnabled }
      : {}),
    ...(typeof raw.episodicMemoryEnabled === 'boolean'
      ? { episodicMemoryEnabled: raw.episodicMemoryEnabled }
      : {}),
    ...(typeof raw.proactiveLlmEnabled === 'boolean'
      ? { proactiveLlmEnabled: raw.proactiveLlmEnabled }
      : {}),
    ...(visionConsent ? { agenticVisionConsent: visionConsent } : {}),
    ...(raw.embeddingMode === 'local_hybrid' || raw.embeddingMode === 'api_hybrid'
      ? { embeddingMode: raw.embeddingMode }
      : {}),
    ...(embeddingModelId ? { embeddingModelId } : {}),
  };
}

function sanitizeOptionalModelId(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().slice(0, 256);
  return trimmed || undefined;
}

function sanitizeOptionalTemperature(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  const clamped = Math.min(2, Math.max(0, raw));
  return Math.round(clamped * 100) / 100;
}

function sanitizeOptionalReasoningEffort(raw: unknown): AssistantReasoningEffort | undefined {
  if (typeof raw !== 'string') return undefined;
  const lower = raw.trim().toLowerCase() as AssistantReasoningEffort;
  return VALID_REASONING_EFFORTS.has(lower) ? lower : undefined;
}

export type ModelPricingPerMillion = {
  input: number;
  cachedInput?: number;
  output: number;
};

const MODEL_PRICING_RULES: readonly { pattern: RegExp; pricing: ModelPricingPerMillion }[] = [
  // DeepSeek
  { pattern: /deepseek-reasoner|deepseek-r1/i, pricing: { input: 0.55, cachedInput: 0.14, output: 2.19 } },
  { pattern: /deepseek-chat|deepseek-v3/i, pricing: { input: 0.27, cachedInput: 0.07, output: 1.1 } },
  // OpenAI
  { pattern: /gpt-4\.1-nano/i, pricing: { input: 0.1, cachedInput: 0.025, output: 0.4 } },
  { pattern: /gpt-4\.1-mini/i, pricing: { input: 0.4, cachedInput: 0.1, output: 1.6 } },
  { pattern: /gpt-4\.1\b/i, pricing: { input: 2.0, cachedInput: 0.5, output: 8.0 } },
  { pattern: /gpt-4o-mini/i, pricing: { input: 0.15, cachedInput: 0.075, output: 0.6 } },
  { pattern: /gpt-4o\b/i, pricing: { input: 2.5, cachedInput: 1.25, output: 10.0 } },
  { pattern: /\bo4-mini\b|\bo3-mini\b/i, pricing: { input: 1.1, cachedInput: 0.275, output: 4.4 } },
  { pattern: /\bo3\b/i, pricing: { input: 2.0, cachedInput: 0.5, output: 8.0 } },
  // Anthropic
  { pattern: /claude-(?:opus-4|4-opus)/i, pricing: { input: 15.0, cachedInput: 1.5, output: 75.0 } },
  { pattern: /claude-(?:sonnet-4|3-[57]-sonnet|3\.5-sonnet|3\.7-sonnet)/i, pricing: { input: 3.0, cachedInput: 0.3, output: 15.0 } },
  { pattern: /claude-(?:haiku-4|3-5-haiku|3\.5-haiku)/i, pricing: { input: 0.8, cachedInput: 0.08, output: 4.0 } },
  // Google Gemini
  { pattern: /gemini-2\.5-flash-lite/i, pricing: { input: 0.1, cachedInput: 0.025, output: 0.4 } },
  { pattern: /gemini-2\.5-pro/i, pricing: { input: 1.25, cachedInput: 0.3125, output: 10.0 } },
  { pattern: /gemini-(?:2\.5-flash|2\.0-flash|flash-latest)/i, pricing: { input: 0.3, cachedInput: 0.075, output: 2.5 } },
  // Qwen / Kimi / GLM / xAI / Groq
  { pattern: /qwen-turbo/i, pricing: { input: 0.05, cachedInput: 0.02, output: 0.2 } },
  { pattern: /qwen-plus/i, pricing: { input: 0.4, cachedInput: 0.16, output: 1.2 } },
  { pattern: /qwen-max/i, pricing: { input: 1.6, cachedInput: 0.64, output: 6.4 } },
  { pattern: /kimi-k2/i, pricing: { input: 0.6, cachedInput: 0.15, output: 2.5 } },
  { pattern: /moonshot-v1/i, pricing: { input: 0.5, cachedInput: 0.25, output: 2.0 } },
  { pattern: /glm-4-flash/i, pricing: { input: 0.02, cachedInput: 0.01, output: 0.02 } },
  { pattern: /glm-4-(?:plus|air)/i, pricing: { input: 0.5, cachedInput: 0.25, output: 1.5 } },
  { pattern: /grok-3-mini/i, pricing: { input: 0.3, cachedInput: 0.075, output: 0.5 } },
  { pattern: /grok-3\b/i, pricing: { input: 3.0, cachedInput: 0.75, output: 15.0 } },
  { pattern: /llama-3\.3-70b/i, pricing: { input: 0.59, cachedInput: 0.3, output: 0.79 } },
  { pattern: /llama-3\.1-8b/i, pricing: { input: 0.05, cachedInput: 0.025, output: 0.08 } },
];

export function lookupModelPricingPerMillion(modelId: string): ModelPricingPerMillion | null {
  const trimmed = modelId.trim();
  if (!trimmed) return null;
  for (const rule of MODEL_PRICING_RULES) {
    if (rule.pattern.test(trimmed)) return rule.pricing;
  }
  return null;
}

export function estimateTurnCostUsd(params: {
  modelId: string;
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
}): number | undefined {
  const pricing = lookupModelPricingPerMillion(params.modelId);
  if (!pricing) return undefined;
  const totalIn = typeof params.inputTokens === 'number' && Number.isFinite(params.inputTokens) ? Math.max(0, params.inputTokens) : 0;
  const cachedIn =
    typeof params.cachedInputTokens === 'number' && Number.isFinite(params.cachedInputTokens)
      ? Math.max(0, Math.min(totalIn, params.cachedInputTokens))
      : 0;
  const uncachedIn = Math.max(0, totalIn - cachedIn);
  const out = typeof params.outputTokens === 'number' && Number.isFinite(params.outputTokens) ? Math.max(0, params.outputTokens) : 0;
  if (totalIn === 0 && out === 0) return undefined;
  const cachedRate = pricing.cachedInput ?? pricing.input * 0.5;
  const usd =
    (uncachedIn * pricing.input + cachedIn * cachedRate + out * pricing.output) / 1_000_000;
  return Math.round(usd * 1_000_000) / 1_000_000;
}

export function formatUsdCost(usd?: number): string | null {
  if (typeof usd !== 'number' || !Number.isFinite(usd) || usd < 0) return null;
  if (usd === 0) return '$0.00';
  if (usd < 0.0001) return '<$0.0001';
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(3)}`;
}

export function parseStoredAssistantConfig(raw: string | null | undefined): AssistantConfig {
  const fallback = defaultAssistantConfig();
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback;
    const obj = parsed as Record<string, unknown>;
    const presetIdRaw = typeof obj.presetId === 'string' ? obj.presetId : fallback.presetId;
    const preset = PRESET_MAP.get(presetIdRaw as AssistantPresetId);
    const presetId: AssistantPresetId = preset ? preset.id : 'custom';

    const protocolRaw = typeof obj.protocol === 'string' ? obj.protocol : '';
    const protocol: AssistantProtocol = VALID_PROTOCOLS.has(protocolRaw)
      ? (protocolRaw as AssistantProtocol)
      : (preset?.protocol ?? 'openai-compatible');

    const rawBaseUrl =
      typeof obj.baseUrl === 'string' ? obj.baseUrl.trim().slice(0, 1024) : (preset?.baseUrl ?? '');
    const cleanedBaseUrl = stripPastedAssistantEndpointSuffix(rawBaseUrl, protocol);
    const baseUrl = cleanedBaseUrl.url;
    const model =
      typeof obj.model === 'string' ? obj.model.trim().slice(0, 256) : (preset?.defaultModel ?? '');
    const requiresApiKey =
      typeof obj.requiresApiKey === 'boolean'
        ? obj.requiresApiKey
        : (preset?.requiresApiKey ?? true);
    const fallbackModelId = sanitizeOptionalModelId(obj.fallbackModelId);
    const fastModelId = sanitizeOptionalModelId(obj.fastModelId);
    const temperature = sanitizeOptionalTemperature(obj.temperature);
    const reasoningEffort = sanitizeOptionalReasoningEffort(obj.reasoningEffort);
    return {
      presetId,
      protocol,
      baseUrl,
      model,
      requiresApiKey,
      ...(fallbackModelId ? { fallbackModelId } : {}),
      ...(fastModelId ? { fastModelId } : {}),
      ...(temperature !== undefined ? { temperature } : {}),
      ...(reasoningEffort ? { reasoningEffort } : {}),
      ...sanitizeNetworkPreferenceFields(obj),
      ...sanitizeMemoryPreferenceFields(obj),
    };
  } catch {
    return fallback;
  }
}

export function serializeAssistantConfig(config: AssistantConfig): string {
  // Strictly persist non-secret fields only; API keys live in Windows DPAPI storage.
  const fallbackModelId = sanitizeOptionalModelId(config.fallbackModelId);
  const fastModelId = sanitizeOptionalModelId(config.fastModelId);
  const temperature = sanitizeOptionalTemperature(config.temperature);
  const reasoningEffort = sanitizeOptionalReasoningEffort(config.reasoningEffort);
  const payload: AssistantConfig = {
    presetId: PRESET_MAP.has(config.presetId) ? config.presetId : 'custom',
    protocol: VALID_PROTOCOLS.has(config.protocol) ? config.protocol : 'openai-compatible',
    baseUrl: config.baseUrl.trim().slice(0, 1024),
    model: config.model.trim().slice(0, 256),
    requiresApiKey: Boolean(config.requiresApiKey),
    ...(fallbackModelId ? { fallbackModelId } : {}),
    ...(fastModelId ? { fastModelId } : {}),
    ...(temperature !== undefined ? { temperature } : {}),
    ...(reasoningEffort ? { reasoningEffort } : {}),
    ...sanitizeNetworkPreferenceFields(config),
    ...sanitizeMemoryPreferenceFields(config),
  };
  return JSON.stringify(payload);
}

export function buildProfileFromPreset(presetId: AssistantPresetId): AssistantProfile {
  const preset = PRESET_MAP.get(presetId) ?? PRESET_MAP.get('custom')!;
  return {
    id: preset.id,
    presetId: preset.id,
    protocol: preset.protocol,
    baseUrl: preset.baseUrl,
    model: preset.defaultModel,
    requiresApiKey: preset.requiresApiKey,
  };
}

export function defaultAssistantConfigStore(): AssistantConfigStoreV2 {
  const initial = buildProfileFromPreset('deepseek');
  return {
    version: 2,
    activeProfileId: initial.id,
    profiles: { [initial.id]: initial },
    persona: 'ordis',
    showDeveloperTrace: false,
  };
}

function sanitizeCapabilities(raw: unknown): AssistantProfileCapabilities | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const tc = obj.toolCalling;
  const toolCalling: AssistantToolCallingSupport | undefined =
    tc === 'supported' || tc === 'unsupported' || tc === 'unknown' ? tc : undefined;
  const checkedAt = typeof obj.checkedAt === 'string' ? obj.checkedAt.slice(0, 64) : undefined;
  const checkedModel = typeof obj.checkedModel === 'string' ? obj.checkedModel.slice(0, 256) : undefined;
  if (!toolCalling && !checkedAt && !checkedModel) return undefined;
  return {
    ...(toolCalling ? { toolCalling } : {}),
    ...(checkedAt ? { checkedAt } : {}),
    ...(checkedModel ? { checkedModel } : {}),
  };
}

const FORBIDDEN_PROFILE_IDS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
]);

function sanitizeProfileId(rawId: unknown): string | null {
  if (typeof rawId !== 'string') return null;
  const safeId = rawId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  if (!safeId || FORBIDDEN_PROFILE_IDS.has(safeId)) return null;
  return safeId;
}

function hasOwnProfile(
  profiles: Record<string, AssistantProfile>,
  id: unknown,
): id is string {
  return (
    typeof id === 'string' &&
    !FORBIDDEN_PROFILE_IDS.has(id) &&
    Object.hasOwn(profiles, id) &&
    Boolean(profiles[id]) &&
    typeof profiles[id] === 'object'
  );
}

export function parseStoredAssistantConfigStore(
  rawV2: string | null | undefined,
  rawLegacyV1?: string | null | undefined,
): AssistantConfigStoreV2 {
  const fallback = defaultAssistantConfigStore();
  if (rawV2 && typeof rawV2 === 'string') {
    try {
      const parsed = JSON.parse(rawV2) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const obj = parsed as Record<string, unknown>;
        const rawProfiles =
          obj.profiles && typeof obj.profiles === 'object' && !Array.isArray(obj.profiles)
            ? (obj.profiles as Record<string, unknown>)
            : null;
        if (rawProfiles) {
          const profiles: Record<string, AssistantProfile> = {};
          for (const [id, entry] of Object.entries(rawProfiles)) {
            const safeId = sanitizeProfileId(id);
            if (!safeId || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
            const cfg = parseStoredAssistantConfig(JSON.stringify(entry));
            const caps = sanitizeCapabilities((entry as Record<string, unknown>).capabilities);
            profiles[safeId] = {
              id: safeId,
              ...cfg,
              ...(caps ? { capabilities: caps } : {}),
            };
          }
          const profileIds = Object.keys(profiles);
          if (profileIds.length > 0) {
            const requestedActive = hasOwnProfile(profiles, obj.activeProfileId)
              ? obj.activeProfileId
              : profileIds[0];
            const persona: 'ordis' | 'concise' = obj.persona === 'concise' ? 'concise' : 'ordis';
            const showDeveloperTrace = Boolean(obj.showDeveloperTrace);
            return {
              version: 2,
              activeProfileId: requestedActive,
              profiles,
              persona,
              showDeveloperTrace,
            };
          }
        }
      }
    } catch {
      // Fall through to legacy v1 migration or defaults
    }
  }

  if (rawLegacyV1 && typeof rawLegacyV1 === 'string') {
    const legacy = parseStoredAssistantConfig(rawLegacyV1);
    const id = legacy.presetId;
    return {
      version: 2,
      activeProfileId: id,
      profiles: {
        [id]: { id, ...legacy },
      },
      persona: 'ordis',
      showDeveloperTrace: false,
    };
  }

  return fallback;
}

export function serializeAssistantConfigStore(store: AssistantConfigStoreV2): string {
  const profiles: Record<string, AssistantProfile> = {};
  for (const [id, profile] of Object.entries(store.profiles)) {
    const safeId = sanitizeProfileId(id);
    if (!safeId || !profile || typeof profile !== 'object') continue;
    const presetId: AssistantPresetId = PRESET_MAP.has(profile.presetId) ? profile.presetId : 'custom';
    const protocol: AssistantProtocol = VALID_PROTOCOLS.has(profile.protocol)
      ? profile.protocol
      : 'openai-compatible';
    const caps = sanitizeCapabilities(profile.capabilities);
    const fallbackModelId = sanitizeOptionalModelId(profile.fallbackModelId);
    const fastModelId = sanitizeOptionalModelId(profile.fastModelId);
    const temperature = sanitizeOptionalTemperature(profile.temperature);
    const reasoningEffort = sanitizeOptionalReasoningEffort(profile.reasoningEffort);
    profiles[safeId] = {
      id: safeId,
      presetId,
      protocol,
      baseUrl: profile.baseUrl.trim().slice(0, 1024),
      model: profile.model.trim().slice(0, 256),
      requiresApiKey: Boolean(profile.requiresApiKey),
      ...(fallbackModelId ? { fallbackModelId } : {}),
      ...(fastModelId ? { fastModelId } : {}),
      ...(temperature !== undefined ? { temperature } : {}),
      ...(reasoningEffort ? { reasoningEffort } : {}),
      ...sanitizeNetworkPreferenceFields(profile),
      ...sanitizeMemoryPreferenceFields(profile),
      ...(caps ? { capabilities: caps } : {}),
    };
  }
  const activeProfileId = hasOwnProfile(profiles, store.activeProfileId)
    ? store.activeProfileId
    : Object.keys(profiles)[0] ?? 'deepseek';
  if (!hasOwnProfile(profiles, activeProfileId)) {
    profiles[activeProfileId] = buildProfileFromPreset('deepseek');
  }
  const clean: AssistantConfigStoreV2 = {
    version: 2,
    activeProfileId,
    profiles,
    persona: store.persona === 'concise' ? 'concise' : 'ordis',
    showDeveloperTrace: Boolean(store.showDeveloperTrace),
  };
  return JSON.stringify(clean);
}

export function getActiveAssistantProfile(store: AssistantConfigStoreV2): AssistantProfile {
  if (hasOwnProfile(store.profiles, store.activeProfileId)) {
    return store.profiles[store.activeProfileId];
  }
  for (const [id, profile] of Object.entries(store.profiles)) {
    if (!FORBIDDEN_PROFILE_IDS.has(id) && profile && typeof profile === 'object') {
      return profile;
    }
  }
  return buildProfileFromPreset('deepseek');
}

const VISION_CAPABLE_MODEL_RE =
  /(?:gpt-4o|gpt-4\.1|gpt-4\.5|gpt-5|claude-3|claude-sonnet-4|claude-opus-4|claude-haiku-4|claude-4|gemini-|qvq|kimi-latest|kimi-vl|vision|(?<![a-z0-9])vl(?![a-z0-9])|-vl(?![a-z])|vl-|(?<![a-z0-9])o[34](?:$|[^a-z0-9])|glm-4v|glm-4\.5v|llava|pixtral|minicpm-v|internvl)/i;

const KNOWN_TEXT_ONLY_MODEL_RE =
  /(?:deepseek-chat|deepseek-reasoner|deepseek-r1|deepseek-v\d|deepseek-coder|qwen-turbo|qwen-plus|qwen-max|qwen-long|qwen2\.5|qwen3|llama[-_.]?[23]|codellama|mistral|mixtral|ministral|yi-|moonshot-v1|glm-4-(?:plus|air|flash|long)|minimax-text|minimax-m1|gemma)/i;

/**
 * Pure heuristic pre-check detecting known text-only LLM IDs before sending image attachments.
 * Returns false for known vision-capable models and unknown custom IDs to avoid false alarms.
 */
export function isLikelyTextOnlyModel(modelId: string): boolean {
  const normalized = modelId.trim().toLowerCase();
  if (!normalized) return false;
  if (VISION_CAPABLE_MODEL_RE.test(normalized)) return false;
  return KNOWN_TEXT_ONLY_MODEL_RE.test(normalized);
}

export function switchActiveAssistantProfile(
  store: AssistantConfigStoreV2,
  presetId: AssistantPresetId,
): AssistantConfigStoreV2 {
  const existing = hasOwnProfile(store.profiles, presetId) ? store.profiles[presetId] : undefined;
  const nextProfile = existing ?? buildProfileFromPreset(presetId);
  return {
    ...store,
    activeProfileId: nextProfile.id,
    profiles: {
      ...store.profiles,
      [nextProfile.id]: nextProfile,
    },
  };
}

export function updateActiveAssistantProfile(
  store: AssistantConfigStoreV2,
  patch: Partial<AssistantConfig>,
): AssistantConfigStoreV2 {
  const current = getActiveAssistantProfile(store);
  const modelChanged = patch.model !== undefined && patch.model.trim() !== current.model.trim();
  const baseUrlChanged =
    patch.baseUrl !== undefined && patch.baseUrl.trim() !== current.baseUrl.trim();
  const next: AssistantProfile = {
    ...current,
    ...patch,
    ...(modelChanged || baseUrlChanged ? { capabilities: undefined } : {}),
  };
  return {
    ...store,
    profiles: {
      ...store.profiles,
      [current.id]: next,
    },
  };
}

export function updateProfileCapabilities(
  store: AssistantConfigStoreV2,
  profileId: string,
  capabilities: AssistantProfileCapabilities,
): AssistantConfigStoreV2 {
  const target = hasOwnProfile(store.profiles, profileId) ? store.profiles[profileId] : undefined;
  if (!target) return store;
  return {
    ...store,
    profiles: {
      ...store.profiles,
      [target.id]: {
        ...target,
        capabilities,
      },
    },
  };
}

export function updateActiveProfileCapabilities(
  store: AssistantConfigStoreV2,
  capabilities: AssistantProfileCapabilities,
): AssistantConfigStoreV2 {
  const current = getActiveAssistantProfile(store);
  return updateProfileCapabilities(store, current.id, capabilities);
}

function stripIpv6Brackets(hostname: string): string {
  const trimmed = hostname.trim().toLowerCase();
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function normalizeHostDots(host: string): string {
  return host.replace(/[\u3002\uff0e\uff61]/g, '.');
}

function parseDottedIpv4Octets(host: string): [number, number, number, number] | null {
  const dotted = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!dotted) return null;
  const octets = [Number(dotted[1]), Number(dotted[2]), Number(dotted[3]), Number(dotted[4])];
  if (octets.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) {
    return octets as [number, number, number, number];
  }
  return null;
}

function parseWhatwgIpv4Part(part: string): number | null {
  if (!part) return null;
  if (/^0x[0-9a-f]+$/i.test(part)) {
    const val = Number.parseInt(part.slice(2), 16);
    return Number.isFinite(val) ? val : null;
  }
  if (/^0[0-7]+$/.test(part)) {
    const val = Number.parseInt(part, 8);
    return Number.isFinite(val) ? val : null;
  }
  if (/^\d+$/.test(part)) {
    const val = Number.parseInt(part, 10);
    return Number.isFinite(val) ? val : null;
  }
  return null;
}

function parseExoticIpv4Octets(host: string): [number, number, number, number] | null {
  const normalized = normalizeHostDots(host).replace(/\.+$/, '');
  if (!normalized || normalized.includes(':')) return null;
  const parts = normalized.split('.');
  if (parts.length < 1 || parts.length > 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    const n = parseWhatwgIpv4Part(part);
    if (n === null || n < 0) return null;
    nums.push(n);
  }
  for (let i = 0; i < nums.length - 1; i += 1) {
    if (nums[i] > 255) return null;
  }
  const last = nums[nums.length - 1];
  const maxLast = 256 ** (5 - nums.length) - 1;
  if (last > maxLast) return null;
  let ipv4 = last;
  for (let i = 0; i < nums.length - 1; i += 1) {
    ipv4 += nums[i] * 256 ** (3 - i);
  }
  return [
    (ipv4 >>> 24) & 0xff,
    (ipv4 >>> 16) & 0xff,
    (ipv4 >>> 8) & 0xff,
    ipv4 & 0xff,
  ];
}

function parseIpv6Bytes(raw: string): Uint8Array | null {
  const zoneIdx = raw.indexOf('%');
  const ip = zoneIdx >= 0 ? raw.slice(0, zoneIdx) : raw;
  if (!ip.includes(':')) return null;
  const parts = ip.split('::');
  if (parts.length > 2) return null;
  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const tokens = side.split(':');
    const words: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (!tok) return null;
      if (tok.includes('.')) {
        if (i !== tokens.length - 1) return null;
        const v4 = parseDottedIpv4Octets(tok);
        if (!v4) return null;
        words.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null;
        words.push(parseInt(tok, 16));
      }
    }
    return words;
  };
  let hextets: number[];
  if (parts.length === 2) {
    const left = parseSide(parts[0]);
    const right = parseSide(parts[1]);
    if (!left || !right) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    hextets = [...left, ...new Array<number>(missing).fill(0), ...right];
  } else {
    const all = parseSide(parts[0]);
    if (!all || all.length !== 8) return null;
    hextets = all;
  }
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 8; i += 1) {
    bytes[i * 2] = (hextets[i] >> 8) & 0xff;
    bytes[i * 2 + 1] = hextets[i] & 0xff;
  }
  return bytes;
}

function isIpv4MappedIpv6Bytes(b: Uint8Array): boolean {
  for (let i = 0; i < 10; i += 1) {
    if (b[i] !== 0) return false;
  }
  return b[10] === 0xff && b[11] === 0xff;
}

function isIpv6LoopbackBytes(b: Uint8Array): boolean {
  for (let i = 0; i < 15; i += 1) {
    if (b[i] !== 0) return false;
  }
  return b[15] === 1;
}

function isUnconditionallyBlockedIpv4Octets(v4: [number, number, number, number]): boolean {
  const [a, b, c] = v4;
  if (a === 0 || a === 127 || a >= 224) return true;
  if (a === 169 && b === 254) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 88 && c === 99) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  return false;
}

function parseIpv4Octets(hostname: string): [number, number, number, number] | null {
  const clean = normalizeHostDots(stripIpv6Brackets(hostname).split('%')[0]).replace(/\.+$/, '');
  const dotted = parseDottedIpv4Octets(clean);
  if (dotted) return dotted;
  if (clean.includes(':')) {
    const b = parseIpv6Bytes(clean);
    if (b && isIpv4MappedIpv6Bytes(b)) {
      return [b[12], b[13], b[14], b[15]];
    }
    return null;
  }
  return parseExoticIpv4Octets(clean);
}

export function isLoopbackHostname(hostname: string): boolean {
  const raw = stripIpv6Brackets(hostname);
  if (!raw || raw.includes('%') || raw.endsWith('.')) return false;
  if (raw === 'localhost' || raw === '127.0.0.1' || raw === '::1') return true;
  if (raw.includes(':')) {
    const b = parseIpv6Bytes(raw);
    if (!b) return false;
    return isIpv6LoopbackBytes(b);
  }
  return false;
}

export function isMetadataOrLinkLocalHostname(hostname: string): boolean {
  const rawLower = normalizeHostDots(stripIpv6Brackets(hostname));
  if (!rawLower) return false;
  if (isLoopbackHostname(rawLower)) return false;
  const clean = rawLower.split('%')[0].replace(/\.+$/, '');
  if (!clean) return true;
  if (
    clean === 'localhost' ||
    clean.endsWith('.localhost') ||
    clean === 'localdomain' ||
    clean.endsWith('.localdomain') ||
    clean === 'metadata.google.internal' ||
    clean.endsWith('.metadata.google.internal') ||
    clean === 'metadata.goog' ||
    clean.endsWith('.metadata.goog') ||
    clean === 'instance-data' ||
    clean.endsWith('.instance-data') ||
    clean === 'nip.io' ||
    clean.endsWith('.nip.io') ||
    clean === 'sslip.io' ||
    clean.endsWith('.sslip.io') ||
    clean === 'xip.io' ||
    clean.endsWith('.xip.io') ||
    clean === 'localtest.me' ||
    clean.endsWith('.localtest.me') ||
    clean === 'lvh.me' ||
    clean.endsWith('.lvh.me') ||
    clean === 'vcap.me' ||
    clean.endsWith('.vcap.me')
  ) {
    return true;
  }
  const v4 = parseIpv4Octets(clean);
  if (v4) {
    return isUnconditionallyBlockedIpv4Octets(v4);
  }
  if (clean.includes(':')) {
    const b = parseIpv6Bytes(clean);
    if (!b) return true;
    const w0 = (b[0] << 8) | b[1];
    const w1 = (b[2] << 8) | b[3];
    const w2 = (b[4] << 8) | b[5];
    const w3 = (b[6] << 8) | b[7];
    const w4 = (b[8] << 8) | b[9];
    const w5 = (b[10] << 8) | b[11];
    if (w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0 && w5 === 0) return true;
    if (w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0xffff && w5 === 0) return true;
    if (w0 === 0x0064 && w1 === 0xff9b && (w2 === 0 || w2 === 1)) return true;
    if (w0 === 0x0100 && w1 === 0 && w2 === 0 && w3 === 0) return true;
    if (w0 === 0x2001 && (w1 === 0x0000 || w1 === 0x0db8 || (w1 === 0x0002 && w2 === 0))) return true;
    if (w0 === 0x2002) return true;
    if (b[0] === 0xfe && ((b[1] & 0xc0) === 0x80 || (b[1] & 0xc0) === 0xc0)) return true;
    if (b[0] === 0xff) return true;
  }
  return false;
}

export function isPrivateLanHostname(hostname: string): boolean {
  if (isLoopbackHostname(hostname) || isMetadataOrLinkLocalHostname(hostname)) {
    return false;
  }
  const clean = normalizeHostDots(stripIpv6Brackets(hostname).split('%')[0]).replace(/\.+$/, '');
  if (!clean) return false;
  const v4 = parseIpv4Octets(clean);
  if (v4) {
    const [a, b] = v4;
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (clean.includes(':')) {
    const b = parseIpv6Bytes(clean);
    if (!b) return false;
    return (b[0] & 0xfe) === 0xfc;
  }
  if (
    !clean.includes('.') ||
    clean.endsWith('.local') ||
    clean.endsWith('.lan') ||
    clean.endsWith('.internal') ||
    clean.endsWith('.home.arpa') ||
    clean.endsWith('.ts.net')
  ) {
    return true;
  }
  return false;
}

export function isPrivateLanBaseUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return isPrivateLanHostname(parsed.hostname);
  } catch {
    return false;
  }
}

export function isLoopbackBaseUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return isLoopbackHostname(parsed.hostname);
  } catch {
    return false;
  }
}

export function buildCustomRelaySwitchPatch(
  activeProfile: Pick<
    AssistantConfig,
    'protocol' | 'baseUrl' | 'model' | 'proxyMode' | 'proxyUrl' | 'allowPrivateNetwork'
  >,
): Partial<AssistantConfig> {
  const cleanedBase = stripPastedAssistantEndpointSuffix(
    activeProfile.baseUrl,
    activeProfile.protocol,
  );
  const baseUrl = cleanedBase.url;
  const isLocalOrLan =
    isLoopbackBaseUrl(baseUrl) ||
    (Boolean(activeProfile.allowPrivateNetwork) && isPrivateLanBaseUrl(baseUrl));
  return {
    presetId: 'custom',
    protocol: activeProfile.protocol,
    baseUrl,
    model: activeProfile.model,
    requiresApiKey: !isLocalOrLan,
    ...(activeProfile.proxyMode ? { proxyMode: activeProfile.proxyMode } : {}),
    ...(activeProfile.proxyUrl ? { proxyUrl: activeProfile.proxyUrl } : {}),
    ...(activeProfile.allowPrivateNetwork !== undefined
      ? { allowPrivateNetwork: activeProfile.allowPrivateNetwork }
      : {}),
  };
}

export function validateAssistantProxyUrl(
  raw: string,
  options: { allowPrivateNetwork?: boolean } = {},
):
  | { ok: true; normalizedUrl: string }
  | {
      ok: false;
      code:
        | 'empty'
        | 'invalid_url'
        | 'unsupported_scheme'
        | 'embedded_credentials'
        | 'private_network_blocked';
      messageZh: string;
      messageEn: string;
    } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: false,
      code: 'empty',
      messageZh: '选择「自定义代理」时请填写代理地址（如 http://127.0.0.1:7897 或 socks5://127.0.0.1:7897）',
      messageEn: 'Enter a proxy URL when using Custom Proxy mode (e.g. http://127.0.0.1:7897 or socks5://127.0.0.1:7897)',
    };
  }
  if (/[\u0000-\u001f\u007f\s]/.test(trimmed)) {
    return {
      ok: false,
      code: 'invalid_url',
      messageZh: '代理地址不能包含空格或控制字符',
      messageEn: 'Proxy URL must not contain whitespace or control characters',
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      code: 'invalid_url',
      messageZh: '自定义代理地址格式无效',
      messageEn: 'Invalid custom proxy URL format',
    };
  }
  const allowedSchemes = new Set(['http:', 'https:', 'socks5:', 'socks5h:']);
  if (!allowedSchemes.has(parsed.protocol)) {
    return {
      ok: false,
      code: 'unsupported_scheme',
      messageZh: '代理地址仅支持 http://、https://、socks5:// 或 socks5h://',
      messageEn: 'Proxy URL must use http://, https://, socks5://, or socks5h://',
    };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      code: 'embedded_credentials',
      messageZh: '代理地址不能内嵌用户名或密码',
      messageEn: 'Proxy URL must not contain embedded credentials',
    };
  }
  if (!parsed.hostname) {
    return {
      ok: false,
      code: 'invalid_url',
      messageZh: '自定义代理地址缺少主机名',
      messageEn: 'Custom proxy URL is missing a hostname',
    };
  }
  if (isMetadataOrLinkLocalHostname(parsed.hostname)) {
    return {
      ok: false,
      code: 'private_network_blocked',
      messageZh: '安全限制：禁止使用链路本地、云元数据或保留网段作为代理地址',
      messageEn: 'Security restriction: link-local, metadata, or reserved addresses are blocked as proxy targets',
    };
  }
  if (!options.allowPrivateNetwork && isPrivateLanHostname(parsed.hostname)) {
    return {
      ok: false,
      code: 'private_network_blocked',
      messageZh: '默认拦截局域网代理地址，请在 AI 设置中开启「允许局域网/内网端点」后重试',
      messageEn: 'Private/LAN proxy targets are blocked by default; enable "Allow Private / LAN Endpoints" in AI Settings',
    };
  }
  return { ok: true, normalizedUrl: parsed.toString().replace(/\/+$/, '') };
}

const PASTED_ASSISTANT_ENDPOINT_SUFFIX_RE =
  /(?:\/models\/[^/]+:(?:stream)?generateContent|\/chat\/completions|\/completions|\/responses|\/messages|\/embeddings|\/models)$/i;

export function stripPastedAssistantEndpointSuffix(
  url: string,
  protocol?: AssistantProtocol,
): { url: string; strippedSuffix?: string } {
  const trimmed = url.trim();
  if (!trimmed) return { url: '' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { url: trimmed };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { url: trimmed };
  }
  void protocol;
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const match = cleanPath.match(PASTED_ASSISTANT_ENDPOINT_SUFFIX_RE);
  if (!match) {
    parsed.pathname = cleanPath || '/';
    parsed.search = '';
    parsed.hash = '';
    return { url: parsed.toString().replace(/\/+$/, '') };
  }
  const strippedSuffix = match[0];
  const nextPath = cleanPath.slice(0, cleanPath.length - strippedSuffix.length).replace(/\/+$/, '');
  parsed.pathname = nextPath || '/';
  parsed.search = '';
  parsed.hash = '';
  return {
    url: parsed.toString().replace(/\/+$/, ''),
    strippedSuffix,
  };
}

export function validateAssistantBaseUrl(
  raw: string,
  options: { allowPrivateNetwork?: boolean; protocol?: AssistantProtocol } = {},
):
  | {
      ok: true;
      normalizedUrl: string;
      loopback: boolean;
      privateNetwork?: boolean;
      strippedEndpointSuffix?: string;
    }
  | {
      ok: false;
      code:
        | 'empty'
        | 'invalid_url'
        | 'insecure_http'
        | 'unsupported_scheme'
        | 'embedded_credentials'
        | 'private_network_blocked';
      messageZh: string;
      messageEn: string;
    } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: false,
      code: 'empty',
      messageZh: '请填写 API Base URL',
      messageEn: 'Please enter an API Base URL',
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      code: 'invalid_url',
      messageZh: 'Base URL 格式无效',
      messageEn: 'Invalid Base URL format',
    };
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return {
      ok: false,
      code: 'embedded_credentials',
      messageZh: 'Base URL 不允许包含内嵌账号密码',
      messageEn: 'Base URL must not contain embedded credentials',
    };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      ok: false,
      code: 'unsupported_scheme',
      messageZh: '仅支持 HTTPS 或本地回环 HTTP 地址',
      messageEn: 'Only HTTPS or loopback HTTP URLs are supported',
    };
  }
  if (isMetadataOrLinkLocalHostname(parsed.hostname)) {
    return {
      ok: false,
      code: 'private_network_blocked',
      messageZh: '安全限制：禁止访问链路本地或云元数据地址（如 169.254.x.x / 0.0.0.0）',
      messageEn: 'Security restriction: link-local and cloud metadata addresses (e.g. 169.254.x.x / 0.0.0.0) are blocked',
    };
  }
  const loopback = isLoopbackHostname(parsed.hostname);
  const privateLan = isPrivateLanHostname(parsed.hostname);
  if (privateLan && !options.allowPrivateNetwork) {
    return {
      ok: false,
      code: 'private_network_blocked',
      messageZh: '默认拦截局域网/内网地址，请在 AI 设置中开启「允许局域网/内网端点」后重试',
      messageEn: 'Private/LAN endpoints are blocked by default; enable "Allow Private / LAN Endpoints" in AI Settings',
    };
  }
  const cleaned = stripPastedAssistantEndpointSuffix(parsed.toString(), options.protocol);
  const strippedField = cleaned.strippedSuffix
    ? { strippedEndpointSuffix: cleaned.strippedSuffix }
    : {};
  if (parsed.protocol === 'https:') {
    return {
      ok: true,
      normalizedUrl: cleaned.url,
      loopback,
      ...(privateLan ? { privateNetwork: true } : {}),
      ...strippedField,
    };
  }
  if (loopback) {
    return { ok: true, normalizedUrl: cleaned.url, loopback: true, ...strippedField };
  }
  if (privateLan && options.allowPrivateNetwork) {
    return {
      ok: true,
      normalizedUrl: cleaned.url,
      loopback: false,
      privateNetwork: true,
      ...strippedField,
    };
  }
  return {
    ok: false,
    code: 'insecure_http',
    messageZh: '远程服务必须使用 HTTPS（仅本地 127.0.0.1 / localhost 或已授权局域网端点允许 HTTP）',
    messageEn: 'Remote endpoints must use HTTPS (HTTP is only allowed for localhost / 127.0.0.1 or opted-in LAN endpoints)',
  };
}

export function validateAssistantConfig(
  config: AssistantConfig,
  hasSavedKey: boolean,
  inlineKey = '',
): AssistantConfigValidation {
  const errors: AssistantConfigError[] = [];

  const urlCheck = validateAssistantBaseUrl(config.baseUrl, {
    allowPrivateNetwork: Boolean(config.allowPrivateNetwork),
    protocol: config.protocol,
  });
  if (!urlCheck.ok) {
    errors.push({
      field: 'baseUrl',
      code: urlCheck.code,
      messageZh: urlCheck.messageZh,
      messageEn: urlCheck.messageEn,
    });
  }

  if (config.proxyMode === 'custom') {
    const proxyCheck = validateAssistantProxyUrl(config.proxyUrl ?? '', {
      allowPrivateNetwork: Boolean(config.allowPrivateNetwork),
    });
    if (!proxyCheck.ok) {
      errors.push({
        field: 'proxyUrl',
        code: proxyCheck.code,
        messageZh: proxyCheck.messageZh,
        messageEn: proxyCheck.messageEn,
      });
    }
  }

  const trimmedModel = config.model.trim();
  if (!trimmedModel) {
    errors.push({
      field: 'model',
      code: 'empty_model',
      messageZh: '请先拉取可用模型列表并选择模型，或手动填写模型 ID',
      messageEn: 'Fetch available models and select one, or enter a model ID manually',
    });
  }

  const isLocal = urlCheck.ok && urlCheck.loopback;
  const hasInlineKey = inlineKey.trim().length > 0;
  if (config.requiresApiKey && !isLocal && !hasSavedKey && !hasInlineKey) {
    errors.push({
      field: 'apiKey',
      code: 'missing_api_key',
      messageZh: '当前服务商需要 API 密钥，请先输入或保存密钥',
      messageEn: 'An API key is required for this provider',
    });
  }

  return {
    ok: errors.length === 0,
    errors,
  };
}

export function isOrdisAiReady(
  config: AssistantConfig,
  hasSavedKey: boolean,
  inlineApiKey = '',
): boolean {
  return validateAssistantConfig(config, hasSavedKey, inlineApiKey).ok;
}

const NON_CHAT_MODEL_RE =
  /(?:^|[-_/.:])(embedding|embed|rerank|whisper|tts|speech|audio|dall-e|imagen|image|nano-banana|lyria|veo|moderation|babbage|davinci|text-similarity|text-search|code-search|realtime|transcribe|robotics|computer-use|deep-research|aqa)(?:$|[-_/.:])/i;

const DEPRIORITIZED_CHAT_MODEL_RE =
  /(?:^|[-_/.:])(gemma|antigravity|omni|customtools|exp|experimental|learnlm)(?:$|[-_/.:])/i;

export function isChatCapableModelId(modelId: string): boolean {
  const trimmed = modelId.trim();
  if (!trimmed) return false;
  return !NON_CHAT_MODEL_RE.test(trimmed);
}

function extractSnapshotRecencyBonus(bareId: string): number {
  const m = bareId.match(/(?:^|[-_.])(202[3-9])[-_]?(0[1-9]|1[0-2])(?:[-_]?(0[1-9]|[12]\d|3[01]))?(?:$|[-_.])/);
  if (!m) return 0;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month)) return 0;
  return Math.max(0, Math.min(35, (year - 2023) * 5 + Math.floor(month / 3)));
}

function modelGenerationPriorityScore(bareId: string, protocol: AssistantProtocol): number {
  let score = 0;

  if (protocol === 'google' || bareId.startsWith('gemini-')) {
    const verMatch = bareId.match(/^gemini-(\d+(?:\.\d+)?)/);
    if (verMatch) {
      const ver = Number(verMatch[1]);
      if (Number.isFinite(ver)) {
        score += Math.round(ver * 600);
      }
    } else if (bareId.startsWith('gemini-') && bareId.includes('latest')) {
      score += 1400;
    }

    if (bareId.startsWith('gemini-')) {
      if (bareId.includes('flash-lite')) score += 45;
      else if (bareId.includes('flash')) score += 90;
      else if (bareId.includes('pro')) score += 75;
      else score += 85;
      if (bareId.includes('latest')) score += 20;
    }
    return score;
  }

  const gptMatch = bareId.match(/^gpt-(\d+(?:\.\d+)?)(o)?(?:$|[-_.])/);
  if (gptMatch) {
    const ver = Number(gptMatch[1]);
    if (Number.isFinite(ver)) {
      const effectiveVer = gptMatch[2] === 'o' ? ver + 0.05 : ver;
      score += Math.round(effectiveVer * 500);
    }
    if (bareId.includes('nano')) score -= 15;
    return score;
  }

  const oSeriesMatch = bareId.match(/^o(\d+)(?:$|[-_.])/);
  if (oSeriesMatch) {
    const ver = Number(oSeriesMatch[1]);
    if (Number.isFinite(ver)) {
      score += 1800 + Math.round(ver * 100);
    }
    return score;
  }

  const claudeNewMatch = bareId.match(/^claude-(opus|sonnet|haiku)-(\d+)(?:[.-](\d{1,2})(?=$|[-_.]))?/);
  const claudeOldMatch = bareId.match(/^claude-(\d+)(?:[.-](\d{1,2}))?-(opus|sonnet|haiku)/);
  if (claudeNewMatch || claudeOldMatch) {
    const tier = claudeNewMatch ? claudeNewMatch[1] : claudeOldMatch![3];
    const major = Number(claudeNewMatch ? claudeNewMatch[2] : claudeOldMatch![1]);
    const minor = Number((claudeNewMatch ? claudeNewMatch[3] : claudeOldMatch![2]) ?? '0');
    if (Number.isFinite(major)) {
      score += major * 500 + (Number.isFinite(minor) ? minor * 50 : 0);
    }
    if (tier === 'sonnet') score += 60;
    else if (tier === 'opus') score += 50;
    else if (tier === 'haiku') score += 20;
    return score;
  }

  if (bareId.startsWith('deepseek-')) {
    const dsVer = bareId.match(/^deepseek-[vr](\d+(?:\.\d+)?)/);
    if (dsVer) {
      const ver = Number(dsVer[1]);
      if (Number.isFinite(ver)) score += 1000 + Math.round(ver * 300);
    } else if (bareId === 'deepseek-chat') {
      score += 1600;
    } else if (bareId === 'deepseek-reasoner') {
      score += 1590;
    }
    return score;
  }

  const qwenMatch = bareId.match(/^qwen-?(\d+(?:\.\d+)?)/);
  if (qwenMatch) {
    const ver = Number(qwenMatch[1]);
    if (Number.isFinite(ver)) score += Math.round(ver * 400);
    if (bareId.includes('max')) score += 50;
    else if (bareId.includes('plus')) score += 40;
    else if (bareId.includes('turbo') || bareId.includes('flash')) score += 30;
    return score;
  }

  const glmMatch = bareId.match(/^glm-?(\d+(?:\.\d+)?)/);
  if (glmMatch) {
    const ver = Number(glmMatch[1]);
    if (Number.isFinite(ver)) score += Math.round(ver * 400);
    return score;
  }

  const kimiMatch = bareId.match(/^kimi-k(\d+(?:\.\d+)?)/);
  if (kimiMatch) {
    const ver = Number(kimiMatch[1]);
    if (Number.isFinite(ver)) score += 1200 + Math.round(ver * 350);
    return score;
  }

  const grokMatch = bareId.match(/^grok-?(\d+(?:\.\d+)?)/);
  if (grokMatch) {
    const ver = Number(grokMatch[1]);
    if (Number.isFinite(ver)) score += Math.round(ver * 450);
    return score;
  }

  return score;
}

function modelChatPriorityScore(
  model: Pick<AssistantRemoteModel, 'id' | 'availability'>,
  protocol: AssistantProtocol,
  suggestedIndexMap: ReadonlyMap<string, number>,
): number {
  const id = model.id.trim().toLowerCase();
  const bareId = id.includes('/') ? id.slice(id.lastIndexOf('/') + 1) : id;
  let score = 0;

  if (model.availability === 'available') score += 10_000;
  else if (model.availability === 'busy') score -= 2_000;
  else if (
    model.availability === 'not_found' ||
    model.availability === 'quota_exhausted' ||
    model.availability === 'unavailable'
  ) {
    score -= 10_000;
  }

  const suggestedIdx = suggestedIndexMap.get(id);
  if (suggestedIdx !== undefined) {
    score += 900 - suggestedIdx * 40;
  }

  if (DEPRIORITIZED_CHAT_MODEL_RE.test(id)) {
    score -= 1200;
  }
  if (/(?:^|[-_/.:])preview(?:$|[-_/.:])/i.test(id)) {
    score -= 25;
  }

  score += modelGenerationPriorityScore(bareId, protocol);
  score += extractSnapshotRecencyBonus(bareId);

  return score;
}

export function rankProviderModelsForChat(
  models: readonly AssistantRemoteModel[],
  protocol: AssistantProtocol,
  presetId?: AssistantPresetId,
): AssistantRemoteModel[] {
  const preset = presetId ? PRESET_MAP.get(presetId) : undefined;
  const suggestedIndexMap = new Map<string, number>();
  if (preset) {
    const ordered = [preset.defaultModel, ...(preset.suggestedModels ?? [])].filter(Boolean);
    ordered.forEach((id, idx) => {
      const key = id.trim().toLowerCase();
      if (key && !suggestedIndexMap.has(key)) {
        suggestedIndexMap.set(key, idx);
      }
    });
  }
  return models
    .map((model, index) => ({
      model,
      index,
      score: modelChatPriorityScore(model, protocol, suggestedIndexMap),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(entry => entry.model);
}

export function selectProbeCandidateModelIds(
  models: readonly AssistantRemoteModel[],
  options: {
    protocol: AssistantProtocol;
    presetId?: AssistantPresetId;
    currentModelId?: string;
    excludeModelIds?: readonly string[];
    maxCandidates?: number;
  },
): string[] {
  const maxCandidates = Math.max(1, Math.min(options.maxCandidates ?? 8, 12));
  const excluded = new Set((options.excludeModelIds ?? []).map(s => s.trim()).filter(Boolean));
  const ranked = rankProviderModelsForChat(models, options.protocol, options.presetId);
  const result: string[] = [];
  const seen = new Set<string>();

  const pushIfEligible = (rawId: string | undefined) => {
    const id = rawId?.trim() ?? '';
    if (!id || seen.has(id) || excluded.has(id) || !isChatCapableModelId(id)) return;
    if (result.length >= maxCandidates) return;
    seen.add(id);
    result.push(id);
  };

  // Probe the currently configured model first if present and chat-capable.
  pushIfEligible(options.currentModelId);

  for (const item of ranked) {
    if (result.length >= maxCandidates) break;
    pushIfEligible(item.id);
  }

  // Fallback to preset suggested models if the remote list had fewer candidates.
  const preset = options.presetId ? PRESET_MAP.get(options.presetId) : undefined;
  if (preset) {
    pushIfEligible(preset.defaultModel);
    for (const id of preset.suggestedModels ?? []) {
      pushIfEligible(id);
    }
  }

  return result;
}

export function buildModelsEndpointRequest(
  config: Pick<AssistantConfig, 'protocol' | 'baseUrl' | 'requiresApiKey'> &
    Partial<Pick<AssistantConfig, 'allowPrivateNetwork'>>,
  apiKey?: string,
): AssistantModelsEndpointRequest {
  const urlCheck = validateAssistantBaseUrl(config.baseUrl, {
    allowPrivateNetwork: Boolean(config.allowPrivateNetwork),
    protocol: config.protocol,
  });
  if (!urlCheck.ok) {
    throw new Error(urlCheck.messageEn);
  }
  const trimmedBaseUrl = urlCheck.normalizedUrl;
  const key = (apiKey ?? '').trim();

  const parsed = new URL(trimmedBaseUrl);

  if (config.protocol === 'anthropic') {
    const headers: Record<string, string> = {
      'anthropic-version': '2023-06-01',
    };
    if (key) headers['x-api-key'] = key;
    const fallbackUrls =
      parsed.pathname === '/' ? [`${trimmedBaseUrl}/v1/models?limit=100`] : [];
    return {
      url: `${trimmedBaseUrl}/models?limit=100`,
      headers,
      ...(fallbackUrls.length > 0 ? { fallbackUrls } : {}),
    };
  }

  if (config.protocol === 'google') {
    const headers: Record<string, string> = {};
    if (key) headers['x-goog-api-key'] = key;
    const fallbackUrls =
      parsed.pathname === '/' ? [`${trimmedBaseUrl}/v1beta/models?pageSize=100`] : [];
    return {
      url: `${trimmedBaseUrl}/models?pageSize=100`,
      headers,
      ...(fallbackUrls.length > 0 ? { fallbackUrls } : {}),
    };
  }

  const headers: Record<string, string> = {};
  if (key) {
    headers.Authorization = `Bearer ${key}`;
  }

  const fallbackUrls: string[] = [];
  if (parsed.pathname === '/') {
    fallbackUrls.push(`${trimmedBaseUrl}/v1/models`);
  }
  if ((urlCheck.loopback || urlCheck.privateNetwork) && parsed.port === '11434') {
    fallbackUrls.push(`${parsed.origin}/api/tags`);
  }

  return {
    url: `${trimmedBaseUrl}/models`,
    headers,
    ...(fallbackUrls.length > 0 ? { fallbackUrls } : {}),
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function parsePerMillionRate(raw: unknown, isPerToken: boolean): number | undefined {
  const num =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && raw.trim() !== ''
        ? Number(raw.trim())
        : Number.NaN;
  if (!Number.isFinite(num) || num < 0) return undefined;
  const scaled = isPerToken ? num * 1_000_000 : num;
  if (scaled > 10_000) return undefined;
  return Math.round(scaled * 10_000) / 10_000;
}

function extractLiveModelPricing(rec: Record<string, unknown>): { input: number; output: number } | undefined {
  const pricing = asRecord(rec.pricing);
  if (pricing) {
    const promptRate = parsePerMillionRate(pricing.prompt ?? pricing.input, true);
    const completionRate = parsePerMillionRate(pricing.completion ?? pricing.output, true);
    if (promptRate !== undefined && completionRate !== undefined && (promptRate > 0 || completionRate > 0)) {
      return { input: promptRate, output: completionRate };
    }
  }
  const inPerM = parsePerMillionRate(rec.input_cost_per_million ?? rec.inputPricePerMillion, false);
  const outPerM = parsePerMillionRate(rec.output_cost_per_million ?? rec.outputPricePerMillion, false);
  if (inPerM !== undefined && outPerM !== undefined && (inPerM > 0 || outPerM > 0)) {
    return { input: inPerM, output: outPerM };
  }
  return undefined;
}

const KNOWN_ACRONYM_TOKENS: Readonly<Record<string, string>> = {
  gpt: 'GPT',
  glm: 'GLM',
  vl: 'VL',
  ai: 'AI',
  llm: 'LLM',
  r1: 'R1',
  v2: 'V2',
  v3: 'V3',
  o1: 'o1',
  o3: 'o3',
  o4: 'o4',
  deepseek: 'DeepSeek',
  openrouter: 'OpenRouter',
  qwen: 'Qwen',
  qwen2: 'Qwen2',
  qwen3: 'Qwen3',
  minimax: 'MiniMax',
  claude: 'Claude',
  gemini: 'Gemini',
  grok: 'Grok',
  llama: 'Llama',
  mistral: 'Mistral',
  mixtral: 'Mixtral',
  kimi: 'Kimi',
  moonshot: 'Moonshot',
  doubao: 'Doubao',
};

export function humanizeModelTitle(id: string, rawLabel?: string): string {
  const trimmedId = id.trim();
  const trimmedLabel = (rawLabel ?? '').trim();
  if (trimmedLabel && trimmedLabel.toLowerCase() !== trimmedId.toLowerCase()) {
    const colonIdx = trimmedLabel.indexOf(': ');
    if (colonIdx > 0 && colonIdx <= 20 && trimmedId.includes('/')) {
      return trimmedLabel.slice(colonIdx + 2).trim() || trimmedLabel;
    }
    return trimmedLabel;
  }
  const bare = trimmedId.includes('/') ? trimmedId.slice(trimmedId.indexOf('/') + 1) : trimmedId;
  const withoutDate = bare.replace(/-(?:20\d{6}|\d{4}-\d{2}-\d{2})$/, '');
  const parts = withoutDate.split(/[-_]+/).filter(Boolean);
  if (parts.length === 0) return trimmedId;
  return parts
    .map(tok => {
      const lower = tok.toLowerCase();
      if (Object.prototype.hasOwnProperty.call(KNOWN_ACRONYM_TOKENS, lower)) {
        return KNOWN_ACRONYM_TOKENS[lower];
      }
      if (/^\d+(?:\.\d+)?[bmk]?$/i.test(tok)) return tok.toUpperCase();
      return tok.charAt(0).toUpperCase() + tok.slice(1);
    })
    .join(' ');
}

const GENERIC_OWNED_BY = new Set([
  'system',
  'user',
  'default',
  'organization-owner',
  'custom',
  'openai-internal',
]);

export function resolveModelVendorSlug(
  model: Pick<AssistantRemoteModel, 'id' | 'ownedBy'>,
  fallbackPresetId?: string,
): string {
  const id = model.id.trim();
  if (id.includes('/')) {
    const prefix = id.slice(0, id.indexOf('/')).trim().toLowerCase();
    if (prefix) return prefix;
  }
  const owned = (model.ownedBy ?? '').trim().toLowerCase();
  if (owned && !GENERIC_OWNED_BY.has(owned)) {
    return owned;
  }
  const lower = id.toLowerCase();
  if (lower.startsWith('gemini') || lower.startsWith('gemma')) return 'google';
  if (lower.startsWith('claude')) return 'anthropic';
  if (lower.startsWith('deepseek')) return 'deepseek';
  if (lower.startsWith('gpt-') || /^o[134]\b/.test(lower)) return 'openai';
  if (lower.startsWith('qwen') || lower.startsWith('qwq')) return 'qwen';
  if (lower.startsWith('glm')) return 'zhipu';
  if (lower.startsWith('kimi') || lower.startsWith('moonshot')) return 'moonshot';
  if (lower.startsWith('grok')) return 'xai';
  if (lower.startsWith('doubao')) return 'volcengine';
  if (lower.startsWith('minimax') || lower.startsWith('abab')) return 'minimax';
  if (fallbackPresetId && fallbackPresetId !== 'custom') return fallbackPresetId.toLowerCase();
  return owned || 'model';
}

function inferKnownContextLength(modelId: string): number | undefined {
  const lower = modelId.trim().toLowerCase();
  if (!lower) return undefined;
  if (/gemini-(?:1\.5|2\.0|2\.5|3|4|flash|pro)/.test(lower)) return 1_048_576;
  if (/gpt-4\.1/.test(lower)) return 1_047_576;
  if (/claude-(?:3|4|sonnet|opus|haiku)/.test(lower)) return 200_000;
  if (/o[34]|gpt-5/.test(lower)) return 200_000;
  if (/gpt-4o|deepseek-(?:chat|reasoner|v3|r1)|grok-3|glm-4|qwen-(?:plus|max|turbo)|kimi-k2/.test(lower)) {
    return 128_000;
  }
  return undefined;
}

export function formatCompactContextWindow(tokens?: number): string | null {
  if (!tokens || !Number.isFinite(tokens) || tokens <= 0) return null;
  if (tokens >= 950_000) {
    const m = tokens / 1_000_000;
    const rounded = Math.abs(m - Math.round(m)) < 0.08 ? Math.round(m) : Number(m.toFixed(1));
    return `${rounded}M`;
  }
  return `${Math.round(tokens / 1000)}K`;
}

function formatCompactUsdRate(rate: number): string {
  if (rate === 0) return '$0';
  if (rate >= 1) {
    return `$${rate.toFixed(2)}`;
  }
  if (rate >= 0.1) {
    if (Math.abs(rate * 100 - Math.round(rate * 100)) > 1e-6) {
      return `$${Number(rate.toFixed(3))}`;
    }
    const two = rate.toFixed(2);
    return `$${two.endsWith('0') ? two.slice(0, -1) : two}`;
  }
  return `$${Number(rate.toFixed(4))}`;
}

export function formatModelPricePair(pricing?: { input: number; output: number } | null): string | null {
  if (!pricing) return null;
  if (!Number.isFinite(pricing.input) || !Number.isFinite(pricing.output)) return null;
  return `${formatCompactUsdRate(pricing.input)}/${formatCompactUsdRate(pricing.output)}`;
}

export type FormattedModelPickerMeta = {
  title: string;
  subtitle: string;
  vendor: string;
  rawShortId: string;
  priceLabel: string | null;
  contextLabel: string | null;
};

export function resolveModelPickerMeta(
  model: AssistantRemoteModel,
  fallbackPresetId?: string,
): FormattedModelPickerMeta {
  const vendor = resolveModelVendorSlug(model, fallbackPresetId);
  const rawShortId = model.id.includes('/') ? model.id.slice(model.id.indexOf('/') + 1) : model.id;
  const title = humanizeModelTitle(model.id, model.label);
  const subtitle = `${vendor} · ${rawShortId}`;
  const pricing = model.pricingPerMillion ?? lookupModelPricingPerMillion(model.id);
  const priceLabel = formatModelPricePair(pricing);
  const ctxTokens = model.contextLength ?? inferKnownContextLength(model.id);
  const contextLabel = formatCompactContextWindow(ctxTokens);
  return {
    title,
    subtitle,
    vendor,
    rawShortId,
    priceLabel,
    contextLabel,
  };
}

function firstNonEmptyString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed) return trimmed;
    }
  }
  return '';
}

function extractRawModelsList(payload: unknown): {
  list: unknown[];
  isTopLevelModelsArray: boolean;
} {
  if (Array.isArray(payload)) {
    return { list: payload, isTopLevelModelsArray: false };
  }
  const obj = asRecord(payload);
  if (!obj) {
    return { list: [], isTopLevelModelsArray: false };
  }
  if (Array.isArray(obj.data)) {
    return { list: obj.data, isTopLevelModelsArray: false };
  }
  const nestedData = asRecord(obj.data);
  if (nestedData) {
    for (const key of ['data', 'list', 'models', 'items', 'records', 'rows'] as const) {
      if (Array.isArray(nestedData[key])) {
        return { list: nestedData[key] as unknown[], isTopLevelModelsArray: false };
      }
    }
  }
  if (Array.isArray(obj.models)) {
    return { list: obj.models, isTopLevelModelsArray: true };
  }
  for (const key of ['list', 'items', 'result', 'results'] as const) {
    if (Array.isArray(obj[key])) {
      return { list: obj[key] as unknown[], isTopLevelModelsArray: false };
    }
  }
  const nestedResult = asRecord(obj.result);
  if (nestedResult) {
    for (const key of ['data', 'list', 'models', 'items'] as const) {
      if (Array.isArray(nestedResult[key])) {
        return { list: nestedResult[key] as unknown[], isTopLevelModelsArray: false };
      }
    }
  }
  return { list: [], isTopLevelModelsArray: false };
}

export function parseProviderModelsResponse(
  protocol: AssistantProtocol,
  payload: unknown,
): AssistantRemoteModel[] {
  const collected: AssistantRemoteModel[] = [];
  const { list: rawList, isTopLevelModelsArray } = extractRawModelsList(payload);

  for (const item of rawList) {
    if (typeof item === 'string') {
      const id = item.trim();
      if (id) collected.push({ id, label: id });
      continue;
    }
    const rec = asRecord(item);
    if (!rec) continue;

    if (protocol === 'google' || Array.isArray(rec.supportedGenerationMethods)) {
      const methods = Array.isArray(rec.supportedGenerationMethods)
        ? rec.supportedGenerationMethods.filter((m): m is string => typeof m === 'string')
        : null;
      if (methods && !methods.some(m => m.toLowerCase() === 'generatecontent')) {
        continue;
      }
      const rawName = firstNonEmptyString(
        rec.name,
        rec.id,
        rec.model_id,
        rec.modelId,
        rec.model,
        rec.modelName,
      );
      const id = rawName.replace(/^models\//i, '').trim();
      if (!id) continue;
      const displayName = firstNonEmptyString(rec.displayName, rec.display_name);
      const contextLength = positiveNumber(rec.inputTokenLimit) ?? positiveNumber(rec.context_length);
      collected.push({
        id,
        label: displayName || id,
        ownedBy: 'google',
        ...(contextLength ? { contextLength } : {}),
      });
      continue;
    }

    const hasExplicitModelId = Boolean(
      firstNonEmptyString(rec.id, rec.model_id, rec.modelId, rec.modelName),
    );
    if (
      isTopLevelModelsArray &&
      !hasExplicitModelId &&
      (typeof rec.name === 'string' || typeof rec.model === 'string')
    ) {
      const id = firstNonEmptyString(rec.name, rec.model);
      if (!id) continue;
      const details = asRecord(rec.details);
      const family =
        typeof details?.family === 'string' && details.family.trim() ? details.family.trim() : 'ollama';
      collected.push({
        id,
        label: id,
        ownedBy: family,
      });
      continue;
    }

    const rawId = firstNonEmptyString(
      rec.id,
      rec.model_id,
      rec.modelId,
      rec.model,
      rec.modelName,
      rec.name,
    );
    if (!rawId) continue;

    const displayName =
      firstNonEmptyString(rec.display_name, rec.displayName, rec.label, rec.name) || rawId;
    const ownedByRaw =
      firstNonEmptyString(rec.owned_by, rec.ownedBy, rec.provider, rec.vendor) ||
      (protocol === 'anthropic' ? 'anthropic' : undefined);
    const topProvider = asRecord(rec.top_provider);
    const contextLength =
      positiveNumber(rec.context_length) ??
      positiveNumber(rec.context_window) ??
      positiveNumber(rec.max_context_length) ??
      positiveNumber(topProvider?.context_length);
    const pricingPerMillion = extractLiveModelPricing(rec);

    collected.push({
      id: rawId,
      label: displayName,
      ...(ownedByRaw ? { ownedBy: ownedByRaw } : {}),
      ...(contextLength ? { contextLength } : {}),
      ...(pricingPerMillion ? { pricingPerMillion } : {}),
    });
  }

  const deduped: AssistantRemoteModel[] = [];
  const seen = new Set<string>();
  for (const model of collected) {
    if (seen.has(model.id)) continue;
    seen.add(model.id);
    deduped.push(model);
  }

  const chatOnly = deduped.filter(model => isChatCapableModelId(model.id));
  const kept = chatOnly.length > 0 ? chatOnly : deduped;
  return rankProviderModelsForChat(kept, protocol);
}

export function filterProviderModels(
  models: readonly AssistantRemoteModel[],
  query: string,
): AssistantRemoteModel[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...models];
  const tokens = normalized.split(/\s+/).filter(Boolean);
  return models.filter(model => {
    const hay = `${model.id} ${model.label} ${model.ownedBy ?? ''}`.toLowerCase();
    return tokens.every(token => hay.includes(token));
  });
}

export type ExtractAssistantCardsOptions = {
  userPrompt?: string;
};

const DAILY_PRIORITY_PROMPT_RE =
  /今天.*(?:刷|做|干|优先|安排|打)|今日(?:优先|简报|日程|目标|声望|计划)|每日(?:声望|任务|上限|必做|例行)|每周(?:回廊|例行|商店)|平原|夜灵|三傻|夜晚|白天|周期|仲裁|裂缝|裂隙|赏金|集团声望|回廊|灵化轮换|突击|警报|执刑官|虚空商人|巴罗|奸商|日常|例行|world\s*(?:status|cycle|brief)|daily\s*(?:brief|priorit|standing|routine|reset)|what\s+should\s+i\s+(?:do|farm|prioritize)|cetus|eidolon|vallis|cambion|arbitration|fissure|bounty|circuit|baro|syndicate\s+standing/i;

const TODO_LIST_PROMPT_RE =
  /待办|清单|提醒|打卡|任务列表|任务清单|置顶\s*hud|\bhud\b|\btodo\b|\btodos\b|checklist|reminder/i;

export function isDailyPriorityRelevantPrompt(prompt: string): boolean {
  const clean = prompt.trim();
  if (!clean) return false;
  return DAILY_PRIORITY_PROMPT_RE.test(clean);
}

export function isTodoListRelevantPrompt(prompt: string): boolean {
  const clean = prompt.trim();
  if (!clean) return false;
  return TODO_LIST_PROMPT_RE.test(clean);
}

export function isStreamingVisibleCard(card: AssistantResultCard): boolean {
  return card.kind === 'market_plan' || card.kind === 'app_action_proposal';
}

export function filterStreamingVisibleCards(
  cards: readonly AssistantResultCard[],
): AssistantResultCard[] {
  return cards.filter(isStreamingVisibleCard);
}

export function extractAssistantCardsFromToolResults(
  toolRuns: readonly AssistantToolRunRecord[],
  options?: ExtractAssistantCardsOptions,
): AssistantResultCard[] {
  const cards: AssistantResultCard[] = [];
  const hasPromptScope = typeof options?.userPrompt === 'string';
  const allowDailyPriorityCards = !hasPromptScope || isDailyPriorityRelevantPrompt(options!.userPrompt!);
  const allowTodoListCards = !hasPromptScope || isTodoListRelevantPrompt(options!.userPrompt!);
  const seenWikiUrls = new Set<string>();
  const seenRouteKeys = new Set<string>();
  const seenPriorityKeys = new Set<string>();
  const seenInspectIds = new Set<string>();
  const seenRelicKeys = new Set<string>();
  const seenMarketBookKeys = new Set<string>();
  const seenMarketPlanIds = new Set<string>();
  const seenWebSearchIds = new Set<string>();
  const seenBuildLoadoutIds = new Set<string>();
  const seenMissingPurchaseIds = new Set<string>();
  const seenAppProposalIds = new Set<string>();
  const seenWidgetIds = new Set<string>();
  const seenToolForgeIds = new Set<string>();

  const pushAppProposalPlan = (plan: AppActionProposalPlan | undefined) => {
    if (!plan || plan.operations.length === 0 || seenAppProposalIds.has(plan.planId)) return;
    seenAppProposalIds.add(plan.planId);
    cards.push({
      kind: 'app_action_proposal',
      id: `app-proposal:${plan.planId}`,
      plan,
    });
  };

  const pushInspectCard = (item: {
    id: string;
    name: string;
    zh?: string;
    category?: string;
    prime?: boolean;
    vaulted?: boolean | null;
    ownership: { owned: number | null; mastered: boolean | null; favorite: boolean };
    market: { slug: string | null; price: number | null; tradable: boolean };
    relics: readonly unknown[];
    wiki: { primary: { url: string; provider: WikiProvider } };
  }) => {
    if (seenInspectIds.has(item.id)) return;
    seenInspectIds.add(item.id);
    const safeWikiUrl = validateWikiUrl(item.wiki.primary.url, item.wiki.primary.provider) ?? undefined;
    if (safeWikiUrl) seenWikiUrls.add(safeWikiUrl);
    const tradeTarget: AssistantMarketTradeTarget | undefined =
      item.market.tradable && item.market.slug
        ? {
            id: item.id,
            slug: item.market.slug,
            name: item.zh || item.name,
            englishName: item.name,
          }
        : undefined;
    cards.push({
      kind: 'item_inspect',
      id: `inspect:${item.id}`,
      itemId: item.id,
      name: item.name,
      ...(item.zh ? { zh: item.zh } : {}),
      ...(item.category ? { category: item.category } : {}),
      ...(item.prime !== undefined ? { prime: item.prime } : {}),
      ...(item.vaulted !== undefined ? { vaulted: item.vaulted } : {}),
      owned: item.ownership.owned,
      mastered: item.ownership.mastered,
      favorite: item.ownership.favorite,
      price: item.market.price,
      relicCount: item.relics.length,
      ...(safeWikiUrl ? { wikiUrl: safeWikiUrl, wikiProvider: item.wiki.primary.provider } : {}),
      ...(tradeTarget ? { tradeTarget } : {}),
    });
  };

  const pushRelicPlanCards = (data: {
    workflow: 'target_lookup' | 'cracking_advisor';
    targetRelics: readonly {
      base: string;
      era: string;
      vaulted: boolean | null;
      ownedTotal: number | null;
      matchingRewards: readonly {
        itemId: string;
        name: string;
        zh?: string;
        intactChance: number | null;
        radiantChance: number | null;
        price: number | null;
      }[];
    }[];
    recommendedRelics: readonly {
      id: string;
      base: string;
      name: string;
      era: string;
      vaulted: boolean | null;
      owned: number | null;
      expectedPlatinum: number | null;
      expectedDucats: number | null;
      favoriteMatch: boolean;
      topRewards: readonly {
        itemId: string;
        name: string;
        zh?: string;
        chance: number;
        price: number | null;
      }[];
    }[];
  }) => {
    if (data.workflow === 'target_lookup') {
      for (const relic of data.targetRelics.slice(0, 4)) {
        const key = `target:${relic.base}`;
        if (seenRelicKeys.has(key)) continue;
        seenRelicKeys.add(key);
        cards.push({
          kind: 'relic_plan',
          id: `relic:${key}`,
          base: relic.base,
          name: relic.base,
          era: relic.era,
          vaulted: relic.vaulted,
          owned: relic.ownedTotal,
          rewards: relic.matchingRewards.slice(0, 3).map(r => ({
            itemId: r.itemId,
            name: r.name,
            ...(r.zh ? { zh: r.zh } : {}),
            chanceLabel:
              r.intactChance !== null && r.radiantChance !== null && r.intactChance !== r.radiantChance
                ? `${r.intactChance}%→${r.radiantChance}%`
                : `${r.radiantChance ?? r.intactChance ?? 0}%`,
            price: r.price,
          })),
        });
      }
    } else {
      for (const relic of data.recommendedRelics.slice(0, 4)) {
        const key = `adv:${relic.id}`;
        if (seenRelicKeys.has(key)) continue;
        seenRelicKeys.add(key);
        cards.push({
          kind: 'relic_plan',
          id: `relic:${key}`,
          base: relic.base,
          name: relic.name,
          era: relic.era,
          vaulted: relic.vaulted,
          owned: relic.owned,
          expectedPlatinum: relic.expectedPlatinum,
          expectedDucats: relic.expectedDucats,
          favoriteMatch: relic.favoriteMatch,
          rewards: relic.topRewards.slice(0, 3).map(r => ({
            itemId: r.itemId,
            name: r.name,
            ...(r.zh ? { zh: r.zh } : {}),
            chanceLabel: `${r.chance}%`,
            price: r.price,
          })),
        });
      }
    }
  };

  for (const run of toolRuns) {
    if (!run.result || !run.result.ok) continue;

    if (run.result.tool === 'resolve_wiki') {
      const data = run.result.data;
      const baseTitle = data.matchedItem
        ? data.matchedItem.zh && data.matchedItem.zh !== data.matchedItem.name
          ? `${data.matchedItem.zh} / ${data.matchedItem.name}`
          : data.matchedItem.zh || data.matchedItem.name
        : data.primary.labelZh;

      const links = [
        { link: data.primary, opened: data.opened },
        { link: data.alternate, opened: false },
      ];
      for (const { link, opened } of links) {
        const safeUrl = validateWikiUrl(link.url, link.provider);
        if (!safeUrl || seenWikiUrls.has(safeUrl)) continue;
        seenWikiUrls.add(safeUrl);
        cards.push({
          kind: 'wiki',
          id: `wiki:${safeUrl}`,
          title: baseTitle,
          subtitle: link.provider === 'huiji' ? `${link.labelZh} · ${link.labelEn}` : `${link.labelEn} · ${link.labelZh}`,
          provider: link.provider,
          url: safeUrl,
          direct: link.direct,
          opened,
        });
      }
    } else if (run.result.tool === 'query_data') {
      const data = run.result.data;
      if (data.dataset === 'catalog' && data.mode === 'detail') {
        const item = data.detail.found ? data.detail.item : undefined;
        if (item) pushInspectCard(item);
      } else if (data.dataset === 'world') {
        if (allowDailyPriorityCards) {
          for (const priority of data.snapshot.suggestedPriorities.slice(0, 4)) {
            const key = `${priority.kind}:${priority.title}`;
            if (seenPriorityKeys.has(key)) continue;
            seenPriorityKeys.add(key);
            cards.push({
              kind: 'daily_priority',
              id: `priority:${key}`,
              priorityKind: priority.kind,
              urgency: priority.urgency,
              title: priority.title,
              detail: priority.detail,
            });
          }
        }
      } else if (data.dataset === 'relics' && data.mode === 'target_lookup') {
        pushRelicPlanCards(data.plan);
      } else if (data.dataset === 'todos' && data.result.totalCount > 0) {
        if (allowTodoListCards) {
          const top = data.result.items[0];
          cards.push({
            kind: 'todo_action',
            id: `todo:list:${data.result.totalCount}:${data.result.readyNowCount}`,
            action: 'list',
            saved: false,
            title: `${data.result.readyNowCount}/${data.result.totalCount} Ready`,
            detail: top ? `${top.todo.title} · ${top.evaluation.badgeZh}` : '',
            ...(top
              ? {
                  todoId: top.todo.id,
                  status: top.evaluation.status,
                  isTriggeredWindow: top.evaluation.isTriggeredWindow,
                  badgeZh: top.evaluation.badgeZh,
                  badgeEn: top.evaluation.badgeEn,
                }
              : {}),
            readyNowCount: data.result.readyNowCount,
            totalCount: data.result.totalCount,
          });
        }
      }
    } else if (run.result.tool === 'run_planner') {
      const planned = run.result.data;
      if (planned.domain === 'farming') {
        for (const route of planned.result.recommendedRoutes.slice(0, 5)) {
          if (seenRouteKeys.has(route.key)) continue;
          seenRouteKeys.add(route.key);
          cards.push({
            kind: 'farm_route',
            id: `route:${route.key}`,
            location: route.location,
            rotation: route.rotation,
            sourceKind: route.sourceKind,
            targetCount: route.targetCount,
            combinedChance: route.combinedChance,
            suggested: route.suggested,
            rewards: route.rewards.slice(0, 4).map(r => ({
              itemId: r.itemId,
              name: r.name,
              zh: r.zh,
              missing: r.missing,
              bestChance: r.bestChance,
            })),
          });
        }
      } else if (planned.domain === 'mastery') {
        const data = planned.result;
        const highlights: AssistantMasteryCard['highlights'] = [];
        for (const entry of data.ready.slice(0, 2)) {
          highlights.push({
            group: 'ready',
            itemId: entry.itemId,
            name: entry.name,
            ...(entry.zh ? { zh: entry.zh } : {}),
            detail: `+${entry.potentialXp.toLocaleString()} XP`,
          });
        }
        for (const entry of data.relics.slice(0, 2)) {
          highlights.push({
            group: 'relics',
            itemId: entry.itemId,
            name: entry.name,
            ...(entry.zh ? { zh: entry.zh } : {}),
            detail: entry.probability !== null ? `${Math.round(entry.probability * 100)}%` : `+${entry.potentialXp} XP`,
          });
        }
        for (const entry of data.cheapest.slice(0, 2)) {
          highlights.push({
            group: 'cheapest',
            itemId: entry.itemId,
            name: entry.name,
            ...(entry.zh ? { zh: entry.zh } : {}),
            detail: entry.cost !== null ? `${entry.cost}p` : `+${entry.potentialXp} XP`,
          });
        }
        cards.push({
          kind: 'mastery_summary',
          id: `mastery:${data.masteryRank ?? 'unknown'}:${highlights.length}`,
          masteryRank: data.masteryRank,
          percent: data.nextRankProgress?.percent ?? null,
          remainingXp: data.nextRankProgress?.remaining ?? null,
          primeCompletionPercent: data.primeCompletionPercent,
          highlights,
        });
      } else if (planned.domain === 'relics') {
        pushRelicPlanCards(planned.result);
      } else if (planned.domain === 'inventory_value') {
        const data = planned.result;
        const topHighlights: { label: string; valueLabel: string }[] = [];
        for (const s of data.completeSellableSets.slice(0, 3)) {
          topHighlights.push({
            label: s.zh && s.zh !== s.name ? `${s.zh} ×${s.readyCount}` : `${s.name} ×${s.readyCount}`,
            valueLabel: s.totalPrice !== null ? `${s.totalPrice}p` : '—',
          });
        }
        for (const item of data.topSellableItems.slice(0, Math.max(0, 5 - topHighlights.length))) {
          topHighlights.push({
            label: `${item.zh || item.name} ×${item.owned}`,
            valueLabel: `${item.totalValue}p`,
          });
        }
        cards.push({
          kind: 'valuation_summary',
          id: `valuation:${data.completeSellableSets.length}:${data.topSellableItems.length}`,
          platinum: data.balances.platinum,
          ducats: data.balances.ducats,
          completeSetsTotal: data.estimatedLiquidPlatinum.completeSetsTotal,
          duplicatesOnlyTotal: data.estimatedLiquidPlatinum.duplicatesOnlyTotal,
          completeSetsCount: data.completeSellableSets.length,
          topHighlights,
        });
      } else if (planned.domain === 'aya_exchange') {
        const data = planned.result;
        cards.push({
          kind: 'aya_exchange',
          id: `aya:${data.active ? data.recommendedRelics[0]?.relicBase ?? 'none' : 'inactive'}:${data.totalAya ?? 'na'}`,
          active: data.active,
          rotationCountdown: data.rotationCountdown,
          totalAya: data.totalAya,
          voidTraces: data.voidTraces,
          maxRefinableRadiants: data.maxRefinableRadiants,
          bestTotalEstimatedPlatinum: data.bestTotalEstimatedPlatinum,
          topPicks: data.recommendedRelics.slice(0, 4).map(r => ({
            relicBase: r.relicBase,
            era: r.era,
            ayaCost: r.ayaCost,
            bestPlatPerAya: r.bestPlatPerAya,
            radsharePlatPerAya: r.radiantRadsharePlatPerAya,
            directSellPlatPerAya: r.directRelicSellPlatPerAya,
            bestStrategy: r.bestStrategy,
            relicSlug: r.relicSlug,
            missingFavoriteCount: r.missingFavoriteParts.length,
          })),
        });
      }
    } else if (run.result.tool === 'market_read') {
      const m = run.result.data;
      if (m.kind === 'book') {
        const data = m.result;
        if (data.found && data.item && data.book) {
          const key = `${data.item.slug}:${data.filter?.rank ?? ''}:${data.filter?.subtype ?? ''}`;
          if (!seenMarketBookKeys.has(key)) {
            seenMarketBookKeys.add(key);
            const tradeTarget: AssistantMarketTradeTarget = {
              id: data.item.lotusItemId ?? data.item.wfmItemId,
              slug: data.item.slug,
              name: data.item.nameZh || data.item.nameEn,
              englishName: data.item.nameEn,
            };
            const buyPts = Array.isArray(data.book.topIngameBuys)
              ? [...data.book.topIngameBuys].reverse().map(q => q.unitPrice).filter(n => Number.isFinite(n) && n > 0)
              : [];
            const sellPts = Array.isArray(data.book.topIngameSells)
              ? data.book.topIngameSells.map(q => q.unitPrice).filter(n => Number.isFinite(n) && n > 0)
              : [];
            const priceSparkline = [...buyPts.slice(-5), ...sellPts.slice(0, 6)];
            cards.push({
              kind: 'market_book',
              id: `wfm-book:${key}`,
              slug: data.item.slug,
              nameZh: data.item.nameZh,
              nameEn: data.item.nameEn,
              platform: data.platform,
              ...(data.filter?.rank !== undefined ? { rank: data.filter.rank } : {}),
              ...(data.filter?.subtype ? { subtype: data.filter.subtype } : {}),
              owned: data.item.owned,
              lowestIngameSell: data.book.lowestIngameSell,
              highestIngameBuy: data.book.highestIngameBuy,
              spread: data.book.spread,
              suggestedCompetitiveSell: data.book.suggestedCompetitiveSell,
              totalIngameSellers: data.book.totalIngameSellers,
              totalIngameBuyers: data.book.totalIngameBuyers,
              ...(priceSparkline.length >= 2 ? { priceSparkline } : {}),
              tradeTarget,
            });
          }
        }
      } else if (m.kind === 'my_orders' && m.result.needsLogin) {
        const key = 'wfm-plan:needs-login';
        if (!seenMarketPlanIds.has(key)) {
          seenMarketPlanIds.add(key);
          cards.push({
            kind: 'market_plan',
            id: key,
            needsLogin: true,
            ...(m.result.error ? { error: m.result.error } : {}),
          });
        }
      }
    } else if (run.result.tool === 'propose_market_orders') {
      const data = run.result.data;
      if (data.needsLogin) {
        const key = 'wfm-plan:needs-login';
        if (!seenMarketPlanIds.has(key)) {
          seenMarketPlanIds.add(key);
          cards.push({
            kind: 'market_plan',
            id: key,
            needsLogin: true,
            ...(data.error ? { error: data.error } : {}),
          });
        }
      } else if (data.plan && (data.plan.operations.length > 0 || data.plan.rejected.length > 0)) {
        const key = `wfm-plan:${data.plan.planId}`;
        if (!seenMarketPlanIds.has(key)) {
          seenMarketPlanIds.add(key);
          cards.push({
            kind: 'market_plan',
            id: key,
            plan: data.plan,
          });
        }
      }
    } else if (run.result.tool === 'app_action') {
      const act = run.result.data;
      if (act.kind === 'favorite') {
        const data = act.result;
        if (data.action !== 'list' && (data.updated.length > 0 || data.failed.length > 0)) {
          const names = data.updated
            .slice(0, 4)
            .map(u => u.zh || u.name)
            .join('、');
          cards.push({
            kind: 'action_notice',
            id: `fav:${data.action}:${data.updated.map(u => u.id).join(',')}`,
            actionKind: 'favorites',
            title: data.action === 'add' ? `★ +${data.updated.length}` : `☆ -${data.updated.length}`,
            detail: names || `${data.failed.length} failed`,
          });
        }
      } else if (act.kind === 'navigate') {
        const data = act.result;
        const label = data.page
          ? `${data.pageLabelZh ?? data.page}${data.viewLabelZh ? ` · ${data.viewLabelZh}` : data.view ? ` · ${data.view}` : ''}`
          : data.marketTarget?.name ?? '';
        if (label) {
          cards.push({
            kind: 'action_notice',
            id: `nav:${data.page ?? ''}:${data.view ?? ''}:${data.marketTarget?.slug ?? ''}`,
            actionKind: 'navigate',
            title: label,
            detail: data.marketTarget
              ? `${data.marketTarget.name} (${data.marketTarget.slug})`
              : data.pageLabelEn
                ? `${data.pageLabelEn}${data.viewLabelEn ? ` · ${data.viewLabelEn}` : ''}`
                : '',
            ...(data.page
              ? { navigateTarget: { page: data.page, ...(data.view ? { view: data.view } : {}) } }
              : {}),
            ...(data.marketTarget ? { tradeTarget: data.marketTarget } : {}),
          });
        }
      } else if (act.kind === 'set_market_status') {
        const data = act.result;
        if (data.applied) {
          cards.push({
            kind: 'action_notice',
            id: `wm-status:${data.requestedStatus}:${data.currentStatus ?? ''}`,
            actionKind: 'market_status',
            title: `WM: ${data.requestedStatus === 'auto' ? 'Auto' : (data.currentStatus ?? data.requestedStatus)}`,
            detail: data.autoMode
              ? 'Auto presence enabled (In-Game while Warframe runs)'
              : `Presence updated to ${data.currentStatus ?? data.requestedStatus}`,
          });
        }
      } else if (act.kind === 'todo') {
        const data = act.result;
        const affected = data.affectedTodo;
        if (data.action !== 'list' && affected) {
          const progress =
            affected.todo.target > 1 ? ` (${affected.todo.current}/${affected.todo.target})` : '';
          cards.push({
            kind: 'todo_action',
            id: `todo:${data.action}:${affected.todo.id}:${affected.todo.updatedAt}`,
            action: data.action,
            saved: data.saved,
            title: `${affected.todo.title}${progress}`,
            detail: affected.evaluation.detailZh || affected.evaluation.detailEn,
            todoId: affected.todo.id,
            status: affected.evaluation.status,
            isTriggeredWindow: affected.evaluation.isTriggeredWindow,
            badgeZh: affected.evaluation.badgeZh,
            badgeEn: affected.evaluation.badgeEn,
            current: affected.todo.current,
            target: affected.todo.target,
            readyNowCount: data.readyNowCount,
            totalCount: data.totalCount,
          });
        } else if (data.action === 'list' && data.totalCount > 0 && allowTodoListCards) {
          const top = data.items[0];
          cards.push({
            kind: 'todo_action',
            id: `todo:list:${data.totalCount}:${data.readyNowCount}`,
            action: 'list',
            saved: false,
            title: `${data.readyNowCount}/${data.totalCount} Ready`,
            detail: top ? `${top.todo.title} · ${top.evaluation.badgeZh}` : '',
            ...(top
              ? {
                  todoId: top.todo.id,
                  status: top.evaluation.status,
                  isTriggeredWindow: top.evaluation.isTriggeredWindow,
                  badgeZh: top.evaluation.badgeZh,
                  badgeEn: top.evaluation.badgeEn,
                }
              : {}),
            readyNowCount: data.readyNowCount,
            totalCount: data.totalCount,
          });
        }
      }
    } else if (run.result.tool === 'web_search') {
      const ws = run.result.data;
      if (ws.results.length > 0 || ws.proxyHint || ws.degradedNote) {
        const key = `web-search:${ws.query.toLowerCase().slice(0, 40)}:${ws.results.length}`;
        if (!seenWebSearchIds.has(key)) {
          seenWebSearchIds.add(key);
          cards.push({
            kind: 'web_search',
            id: key,
            query: ws.query,
            usedLayer: ws.usedLayer,
            results: ws.results.slice(0, 8),
            ...(ws.proxyHint ? { proxyHint: ws.proxyHint } : {}),
            ...(ws.unsupportedSiteFocus ? { unsupportedSiteFocus: ws.unsupportedSiteFocus } : {}),
            ...(ws.degradedNote ? { degradedNote: ws.degradedNote } : {}),
            ...(ws.noticeZh ? { noticeZh: ws.noticeZh } : {}),
            ...(ws.noticeEn ? { noticeEn: ws.noticeEn } : {}),
          });
        }
      }
    } else if (run.result.tool === 'propose_build_loadout') {
      const data = run.result.data;
      const key = `loadout:${data.loadout.equipment.id}:${data.loadout.draft.title.slice(0, 32)}`;
      if (!seenBuildLoadoutIds.has(key)) {
        seenBuildLoadoutIds.add(key);
        cards.push({
          kind: 'build_loadout',
          id: key,
          loadout: data.loadout,
          ...(data.warnings.length > 0 ? { warnings: data.warnings } : {}),
        });
      }
    } else if (run.result.tool === 'prepare_missing_purchases') {
      const data = run.result.data;
      if (data.items.length > 0) {
        const key = `missing-purchase:${data.title.slice(0, 32)}:${data.items.length}`;
        if (!seenMissingPurchaseIds.has(key)) {
          seenMissingPurchaseIds.add(key);
          cards.push({
            kind: 'missing_purchase',
            id: key,
            title: data.title,
            items: data.items,
            playerPlatinum: data.playerPlatinum,
          });
        }
      }
    } else if (run.result.tool === 'propose_app_actions') {
      pushAppProposalPlan(run.result.data.plan);
    } else if (run.result.tool === 'manage_arbitrations') {
      pushAppProposalPlan(run.result.data.proposalPlan);
    } else if (run.result.tool === 'manage_alerts_and_snipers') {
      pushAppProposalPlan(run.result.data.proposalPlan);
    } else if (run.result.tool === 'manage_loadouts') {
      pushAppProposalPlan(run.result.data.proposalPlan);
    } else if (run.result.tool === 'compare_riven_rolls') {
      const comp = run.result.data;
      const key = `riven-compare:${comp.weapon}:${comp.rollA.score}:${comp.rollB.score}`;
      cards.push({
        kind: 'riven_compare',
        id: key,
        comparison: comp,
      });
    } else if (run.result.tool === 'sandbox_exec') {
      const trace = run.result.data.trace;
      for (const widget of trace.emittedWidgets) {
        const key = `widget:${widget.id}`;
        if (!seenWidgetIds.has(key)) {
          seenWidgetIds.add(key);
          cards.push({
            kind: 'widget_sandbox',
            id: key,
            spec: {
              ...widget,
              sourceCode: widget.sourceCode ?? trace.executedCode,
            },
            auditTrace: trace,
          });
        }
      }
    } else if (run.result.tool === 'tool_forge') {
      const data = run.result.data;
      const toolRec = data.toolRecord ?? data.pendingToolCandidate;
      const watcherRec = data.watcherRecord ?? data.pendingWatcherCandidate;
      if (toolRec) {
        const key = `tool-forge:tool:${toolRec.toolName}:${toolRec.version}`;
        if (!seenToolForgeIds.has(key)) {
          seenToolForgeIds.add(key);
          cards.push({
            kind: 'tool_forge_verification',
            id: key,
            target: { kind: 'tool', record: toolRec },
            report: data.verificationReport ?? null,
            rawCandidateArgs: data.rawCandidateArgs,
            pinnedToPalette: toolRec.pinnedToPalette,
          });
        }
      } else if (watcherRec) {
        const key = `tool-forge:watcher:${watcherRec.watcherName}:${watcherRec.updatedAtMs}`;
        if (!seenToolForgeIds.has(key)) {
          seenToolForgeIds.add(key);
          cards.push({
            kind: 'tool_forge_verification',
            id: key,
            target: { kind: 'watcher', record: watcherRec },
            report: data.verificationReport ?? null,
            rawCandidateArgs: data.rawCandidateArgs,
          });
        }
      }
    } else if (
      typeof run.result.tool === 'string' &&
      run.result.tool.startsWith('custom_') &&
      'data' in run.result &&
      run.result.data &&
      typeof run.result.data === 'object'
    ) {
      const customData = run.result.data as {
        emittedWidgets?: readonly WidgetSandboxSpec[];
      };
      if (Array.isArray(customData.emittedWidgets)) {
        for (const widget of customData.emittedWidgets) {
          const key = `widget:${widget.id}`;
          if (!seenWidgetIds.has(key)) {
            seenWidgetIds.add(key);
            cards.push({
              kind: 'widget_sandbox',
              id: key,
              spec: widget,
            });
          }
        }
      }
    }
  }

  for (const run of toolRuns) {
    if (run.result.ok || run.result.tool !== 'tool_forge' || !('verificationReport' in run.result)) {
      continue;
    }
    const failedForge = run.result;
    if (!failedForge.verificationReport) continue;
    const toolRec = failedForge.pendingToolCandidate;
    const watcherRec = failedForge.pendingWatcherCandidate;
    if (toolRec) {
      const key = `tool-forge:blocked:${toolRec.toolName}:${failedForge.verificationReport.verifiedAtMs}`;
      if (!seenToolForgeIds.has(key)) {
        seenToolForgeIds.add(key);
        cards.push({
          kind: 'tool_forge_verification',
          id: key,
          target: { kind: 'tool', record: toolRec },
          report: failedForge.verificationReport,
          rawCandidateArgs: failedForge.rawCandidateArgs,
          pinnedToPalette: toolRec.pinnedToPalette,
        });
      }
    } else if (watcherRec) {
      const key = `tool-forge:blocked:${watcherRec.watcherName}:${failedForge.verificationReport.verifiedAtMs}`;
      if (!seenToolForgeIds.has(key)) {
        seenToolForgeIds.add(key);
        cards.push({
          kind: 'tool_forge_verification',
          id: key,
          target: { kind: 'watcher', record: watcherRec },
          report: failedForge.verificationReport,
          rawCandidateArgs: failedForge.rawCandidateArgs,
        });
      }
    }
  }

  return cards;
}
