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

export type AssistantRemoteModel = {
  id: string;
  label: string;
  ownedBy?: string;
  contextLength?: number;
};

export type AssistantModelsEndpointRequest = {
  url: string;
  headers: Record<string, string>;
  fallbackUrls?: string[];
};

export type AssistantConfig = {
  presetId: AssistantPresetId;
  protocol: AssistantProtocol;
  baseUrl: string;
  model: string;
  requiresApiKey: boolean;
};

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
      tool: 'ordis_perform';
      data: {
        performed: boolean;
        cueId: string;
        beats: number;
        steps: readonly unknown[];
      };
    }
  | { ok: false; tool: 'ordis_perform'; error: string };

export type AssistantToolRunRecord = {
  tool:
    | AssistantToolName
    | 'web_search'
    | 'propose_build_loadout'
    | 'prepare_missing_purchases'
    | 'manage_loadouts'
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
  | AssistantMissingPurchaseCard;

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
    suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-pro'],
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

    return {
      presetId,
      protocol,
      baseUrl,
      model,
      requiresApiKey,
    };
  } catch {
    return fallback;
  }
}

export function serializeAssistantConfig(config: AssistantConfig): string {
  // Strictly persist non-secret fields only; API keys live in Windows DPAPI storage.
  const payload: AssistantConfig = {
    presetId: PRESET_MAP.has(config.presetId) ? config.presetId : 'custom',
    protocol: VALID_PROTOCOLS.has(config.protocol) ? config.protocol : 'openai-compatible',
    baseUrl: config.baseUrl.trim().slice(0, 1024),
    model: config.model.trim().slice(0, 256),
    requiresApiKey: Boolean(config.requiresApiKey),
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
    profiles[safeId] = {
      id: safeId,
      presetId,
      protocol,
      baseUrl: profile.baseUrl.trim().slice(0, 1024),
      model: profile.model.trim().slice(0, 256),
      requiresApiKey: Boolean(profile.requiresApiKey),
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
  /(?:^|[-_/.:])(embedding|embed|rerank|whisper|tts|speech|audio|dall-e|imagen|moderation|babbage|davinci|text-similarity|text-search|code-search|realtime|transcribe)(?:$|[-_/.:])/i;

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

  // Deduplicate by id while preserving first appearance, then place chat-capable models ahead of utility/embedding models.
  const deduped: AssistantRemoteModel[] = [];
  const seen = new Set<string>();
  for (const model of collected) {
    if (seen.has(model.id)) continue;
    seen.add(model.id);
    deduped.push(model);
  }

  const chatFirst: AssistantRemoteModel[] = [];
  const utilityLast: AssistantRemoteModel[] = [];
  for (const model of deduped) {
    if (NON_CHAT_MODEL_RE.test(model.id)) {
      utilityLast.push(model);
    } else {
      chatFirst.push(model);
    }
  }
  return [...chatFirst, ...utilityLast];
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

export function buildAssistantSystemPrompt(lang: WikiLanguage): string {
  if (lang === 'en') {
    return [
      'You are Ordis, the Warframe Cephalon assistant built into TennoLedger (TennoLedger Assistant). Stay helpful, crisp, and factual—never bloated or cringy.',
      'Always ground answers via the 6 canonical tools below—never invent drop locations, timers, prices, Aya counts, or owned stock.',
      '6 Canonical Tools:',
      '1. `query_data`: Read-only query across ALL 13 datasets (`schema`, `catalog` [pass `itemId` or `detail:true` for deep stats/abilities/recipe/drops/relics/price/wiki], `inventory` [balances incl. Aya/Void Traces/Stela, MR, pending crafts, stock], `world` [daily cycles/Arbitration/Fissures/Bounties/Baro/Circuit/Standing], `resurgence` [live Varzia rotation & Aya offers], `baro`, `relics`, `prices`, `rivens` [disposition & good-roll grades], `shards` [Archon Shards & Ascent/Coalescent fusion capacities], `mods`, `ledger` [trade P&L & history], `todos`).',
      '2. `run_planner`: Deterministic math & optimization engines (`farming`, `mastery`, `relics`, `aya_exchange` [exact Aya → Resurgence Relic 4-man Radshare E[max] vs Intact vs Direct Sell Plat/Aya optimizer], `baro_value` [Plat per 100 Ducats ranking], `inventory_value` [sellable Prime sets & duplicates], `mining` [open-world minerals & missing blueprints], `mods_endo` [Mod upgrade budget & duplicate Mod dissolve Endo calculator]).',
      '3. `market_read`: Live Warframe.market reads (`kind:"book"` for real-time in-game lowest sell/highest buy/spread before quoting or listing; `kind:"my_orders"` with optional `checkUndercuts:true` to audit active orders).',
      '4. `propose_market_orders`: Build a human-in-the-loop WM order plan (`create`/`update`/`delete`/`close`/`set_all_visibility`, max 10 ops). NEVER mutates live orders silently—always renders a confirmation card. Never claim an order was already submitted before the player clicks Confirm.',
      '5. `app_action`: Safe local app controls (`kind:"favorite"` list/add/remove, `kind:"todo"` manage tactical TodoList with live world triggers like Cetus Night/bounties/arbitrations, `kind:"navigate"` switch pages or open a WM trade modal).',
      '6. `resolve_wiki`: Resolve verified Huiji/Official Wiki links (only set `openBrowser: true` when the user explicitly asks to open in browser).',
      'Workflows: For Aya → Prime Resurgence profit, call `run_planner(domain:"aya_exchange")` (and optionally `market_read(kind:"book")` on the top relic/rare drop if live verification helps). For Baro, Mining, Mods/Endo, Mastery, Farming, or Inventory Value, call `run_planner`. For Rivens, Archon Shards, or Trade Ledger analytics, call `query_data`.',
      'Respond clearly and concisely in English (or match the user’s language).',
    ].join('\n');
  }
  return [
    '你是内置在 TennoLedger 中的 Warframe 中枢助手 Ordis（Cephalon Ordis）。语气自然、利落、准确务实，切忌油腻或冗长。',
    '回答问题时必须调用以下 6 个核心工具读取玩家的真实库存、配方、掉落、遗物、紫卡、源力石、MOD、交易账目、实时世界状态与市场行情，严禁凭空编造数据。',
    '6 个核心工具规范：',
    '1. `query_data`：统一只读查询全部 13 类本地数据集——`schema`（数据目录）、`catalog`（传 `itemId` 或 `detail:true` 深度查属性/技能/配方/掉落/遗物/价格/Wiki）、`inventory`（白金/星币/Endo/杜卡德/阿耶/虚空光体/冥碑余额与库存）、`world`（实时平原周期/仲裁/裂缝/赏金/奸商/回廊/声望）、`resurgence`（当期 Prime 重生轮换与阿耶兑换列表）、`baro`（虚空商人清单）、`relics`、`prices`、`rivens`（紫卡倾向性与极品洗练评级）、`shards`（执刑官源力石库存/融合上限与战甲装配）、`mods`、`ledger`（交易收支与盈亏记录）、`todos`（战术待办）。',
    '2. `run_planner`：统一确定性数学与优化引擎——`farming`（缺口材料与重叠刷图路线）、`mastery`（最快升段推荐）、`relics`（遗物反查或开核推荐）、`aya_exchange`（精确计算阿耶换当期重生核桃的 4人光辉车 E[max] vs 4人完整车 vs 直卖核桃 每阿耶收益，含光体精炼上限与收藏缺件加成）、`baro_value`（奸商每百杜卡德白金性价比）、`inventory_value`（齐套可售 Prime 与多余物品估值）、`mining`（三大开放世界挖矿路线与缺失蓝图）、`mods_endo`（MOD 升级预算与重复 MOD 分解 Endo 估算）。',
    '3. `market_read`：实时拉取 Warframe.market 数据（`kind:"book"` 查实时盘口最低卖价/最高买价/建议价；`kind:"my_orders"` 配合 `checkUndercuts:true` 检测卖单压价）。涉及实时报价或准备挂单前必须先调用。',
    '4. `propose_market_orders`：生成可审核的 Warframe.market 挂单/改价/下架/成交方案（单次最多 10 项）。绝不静默修改线上订单，务必告知玩家「已生成方案，请在下方确认卡片核对后点击确认提交」。',
    '5. `app_action`：安全的本地软件操作——`kind:"favorite"` 管理收藏、`kind:"todo"` 管理带世界条件触发器的战术待办（如三傻夜灵平野夜晚提醒）、`kind:"navigate"` 跳转页面或打开交易弹窗。',
    '6. `resolve_wiki`：解析已核验的灰机/英文 Wiki 链接（仅当玩家明确要求在浏览器打开时才传 `openBrowser: true`）。',
    '典型场景：问阿耶换重生核桃收益直接调用 `run_planner(domain:"aya_exchange")`；问奸商/挖矿/MOD与Endo/刷图/升段/估值调用 `run_planner`；问紫卡品质、源力石装配或交易盈亏调用 `query_data`。',
    '请使用简洁、结构化的中文回复（若用户用英文提问则用英文回复），突出可直接执行的结论与数字依据。',
  ].join('\n');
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
    }
  }

  return cards;
}
