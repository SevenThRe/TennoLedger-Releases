/**
 * Pure error classification model for the AI assistant.
 * Translates raw provider/network/SDK errors into actionable bilingual diagnostics.
 * Zero React/Tauri/DOM dependencies (ARCH001 pure model).
 */
import {
  hasBackendErrorCode,
  localizeBackendError,
  parseBackendError,
} from '../backendErrorModel.ts';

export type AssistantErrorCategory =
  | 'auth_invalid'
  | 'quota_exceeded'
  | 'rate_limited'
  | 'model_not_found'
  | 'tools_unsupported'
  | 'image_input_unsupported'
  | 'context_too_long'
  | 'invalid_request'
  | 'network_error'
  | 'local_unreachable'
  | 'timeout'
  | 'aborted'
  | 'unknown';

export type AssistantErrorAction =
  | 'retry'
  | 'open_settings'
  | 'new_session'
  | 'none';

export type ClassifiedAssistantError = {
  category: AssistantErrorCategory;
  statusCode?: number;
  titleZh: string;
  titleEn: string;
  detailZh: string;
  detailEn: string;
  action: AssistantErrorAction;
  rawMessage: string;
};

function unwrapRetryError(err: unknown): unknown {
  let current: unknown = err;
  for (let depth = 0; depth < 8; depth++) {
    if (!current || typeof current !== 'object') break;
    const rec = current as Record<string, unknown>;
    if (rec.lastError && typeof rec.lastError === 'object') {
      current = rec.lastError;
      continue;
    }
    if (Array.isArray(rec.errors) && rec.errors.length > 0) {
      const last = rec.errors[rec.errors.length - 1];
      if (last && typeof last === 'object' && last !== current) {
        current = last;
        continue;
      }
    }
    break;
  }
  return current;
}

function readNumericStatus(obj: unknown): number | undefined {
  if (!obj || typeof obj !== 'object') return undefined;
  const rec = obj as Record<string, unknown>;
  if (typeof rec.statusCode === 'number' && Number.isFinite(rec.statusCode)) {
    return rec.statusCode;
  }
  if (typeof rec.status === 'number' && Number.isFinite(rec.status)) {
    return rec.status;
  }
  return undefined;
}

function extractStatusCode(err: unknown, rawMessage: string): number | undefined {
  const unwrapped = unwrapRetryError(err);
  for (const candidate of [unwrapped, err]) {
    const direct = readNumericStatus(candidate);
    if (direct !== undefined) return direct;
    if (candidate && typeof candidate === 'object' && 'cause' in candidate) {
      const causeStatus = readNumericStatus((candidate as { cause?: unknown }).cause);
      if (causeStatus !== undefined) return causeStatus;
    }
  }
  const match = rawMessage.match(/\b(?:HTTP|status(?:\s+code)?)\s*[:(]?\s*([45]\d{2})\b/i);
  if (match) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function extractApiBodyMessage(responseBody: unknown): string {
  if (typeof responseBody !== 'string' || !responseBody.trim()) return '';
  try {
    const parsed = JSON.parse(responseBody) as {
      error?: { message?: unknown } | string;
      message?: unknown;
    };
    const apiMsg =
      typeof parsed?.error === 'string'
        ? parsed.error
        : parsed?.error && typeof parsed.error === 'object' && typeof parsed.error.message === 'string'
          ? parsed.error.message
          : typeof parsed?.message === 'string'
            ? parsed.message
            : '';
    return apiMsg.trim();
  } catch {
    return '';
  }
}

function extractRawMessage(err: unknown): string {
  const target = unwrapRetryError(err);
  if (typeof target === 'string') return target.trim();
  if (target && typeof target === 'object') {
    const rec = target as { message?: unknown; responseBody?: unknown; data?: unknown };
    const baseMessage =
      target instanceof Error
        ? target.message.trim()
        : typeof rec.message === 'string'
          ? rec.message.trim()
          : '';
    const bodyMsg =
      extractApiBodyMessage(rec.responseBody) ||
      (rec.data &&
      typeof rec.data === 'object' &&
      'error' in rec.data &&
      (rec.data as { error?: { message?: unknown } }).error &&
      typeof (rec.data as { error?: { message?: unknown } }).error?.message === 'string'
        ? String((rec.data as { error?: { message?: unknown } }).error?.message).trim()
        : '');
    if (bodyMsg) {
      if (!baseMessage) return bodyMsg;
      if (!baseMessage.includes(bodyMsg)) return `${baseMessage}: ${bodyMsg}`;
    }
    if (baseMessage) return baseMessage;
  }
  if (typeof err === 'string') return err.trim();
  if (err instanceof Error) return err.message.trim();
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message?: unknown }).message ?? '').trim();
  }
  return String(err ?? '').trim();
}

function isDirectAbortObject(val: unknown): boolean {
  if (!val || typeof val !== 'object') return false;
  if (val instanceof Error && val.name === 'AbortError') return true;
  return 'name' in val && (val as { name?: unknown }).name === 'AbortError';
}

export function isAbortError(err: unknown): boolean {
  if (hasBackendErrorCode(err, 'AI_REQUEST_ABORTED')) return true;
  if (!err || typeof err !== 'object') return false;
  const queue: unknown[] = [err];
  const seen = new Set<unknown>();
  let visited = 0;
  while (queue.length > 0 && visited < 16) {
    const current = queue.shift();
    if (!current || seen.has(current)) continue;
    if (hasBackendErrorCode(current, 'AI_REQUEST_ABORTED')) return true;
    if (typeof current !== 'object') continue;
    seen.add(current);
    visited += 1;
    if (isDirectAbortObject(current)) return true;
    const rec = current as Record<string, unknown>;
    if (rec.lastError && typeof rec.lastError === 'object') {
      queue.push(rec.lastError);
    }
    if (rec.cause !== undefined && rec.cause !== null) {
      queue.push(rec.cause);
    }
    if (Array.isArray(rec.errors)) {
      for (let i = rec.errors.length - 1; i >= 0; i--) {
        const item = rec.errors[i];
        if (item !== undefined && item !== null) {
          queue.push(item);
        }
      }
    }
  }
  return false;
}

const REDACTION_TOKEN = '[REDACTED]';

export function redactSecrets(
  text: string,
  secrets?: readonly (string | null | undefined)[],
): string {
  if (!text) return text;
  let out = text;

  if (secrets && secrets.length > 0) {
    for (const rawSecret of secrets) {
      const token = typeof rawSecret === 'string' ? rawSecret.trim() : '';
      if (!token) continue;
      out = out.replaceAll(token, REDACTION_TOKEN);
      try {
        const encoded = encodeURIComponent(token);
        if (encoded && encoded !== token) {
          out = out.replaceAll(encoded, REDACTION_TOKEN);
        }
      } catch {
        // Ignore malformed surrogate pairs
      }
    }
  }

  out = out
    .replace(/\b(Bearer\s+)(?!\[REDACTED\])[A-Za-z0-9._~+/=-]{8,}/gi, `$1${REDACTION_TOKEN}`)
    .replace(/\bsk-(?:ant-)?[A-Za-z0-9_-]{12,}\b/g, REDACTION_TOKEN)
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, REDACTION_TOKEN)
    .replace(/([?&](?:key|api_key|apikey)=)(?!\[REDACTED\])[^&\s]+/gi, `$1${REDACTION_TOKEN}`);

  return out;
}

export function classifyAssistantError(
  err: unknown,
  options: { isLocalEndpoint?: boolean; redactTokens?: readonly (string | null | undefined)[] } = {},
): ClassifiedAssistantError {
  const rawMessage = redactSecrets(extractRawMessage(err) || 'Unknown error', options.redactTokens);
  const lower = rawMessage.toLowerCase();
  const statusCode = extractStatusCode(err, rawMessage);
  const backendError = parseBackendError(err) ?? parseBackendError(rawMessage);
  const backendSource = parseBackendError(err) ? err : rawMessage;

  if (isAbortError(err) || backendError?.code === 'AI_REQUEST_ABORTED') {
    return {
      category: 'aborted',
      titleZh: '已停止生成',
      titleEn: 'Generation stopped',
      detailZh: '本次请求已中止，你可以直接重新发送或继续追问。',
      detailEn: 'The request was cancelled. You can retry or send a follow-up.',
      action: 'retry',
      rawMessage,
    };
  }

  if (
    backendError?.code === 'AI_OFFICIAL_HOST_MISMATCH' ||
    /仅允许发送至官方域名|official\s+domain/i.test(rawMessage)
  ) {
    return {
      category: 'auth_invalid',
      statusCode,
      titleZh: '官方服务商密钥已拦截跨站请求',
      titleEn: 'Official provider key blocked cross-origin request',
      detailZh:
        '当前使用的是官方服务商预设，已保存的密钥仅允许发送至对应官方域名。若需使用第三方中转/代理接口，请在设置中切换为「自定义（Custom）」预设后填写中转 Base URL 与密钥。',
      detailEn:
        'Official provider presets only send saved API keys to their official domains. To use a third-party relay or proxy, switch to the Custom preset in Settings and save your relay Base URL and API key there.',
      action: 'open_settings',
      rawMessage,
    };
  }

  if (
    backendError &&
    (backendError.code === 'AI_KEY_NOT_SAVED' ||
      backendError.code === 'AI_KEY_INVALID' ||
      backendError.code === 'AI_KEY_VAULT_CORRUPTED' ||
      backendError.code === 'AI_KEY_VAULT_INVALID' ||
      backendError.code === 'AI_KEY_DPAPI_FAILED')
  ) {
    return {
      category: 'auth_invalid',
      statusCode,
      titleZh: 'API 密钥无效或未配置',
      titleEn: 'API key missing or invalid',
      detailZh: redactSecrets(localizeBackendError(backendSource, 'zh'), options.redactTokens),
      detailEn: redactSecrets(localizeBackendError(backendSource, 'en'), options.redactTokens),
      action: 'open_settings',
      rawMessage,
    };
  }

  if (
    statusCode === 401 ||
    statusCode === 403 ||
    /\b(invalid[_\s-]?api[_\s-]?key|unauthorized|authentication\s+failed|incorrect\s+api\s+key)\b|未保存.*密钥|尚未.*保存.*密钥|鉴权失败/i.test(
      rawMessage,
    )
  ) {
    return {
      category: 'auth_invalid',
      statusCode,
      titleZh: 'API 密钥无效或无访问权限',
      titleEn: 'Invalid API key or unauthorized',
      detailZh: '请检查当前服务商对应的 API 密钥是否正确、是否过期或是否配置了错误的服务商预设。',
      detailEn: 'Check that the API key for this provider profile is valid and has access to the selected model.',
      action: 'open_settings',
      rawMessage,
    };
  }

  if (
    statusCode === 402 ||
    /\b(insufficient[_\s-]?(balance|quota|funds)|insufficient_quota|credit\s+balance|billing|payment\s+required|exceeded\s+your\s+current\s+quota|quota\s+exceeded\s+for\s+metric)\b|余额不足|欠费/i.test(
      rawMessage,
    ) ||
    (/\bresource_exhausted\b/i.test(rawMessage) && /\bquota\b/i.test(rawMessage)) ||
    (/\blimit:\s*0\b/i.test(rawMessage) && /\b(quota|free_tier)\b/i.test(rawMessage))
  ) {
    return {
      category: 'quota_exceeded',
      statusCode,
      titleZh: '服务商账户余额或免费额度已用尽',
      titleEn: 'Insufficient provider balance or quota',
      detailZh: '上游返回额度耗尽、免费配额受限（如 limit: 0）或欠费提示，请检查服务商配额/账单，或切换同服务商其他模型/配置。',
      detailEn: 'Your provider reported exhausted quota, a zero free-tier limit, or insufficient balance. Check billing/quota or switch models/providers.',
      action: 'open_settings',
      rawMessage,
    };
  }

  if (
    /\b(does\s+not\s+support\s+(image|vision|multimodal)|image[_\s-]?url.*not\s+supported|vision.*not\s+supported|unknown\s+variant\s+`?image_url`?|unsupported\s+content\s+type.*image|multimodal\s+is\s+not\s+supported)\b/i.test(
      rawMessage,
    )
  ) {
    return {
      category: 'image_input_unsupported',
      statusCode,
      titleZh: '当前模型不支持图片识别（视觉输入）',
      titleEn: 'Current model does not support image input',
      detailZh:
        '你当前配置的模型（如纯文本模型 deepseek-chat）不支持解析截图。请切换至支持视觉的模型（如 GPT-4o / Claude Sonnet / Gemini 2.5 Flash / Qwen-VL），或直接粘贴文字配卡 / 分享码。',
      detailEn:
        'Your active model is text-only and cannot read images. Switch to a vision-capable model (GPT-4o / Claude / Gemini / Qwen-VL) or paste build text/share code instead.',
      action: 'open_settings',
      rawMessage,
    };
  }

  if (
    /\b(does\s+not\s+support\s+(tools|function)|tool[_\s-]?calling\s+is\s+not\s+supported|tools\s+are\s+not\s+supported|unsupported.*tool|function\s+calling.*not\s+supported)\b/i.test(
      rawMessage,
    )
  ) {
    return {
      category: 'tools_unsupported',
      statusCode,
      titleZh: '当前模型不支持工具调用（Tool Calling）',
      titleEn: 'Model does not support tool calling',
      detailZh:
        'Ordis 需要模型支持函数调用才能读取游戏库存与实时盘口。请在设置中切换为支持工具调用的对话模型（如 deepseek-chat、gpt-4.1-mini、claude-sonnet-4、gemini-2.5-flash、qwen-plus）。',
      detailEn:
        'Ordis requires Function / Tool Calling to query your inventory and live market. Switch to a tool-capable model in Settings.',
      action: 'open_settings',
      rawMessage,
    };
  }

  if (
    /\b(context[_\s-]?length[_\s-]?exceeded|maximum\s+context\s+length|prompt\s+is\s+too\s+long|too\s+many\s+tokens|max_tokens)\b/i.test(
      rawMessage,
    )
  ) {
    return {
      category: 'context_too_long',
      statusCode,
      titleZh: '对话上下文超出模型长度上限',
      titleEn: 'Conversation exceeded model context window',
      detailZh: '当前对话或模型上下文上限较小（如 8k 模型），建议新建对话或切换更大上下文的模型。',
      detailEn: 'This conversation exceeded the model context limit. Start a new conversation or select a larger-context model.',
      action: 'new_session',
      rawMessage,
    };
  }

  if (
    statusCode === 503 ||
    /\b(overloaded|high\s+demand|service\s+unavailable|temporarily\s+unavailable|server\s+is\s+busy|(?:at|over|server|model|service)\s+capacity)\b/i.test(
      rawMessage,
    )
  ) {
    return {
      category: 'rate_limited',
      statusCode: statusCode ?? 503,
      titleZh: '上游模型高峰拥堵（API 密钥与代理已连通）',
      titleEn: 'Upstream model overloaded (API key & proxy connected)',
      detailZh:
        'API 密钥鉴权与代理链路均正常连通，但当前模型官方算力临时拥堵（HTTP 503）。请稍后重试，或在设置中切换轻量模型（如 Flash）或配置备用模型。',
      detailEn:
        'Your API key and proxy connection succeeded, but this model is experiencing temporary high demand (HTTP 503). Retry shortly, switch to a lighter model (e.g. Flash), or configure a fallback model in Settings.',
      action: 'retry',
      rawMessage,
    };
  }

  if (
    statusCode === 429 ||
    /\b(rate[_\s-]?limit|too\s+many\s+requests|throttl|rpm|tpm)\b/i.test(rawMessage)
  ) {
    return {
      category: 'rate_limited',
      statusCode,
      titleZh: '服务商触发速率限制（代理与网络已连通）',
      titleEn: 'Provider rate limited (network & proxy connected)',
      detailZh: '当前密钥或模型触发请求频率限制（HTTP 429），等待几秒后重试或切换同厂商其他模型即可。',
      detailEn: 'The provider enforced a rate limit (HTTP 429). Wait a few seconds and retry, or switch to another model.',
      action: 'retry',
      rawMessage,
    };
  }

  if (
    statusCode === 404 ||
    /\b(model[_\s-]?not[_\s-]?found|does\s+not\s+exist|unknown\s+model|invalid\s+model)\b/i.test(rawMessage)
  ) {
    return {
      category: 'model_not_found',
      statusCode,
      titleZh: '模型 ID 不存在或接口路径不匹配',
      titleEn: 'Model ID not found or invalid endpoint',
      detailZh: '请在配置中点击「拉取模型」选择该服务商实际支持的模型 ID，并核对 API Base URL。',
      detailEn: 'Open Settings and click Fetch to pick a valid model ID supported by this endpoint.',
      action: 'open_settings',
      rawMessage,
    };
  }

  if (
    statusCode === 400 ||
    /\b(invalid[_\s-]?argument|invalid[_\s-]?request(?:[_\s-]?error)?|bad[_\s-]?request|invalid\s+json\s+payload|invalid\s+schema|unknown\s+name\s+"?(?:propertynames|\$schema|exclusiveminimum|exclusivemaximum)"?|function[_\s-]?declarations|parameters(?:_json)?_schema|tool[_\s-]?schema|schema\s+validation|thinking\.budget_tokens|thinkingconfig)\b/i.test(
      rawMessage,
    )
  ) {
    const snippetZh = redactSecrets(
      backendError ? localizeBackendError(backendSource, 'zh') : rawMessage,
      options.redactTokens,
    ).slice(0, 220);
    const snippetEn = redactSecrets(
      backendError ? localizeBackendError(backendSource, 'en') : rawMessage,
      options.redactTokens,
    ).slice(0, 220);
    const isSchemaRejection =
      /\b(propertynames|\$schema|exclusiveminimum|exclusivemaximum|function[_\s-]?declarations|parameters(?:_json)?_schema|invalid\s+schema|tool[_\s-]?schema|input_schema|tools\[\d+\])\b/i.test(
        rawMessage,
      );
    return {
      category: 'invalid_request',
      statusCode: statusCode ?? 400,
      titleZh: isSchemaRejection
        ? '工具参数 Schema 被服务商拒绝（HTTP 400）'
        : '请求参数被服务商拒绝（HTTP 400）',
      titleEn: isSchemaRejection
        ? 'Tool schema rejected by provider (HTTP 400)'
        : 'Request parameters rejected by provider (HTTP 400)',
      detailZh: isSchemaRejection
        ? `服务商拒绝了工具定义或参数 Schema：${snippetZh}`
        : `服务商返回参数无效（HTTP 400 / INVALID_ARGUMENT），请核对模型、接口协议或推理参数：${snippetZh}`,
      detailEn: isSchemaRejection
        ? `Provider rejected the tool declaration or parameter schema: ${snippetEn}`
        : `Provider rejected request parameters (HTTP 400 / INVALID_ARGUMENT). Verify model, protocol, or reasoning settings: ${snippetEn}`,
      action: 'open_settings',
      rawMessage,
    };
  }

  if (
    options.isLocalEndpoint &&
    (/\b(econnrefused|connection\s+refused|connect\s+error|failed\s+to\s+fetch|os\s+error\s+10061)\b/i.test(
      rawMessage,
    ) ||
      /积极拒绝/.test(rawMessage))
  ) {
    return {
      category: 'local_unreachable',
      statusCode,
      titleZh: '无法连接本地模型服务',
      titleEn: 'Cannot reach local model server',
      detailZh: '请确认 Ollama / LM Studio 已启动并监听对应端口（默认 11434 / 1234）。',
      detailEn: 'Make sure Ollama or LM Studio is running and listening on the configured local port.',
      action: 'retry',
      rawMessage,
    };
  }

  if (backendError?.code === 'AI_STREAM_TIMEOUT' || /\b(timed?\s*out|timeout|deadline|etimedout)\b/i.test(lower)) {
    return {
      category: 'timeout',
      statusCode,
      titleZh: '等待模型响应超时',
      titleEn: 'Model request timed out',
      detailZh: '上游服务响应过慢或网络波动，可点击重试，或检查系统代理与网络连通性。',
      detailEn: 'The provider took too long to respond. Retry or check your network/proxy settings.',
      action: 'retry',
      rawMessage,
    };
  }

  const isClientInitCode = backendError?.code === 'AI_CLIENT_INIT_FAILED';
  if (
    !isClientInitCode &&
    (/\b(econnrefused|connection\s+refused|connect\s+error|econnreset|enetunreach|ehostunreach|enotfound|eai_again|failed\s+to\s+fetch|fetch\s+failed|os\s+error\s+10061|10061|tls|ssl|certificate|x509|handshake|proxy|socks5?h?|dns)\b/i.test(
      rawMessage,
    ) ||
      /积极拒绝/.test(rawMessage))
  ) {
    const snippetZh = redactSecrets(
      backendError ? localizeBackendError(backendSource, 'zh') : localizeBackendError(rawMessage, 'zh'),
      options.redactTokens,
    ).slice(0, 220);
    const snippetEn = redactSecrets(
      backendError ? localizeBackendError(backendSource, 'en') : localizeBackendError(rawMessage, 'en'),
      options.redactTokens,
    ).slice(0, 220);
    if (/\b(tls|ssl|certificate|x509|handshake)\b/i.test(rawMessage)) {
      return {
        category: 'network_error',
        statusCode,
        titleZh: 'HTTPS / TLS 证书或握手失败',
        titleEn: 'HTTPS / TLS certificate or handshake failed',
        detailZh: `与服务商建立加密连接失败，请检查系统根证书、代理软件或 AI 设置中的代理模式：${snippetZh}`,
        detailEn: `Secure TLS handshake failed. Check system root CAs, proxy software, or Proxy Mode in AI Settings: ${snippetEn}`,
        action: 'open_settings',
        rawMessage,
      };
    }
    if (/\b(proxy|socks5?h?|10061|econnrefused|connection\s+refused)\b|积极拒绝/i.test(rawMessage)) {
      return {
        category: 'network_error',
        statusCode,
        titleZh: '代理端口或远程连接被拒绝',
        titleEn: 'Proxy or remote connection refused',
        detailZh: `连接目标地址或代理端口失败，可在 AI 设置中切换「代理模式」（如自动/直连/自定义）后重试：${snippetZh}`,
        detailEn: `Connection to the endpoint or proxy port was refused. Adjust Proxy Mode in AI Settings (Auto/Direct/Custom) and retry: ${snippetEn}`,
        action: 'open_settings',
        rawMessage,
      };
    }
    return {
      category: 'network_error',
      statusCode,
      titleZh: '无法连接远程 AI 服务',
      titleEn: 'Cannot reach remote AI endpoint',
      detailZh: `网络或代理链路异常，请核对 Base URL、网络连接与 AI 设置中的代理模式：${snippetZh}`,
      detailEn: `Network or proxy link failed. Check Base URL, connectivity, and Proxy Mode in AI Settings: ${snippetEn}`,
      action: 'retry',
      rawMessage,
    };
  }

  const localizedZh = redactSecrets(
    backendError ? localizeBackendError(backendSource, 'zh') : localizeBackendError(rawMessage, 'zh'),
    options.redactTokens,
  );
  const localizedEn = redactSecrets(
    backendError ? localizeBackendError(backendSource, 'en') : localizeBackendError(rawMessage, 'en'),
    options.redactTokens,
  );

  return {
    category: 'unknown',
    statusCode,
    titleZh: 'AI 请求执行失败',
    titleEn: 'AI request failed',
    detailZh: localizedZh.slice(0, 260),
    detailEn: localizedEn.slice(0, 260),
    action: 'retry',
    rawMessage,
  };
}

export function formatAssistantErrorMessage(
  err: unknown,
  lang: 'zh' | 'en',
  options?: { isLocalEndpoint?: boolean; redactTokens?: readonly (string | null | undefined)[] },
): string {
  const diag = classifyAssistantError(err, options);
  const en = lang === 'en';
  const title = en ? diag.titleEn : diag.titleZh;
  const detail = en ? diag.detailEn : diag.detailZh;
  if (diag.category === 'unknown') {
    return detail || title;
  }
  return detail ? `${title}：${detail}` : title;
}
