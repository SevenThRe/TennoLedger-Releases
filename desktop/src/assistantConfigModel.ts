import type {
  AlertsSniperToolResult,
  AppActionExecutionReceipt,
  AppActionProposalPlan,
  ArbitrationToolResult,
  ExtendedAppControlResult,
} from './assistant/appCapabilitiesModel.ts';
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
  return ASSISTANT_PROVIDER_ENV_VARS[presetId] ?? [];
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

export type AgenticVisionConsent = 'off' | 'warframe_only' | 'active_window';

export type AssistantConfig = {
  presetId: AssistantPresetId;
  protocol: AssistantProtocol;
  baseUrl: string;
  model: string;
  requiresApiKey: boolean;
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

export type AssistantConfigErrorField = 'baseUrl' | 'model' | 'apiKey';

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
  | { ok: false; tool: 'compare_riven_rolls'; error: string };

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
  | AssistantRivenCompareCard;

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
    defaultModel: 'deepseek-chat',
    requiresApiKey: true,
    suggestedModels: ['deepseek-chat', 'deepseek-reasoner'],
  },
  {
    id: 'openai',
    nameZh: 'OpenAI',
    nameEn: 'OpenAI',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1-mini',
    requiresApiKey: true,
    suggestedModels: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o-mini'],
  },
  {
    id: 'anthropic',
    nameZh: 'Anthropic Claude',
    nameEn: 'Anthropic Claude',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514',
    requiresApiKey: true,
    suggestedModels: ['claude-sonnet-4-20250514', 'claude-3-5-haiku-latest'],
  },
  {
    id: 'google',
    nameZh: 'Google Gemini',
    nameEn: 'Google Gemini',
    protocol: 'google',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    requiresApiKey: true,
    suggestedModels: [
      'gemini-2.5-flash',
      'gemini-2.5-pro',
      'gemini-2.5-flash-lite',
      'gemini-flash-latest',
    ],
  },
  {
    id: 'qwen',
    nameZh: '通义千问（DashScope）',
    nameEn: 'Qwen (DashScope)',
    protocol: 'openai-compatible',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    requiresApiKey: true,
    suggestedModels: ['qwen-plus', 'qwen-turbo', 'qwen-max'],
  },
  {
    id: 'kimi',
    nameZh: 'Kimi（月之暗面 Moonshot）',
    nameEn: 'Kimi (Moonshot)',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'moonshot-v1-32k',
    requiresApiKey: true,
    suggestedModels: ['kimi-k2-0711-preview', 'moonshot-v1-32k', 'moonshot-v1-128k'],
  },
  {
    id: 'glm',
    nameZh: '智谱 GLM',
    nameEn: 'Zhipu GLM',
    protocol: 'openai-compatible',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-plus',
    requiresApiKey: true,
    suggestedModels: ['glm-4-plus', 'glm-4-air', 'glm-4-flash'],
  },
  {
    id: 'siliconflow',
    nameZh: '硅基流动（SiliconFlow）',
    nameEn: 'SiliconFlow',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'deepseek-ai/DeepSeek-V3',
    requiresApiKey: true,
    suggestedModels: ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen2.5-32B-Instruct', 'Qwen/Qwen2.5-7B-Instruct'],
  },
  {
    id: 'openrouter',
    nameZh: 'OpenRouter',
    nameEn: 'OpenRouter',
    protocol: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    requiresApiKey: true,
    suggestedModels: ['openai/gpt-4o-mini', 'anthropic/claude-sonnet-4'],
  },
  {
    id: 'groq',
    nameZh: 'Groq',
    nameEn: 'Groq',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    requiresApiKey: true,
    suggestedModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'qwen-qwq-32b'],
  },
  {
    id: 'xai',
    nameZh: 'xAI Grok',
    nameEn: 'xAI Grok',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-3-mini',
    requiresApiKey: true,
    suggestedModels: ['grok-3-mini', 'grok-3'],
  },
  {
    id: 'volcengine',
    nameZh: '火山方舟 / 豆包',
    nameEn: 'Volcengine Ark (Doubao)',
    protocol: 'openai-compatible',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: 'doubao-seed-1-6-250615',
    requiresApiKey: true,
    suggestedModels: ['doubao-seed-1-6-250615', 'deepseek-v3-250324'],
  },
  {
    id: 'minimax',
    nameZh: 'MiniMax',
    nameEn: 'MiniMax',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.minimaxi.com/v1',
    defaultModel: 'MiniMax-M1',
    requiresApiKey: true,
    suggestedModels: ['MiniMax-M1', 'MiniMax-Text-01'],
  },
  {
    id: 'ollama',
    nameZh: 'Ollama（本地模型）',
    nameEn: 'Ollama (Local)',
    protocol: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:7b',
    requiresApiKey: false,
    suggestedModels: ['qwen2.5:7b', 'llama3.1:8b'],
  },
  {
    id: 'lmstudio',
    nameZh: 'LM Studio（本地模型）',
    nameEn: 'LM Studio (Local)',
    protocol: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:1234/v1',
    defaultModel: 'local-model',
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

    const baseUrl =
      typeof obj.baseUrl === 'string' ? obj.baseUrl.trim().slice(0, 1024) : (preset?.baseUrl ?? '');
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
            const safeId = id.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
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
            const requestedActive =
              typeof obj.activeProfileId === 'string' && profiles[obj.activeProfileId]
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
    const safeId = id.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
    if (!safeId) continue;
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
      ...sanitizeMemoryPreferenceFields(profile),
      ...(caps ? { capabilities: caps } : {}),
    };
  }
  const activeProfileId = profiles[store.activeProfileId]
    ? store.activeProfileId
    : Object.keys(profiles)[0] ?? 'deepseek';
  if (!profiles[activeProfileId]) {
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
  return (
    store.profiles[store.activeProfileId] ??
    Object.values(store.profiles)[0] ??
    buildProfileFromPreset('deepseek')
  );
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
  const existing = store.profiles[presetId];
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
  const target = store.profiles[profileId];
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

export function isLoopbackHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '::1' || lower === '[::1]';
}

export function isLoopbackBaseUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return isLoopbackHostname(parsed.hostname);
  } catch {
    return false;
  }
}

export function validateAssistantBaseUrl(raw: string):
  | { ok: true; normalizedUrl: string; loopback: boolean }
  | {
      ok: false;
      code: 'empty' | 'invalid_url' | 'insecure_http' | 'unsupported_scheme' | 'embedded_credentials';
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
  const loopback = isLoopbackHostname(parsed.hostname);
  if (parsed.protocol === 'https:') {
    const normalized = parsed.toString().replace(/\/+$/, '');
    return { ok: true, normalizedUrl: normalized, loopback };
  }
  if (parsed.protocol === 'http:') {
    if (loopback) {
      const normalized = parsed.toString().replace(/\/+$/, '');
      return { ok: true, normalizedUrl: normalized, loopback: true };
    }
    return {
      ok: false,
      code: 'insecure_http',
      messageZh: '远程服务必须使用 HTTPS（仅本地 127.0.0.1 / localhost 允许 HTTP）',
      messageEn: 'Remote endpoints must use HTTPS (HTTP is only allowed for localhost / 127.0.0.1)',
    };
  }
  return {
    ok: false,
    code: 'unsupported_scheme',
    messageZh: '仅支持 HTTPS 或本地回环 HTTP 地址',
    messageEn: 'Only HTTPS or loopback HTTP URLs are supported',
  };
}

export function validateAssistantConfig(
  config: AssistantConfig,
  hasSavedKey: boolean,
  inlineKey = '',
): AssistantConfigValidation {
  const errors: AssistantConfigError[] = [];

  const urlCheck = validateAssistantBaseUrl(config.baseUrl);
  if (!urlCheck.ok) {
    errors.push({
      field: 'baseUrl',
      code: urlCheck.code,
      messageZh: urlCheck.messageZh,
      messageEn: urlCheck.messageEn,
    });
  }

  const trimmedModel = config.model.trim();
  if (!trimmedModel) {
    errors.push({
      field: 'model',
      code: 'empty_model',
      messageZh: '请填写模型 ID（例如 deepseek-chat、gpt-4.1-mini）',
      messageEn: 'Please enter a model ID (e.g. deepseek-chat, gpt-4.1-mini)',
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

const NON_CHAT_MODEL_RE =
  /(?:^|[-_/.:])(embedding|embed|rerank|whisper|tts|speech|audio|dall-e|imagen|image|nano-banana|lyria|veo|moderation|babbage|davinci|text-similarity|text-search|code-search|realtime|transcribe|robotics|computer-use|deep-research|aqa)(?:$|[-_/.:])/i;

const DEPRIORITIZED_CHAT_MODEL_RE =
  /(?:^|[-_/.:])(gemma|antigravity|omni|customtools|exp|experimental|learnlm)(?:$|[-_/.:])/i;

export function isChatCapableModelId(modelId: string): boolean {
  const trimmed = modelId.trim();
  if (!trimmed) return false;
  return !NON_CHAT_MODEL_RE.test(trimmed);
}

function modelChatPriorityScore(
  model: Pick<AssistantRemoteModel, 'id' | 'availability'>,
  protocol: AssistantProtocol,
  suggestedIndexMap: ReadonlyMap<string, number>,
): number {
  const id = model.id.trim().toLowerCase();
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
    score -= 600;
  }
  if (/(?:^|[-_/.:])preview(?:$|[-_/.:])/i.test(id)) {
    score -= 180;
  }

  if (protocol === 'google') {
    if (id.includes('flash-lite')) score += 420;
    else if (id.includes('flash')) score += 260;
    else if (id.includes('pro')) score += 120;
    if (id.includes('latest')) score += 80;
    // Prefer newer stable Gemini generations over legacy 1.x/2.x series.
    const verMatch = id.match(/^gemini-(\d+(?:\.\d+)?)/);
    if (verMatch) {
      const ver = Number(verMatch[1]);
      if (Number.isFinite(ver)) {
        score += Math.round(ver * 55);
      }
    }
  }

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
  config: Pick<AssistantConfig, 'protocol' | 'baseUrl' | 'requiresApiKey'>,
  apiKey?: string,
): AssistantModelsEndpointRequest {
  const urlCheck = validateAssistantBaseUrl(config.baseUrl);
  if (!urlCheck.ok) {
    throw new Error(urlCheck.messageEn);
  }
  const trimmedBaseUrl = urlCheck.normalizedUrl;
  const key = (apiKey ?? '').trim();

  if (config.protocol === 'anthropic') {
    const headers: Record<string, string> = {
      'anthropic-version': '2023-06-01',
    };
    if (key) headers['x-api-key'] = key;
    return {
      url: `${trimmedBaseUrl}/models?limit=100`,
      headers,
    };
  }

  if (config.protocol === 'google') {
    const headers: Record<string, string> = {};
    if (key) headers['x-goog-api-key'] = key;
    return {
      url: `${trimmedBaseUrl}/models?pageSize=100`,
      headers,
    };
  }

  const headers: Record<string, string> = {};
  if (key) {
    headers.Authorization = `Bearer ${key}`;
  }

  const parsed = new URL(trimmedBaseUrl);
  const fallbackUrls: string[] = [];
  if (urlCheck.loopback && parsed.port === '11434') {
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

export function parseProviderModelsResponse(
  protocol: AssistantProtocol,
  payload: unknown,
): AssistantRemoteModel[] {
  const collected: AssistantRemoteModel[] = [];
  const obj = asRecord(payload);

  const rawList: unknown[] = Array.isArray(payload)
    ? payload
    : Array.isArray(obj?.data)
      ? obj.data
      : Array.isArray(obj?.models)
        ? obj.models
        : [];

  const isModelsArray = !Array.isArray(payload) && !Array.isArray(obj?.data) && Array.isArray(obj?.models);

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
      const rawName = typeof rec.name === 'string' ? rec.name.trim() : typeof rec.id === 'string' ? rec.id.trim() : '';
      const id = rawName.replace(/^models\//i, '').trim();
      if (!id) continue;
      const displayName = typeof rec.displayName === 'string' ? rec.displayName.trim() : '';
      const contextLength = positiveNumber(rec.inputTokenLimit) ?? positiveNumber(rec.context_length);
      collected.push({
        id,
        label: displayName || id,
        ownedBy: 'google',
        ...(contextLength ? { contextLength } : {}),
      });
      continue;
    }

    if (isModelsArray && (typeof rec.name === 'string' || typeof rec.model === 'string')) {
      // Ollama /api/tags format
      const id = (typeof rec.name === 'string' && rec.name.trim()) || (typeof rec.model === 'string' ? rec.model.trim() : '');
      if (!id) continue;
      const details = asRecord(rec.details);
      const family = typeof details?.family === 'string' && details.family.trim() ? details.family.trim() : 'ollama';
      collected.push({
        id,
        label: id,
        ownedBy: family,
      });
      continue;
    }

    // OpenAI / OpenAI-compatible / Anthropic { data: [...] }
    const rawId =
      (typeof rec.id === 'string' && rec.id.trim()) ||
      (typeof rec.model === 'string' && rec.model.trim()) ||
      (typeof rec.name === 'string' && rec.name.trim()) ||
      '';
    if (!rawId) continue;

    const displayName =
      (typeof rec.display_name === 'string' && rec.display_name.trim()) ||
      (typeof rec.name === 'string' && rec.name.trim()) ||
      rawId;
    const ownedByRaw =
      typeof rec.owned_by === 'string' && rec.owned_by.trim()
        ? rec.owned_by.trim()
        : protocol === 'anthropic'
          ? 'anthropic'
          : undefined;
    const contextLength =
      positiveNumber(rec.context_length) ??
      positiveNumber(rec.context_window) ??
      positiveNumber(rec.max_context_length);

    collected.push({
      id: rawId,
      label: displayName,
      ...(ownedByRaw ? { ownedBy: ownedByRaw } : {}),
      ...(contextLength ? { contextLength } : {}),
    });
  }

  // Deduplicate by id while preserving first appearance, filter out non-chat utility/media models
  // (falling back to all deduped entries only if a custom endpoint contains zero chat-like IDs).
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

export function extractAssistantCardsFromToolResults(
  toolRuns: readonly AssistantToolRunRecord[],
): AssistantResultCard[] {
  const cards: AssistantResultCard[] = [];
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
      } else if (data.dataset === 'relics' && data.mode === 'target_lookup') {
        pushRelicPlanCards(data.plan);
      } else if (data.dataset === 'todos' && data.result.totalCount > 0) {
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
        } else if (data.action === 'list' && data.totalCount > 0) {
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
    }
  }

  return cards;
}
