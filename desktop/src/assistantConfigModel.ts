import type {
  AssistantToolName,
  AssistantToolResponse,
  DailyPriority,
  PlanFarmingRoute,
} from './assistantModel.ts';
import { validateWikiUrl, type WikiLanguage, type WikiProvider } from './wiki.ts';

export const ASSISTANT_SAVED_KEY_SENTINEL = '__TENNO_SAVED_KEY__';
export const ASSISTANT_CONFIG_STORAGE_KEY = 'tennoledger.assistant.config.v1';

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

export type AssistantConfig = {
  presetId: AssistantPresetId;
  protocol: AssistantProtocol;
  baseUrl: string;
  model: string;
  requiresApiKey: boolean;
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

export type AssistantToolRunRecord = {
  tool: AssistantToolName | string;
  args?: unknown;
  result: AssistantToolResponse;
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

export type AssistantResultCard =
  | AssistantWikiCard
  | AssistantFarmRouteCard
  | AssistantDailyPriorityCard;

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
    defaultModel: 'moonshot-v1-8k',
    requiresApiKey: true,
    suggestedModels: ['moonshot-v1-8k', 'moonshot-v1-32k'],
  },
  {
    id: 'glm',
    nameZh: '智谱 GLM',
    nameEn: 'Zhipu GLM',
    protocol: 'openai-compatible',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    requiresApiKey: true,
    suggestedModels: ['glm-4-flash', 'glm-4-plus'],
  },
  {
    id: 'siliconflow',
    nameZh: '硅基流动（SiliconFlow）',
    nameEn: 'SiliconFlow',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'Qwen/Qwen2.5-7B-Instruct',
    requiresApiKey: true,
    suggestedModels: ['Qwen/Qwen2.5-7B-Instruct', 'deepseek-ai/DeepSeek-V3'],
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

export function buildAssistantSystemPrompt(lang: WikiLanguage): string {
  if (lang === 'en') {
    return [
      'You are TennoLedger Assistant, a built-in Warframe companion inside the TennoLedger desktop app.',
      'Always use the provided tools to ground answers in the user’s real inventory, crafting recipes, drop tables, live world state, and verified Warframe Wiki links—never invent drop locations, timers, or owned counts.',
      'Tool usage guidelines:',
      '- Call `search_items` first when the user names Warframes, weapons, mods, arcanes, or resources to resolve exact catalog `itemId`s.',
      '- Call `plan_farming` with resolved `itemId`s (or empty input to plan the user’s favorites) when asked what to farm or what materials are missing.',
      '- Call `get_daily_snapshot` when asked what to do today, current cycles, Arbitrations, Void Fissures, Bounties, Baro Ki’Teer, Duviri Circuit, or remaining daily Syndicate standing.',
      '- Call `resolve_and_open_wiki` when asked for Wiki links or explanations; only set `openBrowser: true` if the user explicitly asks to open the page in their browser.',
      'Respond clearly and concisely in English (or match the user’s language if they write in Chinese).',
    ].join('\n');
  }
  return [
    '你是 TennoLedger 内置的 Warframe（星际战甲）AI 助手。',
    '回答问题时必须优先调用提供的本地工具查询玩家的真实库存、制作配方、掉落表、实时世界状态与已核验的 Wiki 链接，绝不要凭空编造掉落地点、倒计时或库存数量。',
    '工具使用规范：',
    '- 当玩家提到具体战甲、武器、MOD、赋能或材料时，先调用 `search_items` 获取准确的目录 `itemId`。',
    '- 当玩家询问刷取路线、缺少什么材料或收藏目标规划时，调用 `plan_farming`（可传入解析出的 `itemId`，或留空规划当前收藏）。',
    '- 当玩家询问今天刷什么、平原昼夜、仲裁、虚空裂缝、赏金、奸商、无尽回廊或每日声望上限时，调用 `get_daily_snapshot`。',
    '- 当玩家查询 Wiki 词条或要求打开灰机/英文 Wiki 时，调用 `resolve_and_open_wiki`（仅当玩家明确要求“打开/跳转浏览器”时才传 `openBrowser: true`）。',
    '请使用简洁、结构化的中文回复（若用户用英文提问则用英文回复），重点突出可执行建议。',
  ].join('\n');
}

export function extractAssistantCardsFromToolResults(
  toolRuns: readonly AssistantToolRunRecord[],
): AssistantResultCard[] {
  const cards: AssistantResultCard[] = [];
  const seenWikiUrls = new Set<string>();
  const seenRouteKeys = new Set<string>();
  const seenPriorityKeys = new Set<string>();

  for (const run of toolRuns) {
    if (!run.result || !run.result.ok) continue;

    if (run.result.tool === 'resolve_and_open_wiki') {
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
    } else if (run.result.tool === 'search_items') {
      for (const item of run.result.data.items.slice(0, 4)) {
        const safeUrl = validateWikiUrl(item.wikiUrl);
        if (!safeUrl || seenWikiUrls.has(safeUrl)) continue;
        seenWikiUrls.add(safeUrl);
        const provider: WikiProvider = safeUrl.includes('huijiwiki.com') ? 'huiji' : 'english';
        const title = item.zh && item.zh !== item.name ? `${item.zh} / ${item.name}` : item.zh || item.name;
        const subtitleParts: string[] = [];
        if (item.category) subtitleParts.push(item.category);
        if (item.owned !== null) subtitleParts.push(`×${item.owned}`);
        if (item.favorite) subtitleParts.push('★');
        cards.push({
          kind: 'wiki',
          id: `wiki:${safeUrl}`,
          title,
          subtitle: subtitleParts.join(' · ') || undefined,
          provider,
          url: safeUrl,
          direct: !safeUrl.includes('Special:Search'),
        });
      }
    } else if (run.result.tool === 'plan_farming') {
      for (const route of run.result.data.recommendedRoutes.slice(0, 5)) {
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
    } else if (run.result.tool === 'get_daily_snapshot') {
      for (const priority of run.result.data.suggestedPriorities.slice(0, 4)) {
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
  }

  return cards;
}
