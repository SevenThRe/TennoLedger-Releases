/**
 * Pure domain model for parsing and localizing structured Rust backend errors.
 * Wire format: `ERR::<CODE>` or `ERR::<CODE>::<JSON>`.
 * Zero React/Tauri/DOM/storage dependencies (ARCH001 pure model).
 */

export const BACKEND_ERROR_PREFIX = 'ERR::';

export type BackendErrorLang = 'zh' | 'en';

export interface BackendErrorTemplate {
  readonly zh: string;
  readonly en: string;
}

export interface ParsedBackendError {
  readonly code: string;
  readonly params: Record<string, unknown>;
  readonly raw: string;
}

export type LocalizedBackendError = Error & {
  backendErrorCode?: string;
  backendErrorParams?: Record<string, unknown>;
  rawBackendError?: unknown;
  backendCode?: string;
  rawError?: unknown;
};

const FIELD_LABELS: Readonly<Record<string, BackendErrorTemplate>> = {
  rollingSummary: { zh: '会话摘要', en: 'rolling summary' },
  reasoning: { zh: '思考过程', en: 'reasoning trace' },
  errorJson: { zh: '错误数据', en: 'error metadata' },
  toolsJson: { zh: '工具记录', en: 'tool run log' },
  cardsJson: { zh: '结果卡片', en: 'result cards' },
  memoryJson: { zh: '工作记忆', en: 'working memory' },
  telemetryJson: { zh: '遥测数据', en: 'telemetry data' },
  sandboxCode: { zh: '沙箱代码', en: 'sandbox code' },
  inputSchemaJson: { zh: '输入 Schema', en: 'input schema' },
  lastVerifyReportJson: { zh: '校验报告', en: 'verification report' },
  verificationCasesJson: { zh: '测试用例', en: 'verification cases' },
  description: { zh: '描述信息', en: 'description' },
  conditionCode: { zh: '触发条件代码', en: 'watcher condition code' },
  triggerEventsJson: { zh: '触发事件配置', en: 'trigger events' },
  lastTriggerSummary: { zh: '触发摘要', en: 'trigger summary' },
  triggerSummary: { zh: '触发摘要', en: 'trigger summary' },
};

export const BACKEND_ERROR_CATALOG: Readonly<Record<string, BackendErrorTemplate>> = {
  ACCOUNT_IDENTITY_INVALID: { zh: "账户身份格式无效", en: "Invalid account identity format" },
  ACCOUNT_IDENTITY_MISMATCH: { zh: "账户身份不一致", en: "Account identity mismatch" },
  ACCOUNT_INVENTORY_JSON_INVALID: { zh: "账户库存 JSON 无效", en: "Invalid account inventory JSON" },
  ACCOUNT_INVENTORY_TOO_LARGE: { zh: "账户库存超过大小限制", en: "Account inventory exceeds size limit" },
  ACCOUNT_LEGACY_OVERWRITE_DENIED: { zh: "身份未明确的库存不能覆盖已识别账户", en: "Unidentified inventory cannot overwrite an identified account" },
  ACCOUNT_NAME_MISMATCH: { zh: "账户昵称不一致", en: "Account display name mismatch" },
  ACCOUNT_PROFILES_TASK_FAILED: { zh: "读取账户档案列表任务失败", en: "Failed to load account profiles" },
  ACCOUNT_PROFILE_NOT_FOUND: { zh: "账户档案不存在", en: "Account profile not found" },
  ACCOUNT_SCOPE_INVALID: { zh: "账户作用域无效", en: "Invalid account scope" },
  ACCOUNT_SCOPE_MISMATCH: { zh: "库存账户作用域不一致", en: "Inventory account scope mismatch" },
  ACCOUNT_SELECT_TASK_FAILED: { zh: "切换当前账户任务失败", en: "Failed to switch active account" },
  ACCOUNT_SWITCHED: { zh: "账户已切换，请在当前账户重新操作", en: "Active account changed; please retry under the current account" },
  ACCOUNT_WRAPPER_INVALID: { zh: "库存包装层无效", en: "Invalid inventory wrapper nesting" },
  AI_BODY_BASE64_INVALID: { zh: "二进制请求体 Base64 格式无效", en: "Invalid Base64 binary request body" },
  AI_BODY_CONFLICT: { zh: "请求体不能同时指定文本和 Base64 二进制负载", en: "Request body cannot specify both text and Base64 binary payload" },
  AI_BODY_TOO_LARGE: { zh: "请求体超过大小限制", en: "Request body exceeds maximum size limit" },
  AI_CLIENT_INIT_FAILED: { zh: "无法初始化异步 AI HTTP 客户端：{detail}", en: "Failed to initialize AI HTTP client: {detail}" },
  AI_DNS_NO_VALID_IP: { zh: "安全限制：无法解析远程主机 {host} 的有效 IP 地址", en: "Security restriction: could not resolve a valid IP address for {host}" },
  AI_DNS_PRIVATE_IP_BLOCKED: { zh: "安全限制：远程主机 {host} 解析到受限内网或本地地址（{ip}），已拒绝请求", en: "Security restriction: remote host {host} resolved to a restricted private or loopback IP ({ip})" },
  AI_DNS_PROXY_NO_VALID_IP: { zh: "安全限制：无法解析代理主机 {host} 的有效 IP 地址", en: "Security restriction: could not resolve a valid IP address for proxy host {host}" },
  AI_DNS_RESOLVE_FAILED: { zh: "无法解析远程主机 {host}：{detail}", en: "Failed to resolve remote host {host}: {detail}" },
  AI_DNS_TASK_ABORTED: { zh: "DNS 安全校验任务意外终止", en: "DNS security verification task aborted unexpectedly" },
  AI_HEADER_NAME_INVALID: { zh: "无效请求头名称：{name}", en: "Invalid request header name: {name}" },
  AI_HEADER_VALUE_INVALID: { zh: "请求头 {name} 包含无效字符", en: "Request header {name} contains invalid characters" },
  AI_HTTP_METHOD_UNSUPPORTED: { zh: "仅支持 GET 与 POST 请求方法", en: "Only GET and POST HTTP methods are supported" },
  AI_KEY_DPAPI_FAILED: { zh: "Windows 无法加密或解密此 API 密钥，请在当前用户下重新保存", en: "Windows failed to encrypt or decrypt this API key; please save it again under the current user" },
  AI_KEY_INVALID: { zh: "API 密钥无效（为空、过长或包含非法控制字符）", en: "Invalid API key (empty, too long, or contains control characters)" },
  AI_KEY_NOT_SAVED: { zh: "尚未为当前服务商保存 API 密钥，请在 AI 助手设置中输入并保存 API 密钥", en: "No API key saved for the active provider; enter and save one in AI Assistant settings" },
  AI_KEY_PLATFORM_UNSUPPORTED: { zh: "当前平台尚未配置安全 API 密钥存储", en: "Secure API key storage is not available on this platform" },
  AI_KEY_PROFILE_ID_INVALID: { zh: "无效的服务商配置 ID", en: "Invalid provider profile ID" },
  AI_KEY_SENTINEL_INVALID: { zh: "API 密钥占位符格式无效", en: "Invalid API key placeholder format" },
  AI_KEY_SENTINEL_LOCATION_INVALID: { zh: "API 密钥占位符仅允许出现在请求头或查询参数中", en: "API key placeholders are only allowed in headers or query parameters" },
  AI_KEY_SENTINEL_PROFILE_INVALID: { zh: "API 密钥占位符包含无效的服务商 ID", en: "API key placeholder contains an invalid provider ID" },
  AI_KEY_VAULT_CLEAR_FAILED: { zh: "无法清除已保存的 API 密钥，请检查文件权限", en: "Failed to clear saved API key; please check file permissions" },
  AI_KEY_VAULT_CORRUPTED: { zh: "已保存的 API 密钥已损坏，请重新保存", en: "Saved API key vault is corrupted; please save your key again" },
  AI_KEY_VAULT_DIR_FAILED: { zh: "无法创建安全密钥存储目录", en: "Failed to create secure API key directory" },
  AI_KEY_VAULT_INVALID: { zh: "已保存的 API 密钥无效，请重新保存", en: "Saved API key is invalid; please save your key again" },
  AI_KEY_VAULT_LIMIT_EXCEEDED: { zh: "已保存的服务商密钥数量超过上限", en: "Saved provider API key limit exceeded" },
  AI_KEY_VAULT_PATH_INVALID: { zh: "API 密钥存储位置无效", en: "Invalid API key storage path" },
  AI_KEY_VAULT_READ_FAILED: { zh: "无法读取已保存的 API 密钥", en: "Failed to read saved API key" },
  AI_KEY_VAULT_SERIALIZE_FAILED: { zh: "无法序列化 API 密钥保险库", en: "Failed to serialize API key vault" },
  AI_KEY_VAULT_UPDATE_FAILED: { zh: "无法更新加密 API 密钥", en: "Failed to update encrypted API key" },
  AI_KEY_VAULT_WRITE_FAILED: { zh: "无法写入加密 API 密钥", en: "Failed to write encrypted API key" },
  AI_OFFICIAL_HOST_MISMATCH: { zh: "安全限制：服务商密钥（{profile}）仅允许发送至官方域名（{allowed}），已拦截发往 {host} 的跨站请求", en: "Security restriction: provider key ({profile}) may only be sent to official domains ({allowed}); blocked request to {host}" },
  AI_REQUEST_ABORTED: { zh: "AI 请求已取消", en: "AI request cancelled" },
  AI_REQUEST_FAILED: { zh: "AI 服务请求失败：{detail}", en: "AI service request failed: {detail}" },
  AI_REQUEST_ID_INVALID: { zh: "无效的请求 ID", en: "Invalid request ID" },
  AI_RESPONSE_READ_FAILED: { zh: "读取 AI 服务响应失败：{detail}", en: "Failed to read AI service response: {detail}" },
  AI_RESPONSE_TOO_LARGE: { zh: "AI 服务响应体过大", en: "AI service response body exceeds size limit" },
  AI_STREAM_LOCK_FAILED: { zh: "流式请求注册表锁错误", en: "Streaming request registry lock error" },
  AI_STREAM_READ_FAILED: { zh: "读取 AI 流式响应失败：{detail}", en: "Failed to read AI streaming response: {detail}" },
  AI_STREAM_REQUEST_ID_INVALID: { zh: "无效的流式请求 ID", en: "Invalid streaming request ID" },
  AI_STREAM_TIMEOUT: { zh: "AI 服务流式响应超过最长持续时间限制", en: "AI streaming response exceeded maximum duration" },
  AI_STREAM_TOO_LARGE: { zh: "AI 服务流式响应体超过大小限制", en: "AI streaming response exceeded maximum size limit" },
  AI_TASK_ABORTED: { zh: "AI 后台任务意外终止", en: "AI background task aborted unexpectedly" },
  AI_URL_EMBEDDED_CREDENTIALS: { zh: "请求地址不允许包含内嵌凭据", en: "Request URL must not contain embedded credentials" },
  AI_URL_EMPTY_OR_TOO_LONG: { zh: "请求地址为空或过长", en: "Request URL is empty or too long" },
  AI_URL_HTTPS_REQUIRED: { zh: "安全限制：仅本地回环地址（127.0.0.1 / localhost / ::1）允许使用明文 HTTP，远程服务必须使用 HTTPS", en: "Security restriction: plain HTTP is only allowed for loopback addresses (127.0.0.1 / localhost / ::1); remote endpoints must use HTTPS" },
  AI_URL_INVALID: { zh: "请求地址格式无效", en: "Invalid request URL format" },
  AI_URL_MISSING_HOST: { zh: "请求地址缺少有效主机名", en: "Request URL is missing a valid hostname" },
  AI_URL_PRIVATE_IP_BLOCKED: { zh: "安全限制：远程请求禁止访问私有、链路本地或保留 IP 地址（{ip}）", en: "Security restriction: remote requests cannot target private, link-local, or reserved IP addresses ({ip})" },
  AI_URL_UNSUPPORTED_SCHEME: { zh: "安全限制：仅支持 HTTPS（或本地回环 HTTP）协议", en: "Security restriction: only HTTPS (or loopback HTTP) URLs are supported" },
  ALECA_CONNECT_FAILED: { zh: "Aleca 公开价格连接失败", en: "Failed to connect to AlecaFrame public prices" },
  ALECA_HTTP_ERROR: { zh: "Aleca 公开价格 HTTP {status}", en: "AlecaFrame public prices HTTP {status}" },
  ALECA_LOCK_FAILED: { zh: "公开价格队列锁错误", en: "Public price cache lock error" },
  ALECA_PC_ONLY: { zh: "Aleca 公开价格源仅确认 PC，不套用于其他平台", en: "AlecaFrame public price source is PC-only" },
  ALECA_PRICE_VALUE_INVALID: { zh: "Aleca 公开价格数值无效", en: "Invalid AlecaFrame public price or volume value" },
  ALECA_RESPONSE_COUNT_MISMATCH: { zh: "Aleca 公开价格响应数量不符，未推测顺序", en: "AlecaFrame public price response count mismatch" },
  ALECA_RESPONSE_READ_FAILED: { zh: "公开价格响应读取失败", en: "Failed to read public price response" },
  ALECA_RESPONSE_SCHEMA_CHANGED: { zh: "Aleca 公开价格响应格式变化", en: "Unexpected AlecaFrame public price response format" },
  ALECA_RESPONSE_TOO_LARGE: { zh: "公开价格响应超限", en: "Public price response exceeds size limit" },
  ALECA_RESPONSE_UTF8_INVALID: { zh: "公开价格响应编码无效", en: "Invalid UTF-8 encoding in public price response" },
  ALECA_SLUGS_INVALID: { zh: "公开价格请求仅支持 1 至 200 个有效市场标识", en: "Public price lookup requires 1 to 200 valid market slugs" },
  ALECA_SLUG_NOT_RETURNED: { zh: "公开价格未返回对应物品", en: "Public price response omitted the requested slug" },
  ALECA_TASK_FAILED: { zh: "公开价格任务失败", en: "Public price background task failed" },
  ALECA_TLS_INIT_FAILED: { zh: "公开价格 TLS 初始化失败", en: "Failed to initialize public price TLS client" },
  ANALYTICS_TASK_FAILED: { zh: "计算交易分析任务失败", en: "Failed to compute trading analytics" },
  APP_DATA_DIR_CREATE_FAILED: { zh: "无法创建应用数据目录", en: "Failed to create application data directory" },
  APP_DATA_DIR_IS_LINK: { zh: "应用数据目录不能是符号链接", en: "Application data directory must not be a symlink" },
  APP_DATA_DIR_OPEN_FAILED: { zh: "无法打开应用数据目录", en: "Failed to open application data directory" },
  APP_DATA_DIR_UNAVAILABLE: { zh: "无法定位应用数据目录", en: "Unable to locate application data directory" },
  APP_DIAGNOSTICS_TASK_FAILED: { zh: "读取应用诊断信息任务失败", en: "Failed to run application diagnostics task" },
  APP_LOCAL_DATA_DIR_UNAVAILABLE: { zh: "无法定位本地应用数据目录", en: "Unable to locate local application data directory" },
  APP_PREFERENCES_READ_TASK_FAILED: { zh: "读取应用偏好设置任务失败", en: "Failed to read application preferences" },
  APP_PREFERENCES_WRITE_TASK_FAILED: { zh: "保存应用偏好设置任务失败", en: "Failed to save application preferences" },
  ARB_ACTIVE_RUN_DELETE_DENIED: { zh: "当前局结束并离开任务后可删除", en: "Finish and exit the active mission before deleting this run" },
  ARB_ALERT_INVALID: { zh: "仲裁轮次提醒无效", en: "Invalid arbitration rotation alert" },
  ARB_CAPTURE_LOCK_FAILED: { zh: "采集锁错误", en: "Arbitration capture lock error" },
  ARB_CHECKPOINT_CORRUPTED: { zh: "仲裁检查点损坏", en: "Arbitration checkpoint is corrupted" },
  ARB_EELOG_NOT_FOUND: { zh: "未找到 Warframe EE.log", en: "Warframe EE.log not found" },
  ARB_EELOG_OPEN_FAILED: { zh: "无法打开 Warframe EE.log", en: "Unable to open Warframe EE.log" },
  ARB_EELOG_READ_FAILED: { zh: "读取日志失败", en: "Failed to read EE.log" },
  ARB_EELOG_SEEK_FAILED: { zh: "定位日志失败", en: "Failed to seek EE.log" },
  ARB_EELOG_STAT_FAILED: { zh: "无法读取日志状态", en: "Unable to read EE.log status" },
  ARB_FILTER_INVALID: { zh: "仲裁筛选条件无效", en: "Invalid arbitration filter" },
  ARB_GAME_EXITED: { zh: "游戏已退出", en: "Game exited" },
  ARB_IMPORT_CANCELLED_OR_MISMATCH: { zh: "导入已取消或账户不一致", en: "Import was cancelled or account changed" },
  ARB_IMPORT_IN_PROGRESS: { zh: "已有日志正在导入，请先取消", en: "A log import is already in progress; cancel it first" },
  ARB_IMPORT_LOG_TOO_LARGE: { zh: "日志超过导入上限 512 MiB", en: "Log file exceeds 512 MiB import limit" },
  ARB_IMPORT_NO_RUNS_FOUND: { zh: "日志中没有可识别的仲裁任务", en: "No recognizable arbitration missions found in log" },
  ARB_IMPORT_RUN_LIMIT: { zh: "单次导入超过 512 局", en: "Single import exceeds 512 runs limit" },
  ARB_LEAD_MINUTES_INVALID: { zh: "仲裁提前提醒时间无效", en: "Invalid arbitration lead time" },
  ARB_LEGACY_PREFS_INVALID: { zh: "旧版仲裁偏好无效", en: "Invalid legacy arbitration preferences" },
  ARB_NODE_NOTE_TOO_LONG: { zh: "节点备注超限", en: "Node note exceeds maximum length" },
  ARB_NODE_OR_TIER_INVALID: { zh: "仲裁节点或等级无效", en: "Invalid arbitration node or tier" },
  ARB_NO_RETAINED_LOG: { zh: "本局没有保留原始日志", en: "No raw log retained for this arbitration run" },
  ARB_PREFS_INVALID: { zh: "仲裁偏好无效或过多", en: "Invalid or excessive arbitration preferences" },
  ARB_RECORD_CORRUPTED: { zh: "仲裁记录损坏", en: "Arbitration record is corrupted" },
  ARB_RECORD_FORMAT_INVALID: { zh: "仲裁记录格式无效", en: "Invalid arbitration record format" },
  ARB_RECORD_LIMIT_EXCEEDED: { zh: "仲裁备注或数量超限", en: "Arbitration notes or counts exceed limits" },
  ARB_RECORD_NOT_FOUND: { zh: "仲裁记录不存在", en: "Arbitration record not found" },
  ARB_REPORT_IMAGE_INVALID: { zh: "报告图像无效", en: "Invalid report image" },
  ARB_REPORT_IMAGE_MISSING: { zh: "缺少报告图像", en: "Missing report image" },
  ARB_TASK_FAILED: { zh: "仲裁后台任务失败", en: "Arbitration background task failed" },
  ARB_UNKNOWN_EXPORT_FORMAT: { zh: "未知导出格式", en: "Unknown export format" },
  ARCHON_FRAME_ID_INVALID: { zh: "源力石战甲标识无效或重复", en: "Invalid or duplicate Archon shard Warframe ID" },
  ARCHON_FRAME_LIST_TOO_LONG: { zh: "源力石战甲列表过长", en: "Archon shard Warframe list is too long" },
  ARCHON_SLOTS_INVALID: { zh: "源力石槽位数据无效", en: "Invalid Archon shard slot data" },
  ASSET_HISTORY_LIMIT_EXCEEDED: { zh: "资产历史记录数超过限制", en: "Asset history record limit exceeded" },
  ASSET_HISTORY_TIME_INVALID: { zh: "资产历史时间无效", en: "Invalid asset history timestamp" },
  ASSISTANT_DB_DIR_FAILED: { zh: "无法创建会话数据目录：{detail}", en: "Failed to create assistant session directory: {detail}" },
  ASSISTANT_DB_INIT_FAILED: { zh: "无法初始化 AI 会话表结构：{detail}", en: "Failed to initialize AI session database schema: {detail}" },
  ASSISTANT_DB_LOCK_FAILED: { zh: "AI 会话数据库锁错误", en: "AI session database lock error" },
  ASSISTANT_DB_MIGRATION_FAILED: { zh: "迁移旧版 AI 会话作用域失败：{detail}", en: "Failed to migrate legacy AI session scope: {detail}" },
  ASSISTANT_DB_OPEN_FAILED: { zh: "无法打开 AI 会话数据库：{detail}", en: "Failed to open AI session database: {detail}" },
  ASSISTANT_DB_READ_FAILED: { zh: "读取 AI 会话数据失败：{detail}", en: "Failed to read AI session data: {detail}" },
  ASSISTANT_DB_TX_FAILED: { zh: "AI 会话数据库事务失败：{detail}", en: "AI session database transaction failed: {detail}" },
  ASSISTANT_DB_WRITE_FAILED: { zh: "保存 AI 会话数据失败：{detail}", en: "Failed to save AI session data: {detail}" },
  ASSISTANT_LOADOUT_CROSS_ACCOUNT_DENIED: { zh: "拒绝跨账号修改已保存配卡", en: "Cross-account modification of saved loadout denied" },
  ASSISTANT_LOADOUT_EQUIP_ID_INVALID: { zh: "无效的装备 ID", en: "Invalid equipment ID" },
  ASSISTANT_LOADOUT_ID_INVALID: { zh: "无效的配卡 ID", en: "Invalid loadout ID" },
  ASSISTANT_LOADOUT_TOO_LARGE: { zh: "配卡数据超过大小限制", en: "Loadout payload exceeds maximum size limit" },
  ASSISTANT_MEMORY_CROSS_ACCOUNT_DENIED: { zh: "拒绝跨账号修改 Ordis 记忆", en: "Cross-account modification of Ordis memory denied" },
  ASSISTANT_MEMORY_EMPTY: { zh: "记忆内容不能为空", en: "Memory content cannot be empty" },
  ASSISTANT_MEMORY_ID_INVALID: { zh: "无效的记忆 ID", en: "Invalid memory ID" },
  ASSISTANT_MEMORY_VECTOR_INVALID: { zh: "无效的记忆向量", en: "Invalid memory embedding vector" },
  ASSISTANT_EPISODE_CROSS_ACCOUNT_DENIED: { zh: "拒绝跨账号修改 Ordis 情景记忆", en: "Cross-account modification of Ordis episode denied" },
  ASSISTANT_EPISODE_EMPTY: { zh: "情景记忆标题和摘要不能为空", en: "Episode title and summary cannot be empty" },
  ASSISTANT_EPISODE_ID_INVALID: { zh: "无效的情景记忆 ID", en: "Invalid episode ID" },
  ASSISTANT_GOAL_CROSS_ACCOUNT_DENIED: { zh: "拒绝跨账号修改 Ordis 目标", en: "Cross-account modification of Ordis goal denied" },
  ASSISTANT_GOAL_EMPTY: { zh: "目标标题不能为空", en: "Goal title cannot be empty" },
  ASSISTANT_GOAL_ID_INVALID: { zh: "无效的目标 ID", en: "Invalid goal ID" },
  ASSISTANT_SESSION_CARD_TOO_LARGE: { zh: "卡片数据超过大小限制", en: "Card payload exceeds maximum size limit" },
  ASSISTANT_SESSION_CROSS_ACCOUNT_DENIED: { zh: "拒绝跨账号修改 AI 会话", en: "Cross-account modification of AI session denied" },
  ASSISTANT_SESSION_CROSS_SESSION_DENIED: { zh: "拒绝跨会话覆写 AI 消息", en: "Cross-session overwrite of AI message denied" },
  ASSISTANT_SESSION_FIELD_TOO_LARGE: { zh: "会话字段（{field}）超过最大长度限制", en: "Session field ({field}) exceeds maximum length limit" },
  ASSISTANT_SESSION_ID_INVALID: { zh: "无效的会话 ID", en: "Invalid session ID" },
  ASSISTANT_SESSION_MSG_ID_INVALID: { zh: "无效的消息 ID", en: "Invalid message ID" },
  ASSISTANT_SESSION_MSG_LIMIT: { zh: "单次保存的消息条数超过上限", en: "Too many messages in a single save request" },
  ASSISTANT_SESSION_MSG_ROLE_INVALID: { zh: "无效的消息角色", en: "Invalid message role" },
  ASSISTANT_SESSION_MSG_TOO_LARGE: { zh: "消息正文超过大小限制", en: "Message body exceeds maximum size limit" },
  ASSISTANT_SESSION_TASK_FAILED: { zh: "AI 会话任务失败", en: "AI session background task failed" },
  ASSISTANT_STYLE_QUOTE_INVALID: { zh: "风格语录内容无效或过短", en: "Style quote text is invalid or too short" },
  ORDIS_SUBTITLE_OCR_FAILED: { zh: "游戏字幕本地 OCR 识别失败", en: "Local game subtitle OCR failed" },
  ORDIS_SUBTITLE_OCR_UNAVAILABLE: { zh: "当前系统未提供可用 Windows 本地 OCR 引擎", en: "Windows local OCR engine is unavailable on this system" },
  AUTOSTART_READ_FAILED: { zh: "读取开机自启状态失败", en: "Failed to read launch-at-startup status" },
  AUTOSTART_UPDATE_FAILED: { zh: "更新开机自启设置失败", en: "Failed to update launch-at-startup setting" },
  BACKUP_ACCOUNTS_MISSING: { zh: "备份缺少账户档案", en: "Backup is missing account profiles" },
  BACKUP_ACCOUNT_COUNT_INVALID: { zh: "备份账户数量无效", en: "Invalid number of accounts in backup" },
  BACKUP_ACTIVE_ACCOUNT_MISSING: { zh: "备份缺少活动账户", en: "Backup is missing active account" },
  BACKUP_ACTIVE_ACCOUNT_NOT_FOUND: { zh: "备份活动账户不存在", en: "Active account specified in backup does not exist" },
  BACKUP_ARB_LIMIT_EXCEEDED: { zh: "仲裁备份超限", en: "Arbitration data in backup exceeds limits" },
  BACKUP_ARB_NOTE_INVALID: { zh: "仲裁节点备注无效", en: "Invalid arbitration node note in backup" },
  BACKUP_EXPORT_CREATE_FAILED: { zh: "无法创建导出文件", en: "Failed to create export file" },
  BACKUP_EXPORT_RENAME_FAILED: { zh: "无法保存到选定位置", en: "Failed to save file to the selected location" },
  BACKUP_EXPORT_SYNC_FAILED: { zh: "保存导出文件失败", en: "Failed to flush export file to disk" },
  BACKUP_EXPORT_WRITE_FAILED: { zh: "写入导出文件失败", en: "Failed to write export file" },
  BACKUP_FORMAT_INVALID: { zh: "备份格式无效", en: "Invalid backup file format" },
  BACKUP_INVENTORY_SCOPE_MISMATCH: { zh: "备份库存账户不一致", en: "Backup inventory account scope mismatch" },
  BACKUP_LEGACY_MULTI_ACCOUNT_INVALID: { zh: "旧备份不能携带多账户字段", en: "Legacy backup cannot contain multi-account fields" },
  BACKUP_SCOPE_INVALID_OR_DUP: { zh: "备份账户作用域无效或重复", en: "Invalid or duplicate account scope in backup" },
  BACKUP_TOO_LARGE: { zh: "备份文件超过 200 MiB", en: "Backup file exceeds 200 MiB limit" },
  BACKUP_VERSION_UNSUPPORTED: { zh: "备份版本不兼容", en: "Incompatible backup schema version" },
  BOUNTY_SUB_FILTER_INVALID: { zh: "赏金订阅筛选字段无效", en: "Invalid bounty subscription filter field" },
  BOUNTY_SUB_HUB_INVALID: { zh: "赏金订阅的平原/集团无效", en: "Invalid bounty hub or syndicate" },
  BOUNTY_SUB_ID_INVALID: { zh: "赏金订阅标识无效或重复", en: "Invalid or duplicate bounty subscription ID" },
  BOUNTY_SUB_LIMIT_EXCEEDED: { zh: "赏金订阅数量不能超过 100 条", en: "Bounty subscriptions cannot exceed 100 entries" },
  BOUNTY_SUB_RARITY_INVALID: { zh: "赏金订阅的稀有度无效", en: "Invalid bounty reward rarity" },
  BOUNTY_SUB_TIER_INVALID: { zh: "赏金订阅的等级无效", en: "Invalid bounty tier" },
  BOUNTY_SUB_TIME_INVALID: { zh: "赏金订阅创建时间无效", en: "Invalid bounty subscription timestamp" },
  CATALOG_CHECKSUM_INVALID: { zh: "精通源校验和无效", en: "Invalid mastery source checksum" },
  CATALOG_ITEM_COUNT_INVALID: { zh: "目录物品数量无效", en: "Invalid catalog item count" },
  CATALOG_ITEM_FIELD_INVALID: { zh: "目录物品字段无效", en: "Invalid catalog item field" },
  CATALOG_ITEM_NOT_FOUND: { zh: "物品不存在", en: "Catalog item not found" },
  CATALOG_MASTERY_RULES_INVALID: { zh: "精通装备规则无效", en: "Invalid mastery equipment rules" },
  CATALOG_MASTERY_RULE_CONFLICT: { zh: "精通规则经验与等级冲突", en: "Mastery rule XP and max rank conflict" },
  CATALOG_MASTERY_SOURCE_INVALID: { zh: "精通源数据无效", en: "Invalid mastery source data" },
  CATALOG_STARCHART_INVALID: { zh: "星图节点精通数据无效", en: "Invalid Star Chart mastery data" },
  COLLECTION_COUNTS_INVALID: { zh: "库存数量或等级无效", en: "Invalid inventory quantities or ranks" },
  COLLECTION_CREDITS_INVALID: { zh: "现金数值无效", en: "Invalid credits value" },
  COLLECTION_FILE_TOO_LARGE: { zh: "库存文件超过 10 MiB", en: "Inventory file exceeds 10 MiB limit" },
  COLLECTION_FOUNDRY_INVALID: { zh: "制造队列数据无效", en: "Invalid foundry queue data" },
  COLLECTION_HEADER_INVALID: { zh: "库存版本、来源或时间无效", en: "Invalid inventory version, source, or timestamp" },
  COLLECTION_IMPORT_TASK_FAILED: { zh: "导入库存数据任务失败", en: "Failed to import inventory collection" },
  COLLECTION_LOAD_TASK_FAILED: { zh: "读取库存快照任务失败", en: "Failed to load inventory collection" },
  COLLECTION_MASTERY_INVALID: { zh: "账户精通进度无效", en: "Invalid account mastery progression" },
  COLLECTION_MASTERY_RANK_EXCEEDED: { zh: "精通等级超出上限：{id}", en: "Mastery rank exceeds maximum for item: {id}" },
  COLLECTION_MOD_RANKS_INVALID: { zh: "模组分级库存无效", en: "Invalid ranked mod inventory data" },
  COLLECTION_PROFILE_INVALID: { zh: "玩家资料数值无效", en: "Invalid player profile stats" },
  COLLECTION_PROGENITOR_INVALID: { zh: "先驱元素加成数据无效", en: "Invalid progenitor elemental bonus data" },
  COLLECTION_SYNDICATE_INVALID: { zh: "集团声望数据无效", en: "Invalid syndicate standing data" },
  COLLECTION_UNRANKED_INVALID: { zh: "未升级装备实例数量无效", en: "Invalid unranked equipment instance counts" },
  COLLECTION_VENDOR_INVALID: { zh: "商店轮换数据无效", en: "Invalid vendor rotation data" },
  COLLECTOR_LOCK_FAILED: { zh: "采集状态锁错误", en: "Collector state lock error" },
  COLLECTOR_TOGGLE_TASK_FAILED: { zh: "采集开关任务失败", en: "Collector toggle task failed" },
  CONFIRM_TRADE_ALREADY_RECORDED: { zh: "该笔交易已登记，未重复写入", en: "This trade is already recorded" },
  CONFIRM_TRADE_SINGLE_ONLY: { zh: "单次确认仅支持一条交易记录", en: "Trade confirmation supports only one trade at a time" },
  CONFIRM_TRADE_TASK_FAILED: { zh: "确认交易登记任务失败", en: "Failed to confirm trade record" },
  CRAFTING_PLAN_TASK_FAILED: { zh: "生成制造规划任务失败", en: "Failed to compute crafting plan" },
  CRAFTING_READINESS_TASK_FAILED: { zh: "计算铸造就绪度任务失败", en: "Crafting readiness calculation task failed" },
  CRAFTING_TREE_TASK_FAILED: { zh: "展开制造配方树任务失败", en: "Failed to build crafting recipe tree" },
  DB_BUSY: { zh: "数据库繁忙，请稍后重试", en: "Database is busy; please try again shortly" },
  DB_LOCK_FAILED: { zh: "数据库锁错误", en: "Database lock error" },
  DIAGNOSTICS_EXE_READ_FAILED: { zh: "无法读取程序版本", en: "Failed to read executable version digest" },
  DIAGNOSTICS_EXPORT_FAILED: { zh: "诊断报告导出失败", en: "Failed to export diagnostics report" },
  DIAGNOSTICS_LOCK_BUSY: { zh: "日志繁忙", en: "Diagnostics logger lock is busy" },
  DIAGNOSTICS_NOT_INITIALIZED: { zh: "日志尚未初始化", en: "Diagnostics logger is not initialized" },
  DIAGNOSTICS_OPEN_DIR_FAILED: { zh: "无法打开日志目录", en: "Failed to open diagnostics log directory" },
  DIAGNOSTICS_OPEN_DIR_UNSUPPORTED: { zh: "当前平台不支持打开日志目录", en: "Opening the log directory is not supported on this platform" },
  DIAGNOSTICS_SERIALIZE_FAILED: { zh: "无法生成诊断报告", en: "Failed to serialize diagnostics report" },
  EXPORT_KIND_INVALID: { zh: "未知的导出类型", en: "Invalid export type" },
  EXPORT_NO_COLLECTION_DATA: { zh: "尚无库存数据可供导出", en: "No inventory data available to export" },
  EXPORT_TASK_FAILED: { zh: "导出数据任务失败", en: "Data export task failed" },
  FAVORITES_INVENTORY_REQUIRED: { zh: "尚未读取库存，无法保存收藏", en: "Inventory has not been loaded yet; cannot save favorites" },
  FAVORITE_UPDATE_TASK_FAILED: { zh: "更新收藏状态任务失败", en: "Failed to update favorite status" },
  FOUNDRY_BATCH_INVALID: { zh: "制造数量必须为 1–1000", en: "Crafting quantity must be between 1 and 1000" },
  FOUNDRY_CREDITS_OVERFLOW: { zh: "现金溢出", en: "Credits calculation overflow" },
  FOUNDRY_NO_RECIPE: { zh: "没有制造配方", en: "Item has no crafting recipe" },
  FOUNDRY_OVERFLOW: { zh: "配方数量溢出", en: "Recipe quantity overflow" },
  FOUNDRY_YIELD_INVALID: { zh: "配方产量无效", en: "Invalid recipe yield" },
  GAME_EVENT_COUNT_OVERFLOW: { zh: "事件数量溢出", en: "Game event quantity overflow" },
  GAME_EVENT_TIME_INVALID: { zh: "事件时间无效", en: "Invalid game event timestamp" },
  INC_UPDATE_ACK_LOCK_BUSY: { zh: "更新确认锁繁忙", en: "Update acknowledgement lock is busy" },
  INC_UPDATE_CHECK_FIRST: { zh: "请先检查更新", en: "Please check for updates first" },
  INC_UPDATE_CHUNK_DOWNLOAD_FAILED: { zh: "分片下载失败", en: "Update chunk download failed" },
  INC_UPDATE_FILE_ENTRY_INVALID: { zh: "更新文件条目无效", en: "Invalid file entry in update manifest" },
  INC_UPDATE_INSTALL_DIR_INVALID: { zh: "安装路径无效", en: "Invalid installation directory" },
  INC_UPDATE_IN_PROGRESS: { zh: "更新操作正在进行", en: "An update operation is already in progress" },
  INC_UPDATE_MANIFEST_INCOMPLETE: { zh: "更新清单不完整或过大", en: "Update manifest is incomplete or too large" },
  INC_UPDATE_MANIFEST_INVALID: { zh: "更新清单结构无效", en: "Invalid update manifest structure" },
  INC_UPDATE_NOT_VERIFIED: { zh: "更新文件尚未校验完成", en: "Update package has not finished verification" },
  INC_UPDATE_PATH_INVALID: { zh: "更新文件路径无效", en: "Invalid update file path" },
  INC_UPDATE_PATH_SYMLINK: { zh: "更新路径包含符号链接", en: "Update path contains a symlink" },
  INC_UPDATE_PUBKEY_MISSING: { zh: "更新公钥缺失", en: "Update verification public key is missing" },
  INC_UPDATE_ROLLED_BACK: { zh: "上次更新失败，已恢复旧版。可以继续使用并导出诊断信息。", en: "The previous update failed and was rolled back to the prior version. You may continue using the app and export diagnostics." },
  INC_UPDATE_SIZE_INVALID: { zh: "更新体积无效", en: "Invalid total update size" },
  INC_UPDATE_STARTUP_TIMEOUT: { zh: "更新启动超时，正在恢复旧版。", en: "Update startup timed out; rolling back to the previous version." },
  INC_UPDATE_STATE_WRITE_FAILED: { zh: "原子替换更新状态文件失败", en: "Failed to atomically write update state file" },
  INC_UPDATE_TOKEN_INVALID: { zh: "更新启动标记无效", en: "Invalid update launch token" },
  INC_UPDATE_UNSUPPORTED_PLATFORM: { zh: "当前平台不支持增量安装", en: "Incremental updates are not supported on this platform" },
  INC_UPDATE_VERSION_INVALID: { zh: "更新版本无效", en: "Invalid update version" },
  INVENTORY_CHANGES_ACK_TASK_FAILED: { zh: "标记库存增量已读任务失败", en: "Failed to acknowledge inventory changes" },
  INVENTORY_CHANGES_TASK_FAILED: { zh: "读取库存增量记录任务失败", en: "Failed to load inventory changes" },
  INV_ACCOUNT_FIELD_INVALID: { zh: "账户数值无效：{field}", en: "Invalid account field value: {field}" },
  INV_CACHE_DECRYPT_FAILED: { zh: "本地缓存解密失败", en: "Failed to decrypt local inventory cache" },
  INV_CACHE_JSON_INVALID: { zh: "库存缓存不是有效 JSON", en: "Local inventory cache is not valid JSON" },
  INV_CACHE_LENGTH_INVALID: { zh: "加密缓存长度无效", en: "Invalid encrypted cache length" },
  INV_CACHE_PLATFORM_UNSUPPORTED: { zh: "此平台不支持加密缓存", en: "Encrypted inventory cache is not supported on this platform" },
  INV_CACHE_READ_FAILED: { zh: "无法读取本地库存缓存", en: "Failed to read local inventory cache" },
  INV_CACHE_TOO_LARGE: { zh: "库存缓存超过 16 MiB", en: "Local inventory cache exceeds 16 MiB" },
  INV_CHANGE_BASELINE_INVALID: { zh: "库存增量等级基线无效", en: "Invalid ranked inventory delta baseline" },
  INV_CHANGE_DATE_ORDER_INVALID: { zh: "增量日期顺序无效", en: "Invalid inventory delta date ordering" },
  INV_CHANGE_INVALID: { zh: "库存增量记录无效", en: "Invalid inventory delta record" },
  INV_CHANGE_OVERFLOW: { zh: "增量数量溢出", en: "Inventory delta quantity overflow" },
  INV_CHANGE_RANK_INVALID: { zh: "增量等级无效", en: "Invalid inventory delta rank" },
  INV_CHANGE_RANK_MISMATCH: { zh: "库存增量等级份数不一致", en: "Inventory delta ranked quantities mismatch" },
  INV_CHANGE_REV_OVERFLOW: { zh: "增量版本溢出", en: "Inventory delta revision overflow" },
  INV_CHANGE_STALE_REVISION: { zh: "有新的物品记录，请刷新后再标记已读", en: "New inventory items arrived; refresh before marking as read" },
  INV_CHANGE_TIME_INVALID: { zh: "增量快照时间无效", en: "Invalid inventory delta timestamp" },
  INV_EQUIP_LIST_INVALID: { zh: "装备列表类型无效", en: "Invalid equipment list type" },
  INV_EQUIP_MISSING_TYPE: { zh: "装备缺少物品类型", en: "Equipment entry is missing ItemType" },
  INV_INTRINSICS_INVALID: { zh: "内源之力数据无效", en: "Invalid Intrinsics data" },
  INV_INTRINSICS_RANK_EXCEEDED: { zh: "内源之力等级超限", en: "Intrinsics rank exceeds limit" },
  INV_ITEM_MISSING_COUNT: { zh: "库存缺少数量", en: "Inventory entry is missing ItemCount" },
  INV_ITEM_MISSING_TYPE: { zh: "库存缺少物品类型", en: "Inventory entry is missing ItemType" },
  INV_ITEM_TYPE_INVALID: { zh: "库存物品类型无效", en: "Invalid inventory item type" },
  INV_LIST_INVALID: { zh: "库存列表类型无效", en: "Invalid inventory list type" },
  INV_MASTERY_MISSING_TYPE: { zh: "精通记录缺少类型", en: "Mastery entry is missing ItemType" },
  INV_MASTERY_XP_INVALID: { zh: "精通经验无效", en: "Invalid mastery XP value" },
  INV_MOD_COUNT_EXCEEDED: { zh: "模组数量超限", en: "Mod quantity exceeds limit" },
  INV_MOD_COUNT_MISSING: { zh: "模组缺少数量", en: "Mod entry is missing ItemCount" },
  INV_MOD_TYPE_MISSING: { zh: "模组缺少物品类型", en: "Mod entry is missing ItemType" },
  INV_QUANTITY_EXCEEDED: { zh: "库存数量超限", en: "Inventory quantity exceeds limit" },
  INV_STRUCTURE_INCOMPLETE: { zh: "缺少完整账户库存结构", en: "Incomplete account inventory structure" },
  INV_TIME_INVALID: { zh: "库存时间无效", en: "Invalid inventory timestamp" },
  LEDGER_DATE_INVALID: { zh: "无效日期：{value}", en: "Invalid date: {value}" },
  LEDGER_DELETE_TASK_FAILED: { zh: "删除交易账本记录任务失败", en: "Failed to delete ledger entry" },
  LEDGER_DUPLICATE_DATE: { zh: "统计日期重复", en: "Duplicate statistics date" },
  LEDGER_ENTRY_NOT_FOUND: { zh: "未找到对应的账本记录，请刷新后重试", en: "Ledger entry not found. Refresh and try again." },
  LEDGER_EXCHANGES_NOT_ARRAY: { zh: "exchanges 必须为数组", en: "Field 'exchanges' must be an array" },
  LEDGER_EXCHANGE_DIRECTION_MISMATCH: { zh: "交换记录买卖方向与收发内容不符", en: "Exchange buy/sell direction conflicts with sent/received items" },
  LEDGER_EXCHANGE_INVALID: { zh: "交换记录 ID、方向或收发条目无效", en: "Invalid exchange ID, kind, or item list" },
  LEDGER_EXCHANGE_ITEM_INVALID: { zh: "交换记录物品或数量无效", en: "Invalid item or quantity in exchange record" },
  LEDGER_EXCHANGE_REF_MISMATCH: { zh: "原始首项与交换内容不符", en: "Reference item does not match exchange entries" },
  LEDGER_FILE_TOO_LARGE: { zh: "文件超过 10 MiB", en: "Import file exceeds 10 MiB limit" },
  LEDGER_FORMAT_INCOMPATIBLE: { zh: "数据格式不兼容：{detail}。交易导入需要 MyFrame 格式。", en: "Incompatible data format: {detail}. Trade import requires MyFrame format." },
  LEDGER_IMPORT_TASK_FAILED: { zh: "导入交易账本任务失败", en: "Failed to import trading ledger" },
  LEDGER_LOAD_TASK_FAILED: { zh: "读取交易账本任务失败", en: "Failed to load trading ledger" },
  LEDGER_MISSING_ARRAYS: { zh: "需要 generalDataPoints 或 trades 数组", en: "Expected 'generalDataPoints' or 'trades' array" },
  LEDGER_MISSING_TIMESTAMP: { zh: "缺少时间戳字段 ts", en: "Missing timestamp field 'ts'" },
  LEDGER_NUMERIC_INVALID: { zh: "数值无效：{field}", en: "Invalid numeric value for field: {field}" },
  LEDGER_RECORD_LIMIT_EXCEEDED: { zh: "记录数超过限制", en: "Record count exceeds limit" },
  LEDGER_STATS_TASK_FAILED: { zh: "计算交易统计任务失败", en: "Failed to compute ledger statistics" },
  LEDGER_TRADE_INVALID: { zh: "交易 ID、方向、数量或金额无效", en: "Invalid trade ID, side, quantity, or amount" },
  LOOSE_MOD_INVENTORY_INVALID: { zh: "散装模组库存无效", en: "Invalid loose mod inventory data" },
  LOOSE_MOD_USAGE_INVALID: { zh: "模组装备去向数据无效", en: "Invalid mod equipment usage data" },
  MARKET_ACCOUNT_CHANGED: { zh: "市场账号或平台已变化，请重新预览任务", en: "Market account or platform changed; please regenerate the preview" },
  MARKET_ACCOUNT_NOT_VERIFIED: { zh: "请先在 Warframe Market 验证游戏账户", en: "Please verify your game account on Warframe Market first" },
  MARKET_ACCOUNT_SLUG_MISSING: { zh: "账户无市场标识", en: "Account is missing market slug" },
  MARKET_ACTION_UNSUPPORTED: { zh: "不支持的市场操作", en: "Unsupported market action" },
  MARKET_AUCTION_ATTRS_COUNT: { zh: "紫卡需要 2 至 4 条词条", en: "Riven must have 2 to 4 attributes" },
  MARKET_AUCTION_ATTRS_MISSING: { zh: "缺少词条", en: "Missing Riven attributes" },
  MARKET_AUCTION_ATTR_DUP: { zh: "词条重复", en: "Duplicate Riven attribute" },
  MARKET_AUCTION_ATTR_INVALID: { zh: "无效词条或数值", en: "Invalid Riven attribute or value" },
  MARKET_AUCTION_ATTR_SIGN_MISSING: { zh: "词条缺少正负属性", en: "Riven attribute is missing positive/negative flag" },
  MARKET_AUCTION_ATTR_SIGN_RULES: { zh: "紫卡必须有 2 或 3 条正词条，最多 1 条负词条", en: "Riven must have 2 or 3 positive attributes and at most 1 negative attribute" },
  MARKET_AUCTION_BUYOUT_LT_START: { zh: "一口价不得低于起拍价", en: "Buyout price cannot be lower than starting price" },
  MARKET_AUCTION_CLOSE_NO_FIELDS: { zh: "关闭挂单不接受字段", en: "Closing an auction accepts no body fields" },
  MARKET_AUCTION_DESC_TOO_LONG: { zh: "描述过长", en: "Auction description is too long" },
  MARKET_AUCTION_FIELD_UNSUPPORTED: { zh: "不支持挂单字段：{field}", en: "Unsupported auction field: {field}" },
  MARKET_AUCTION_NO_CHANGES: { zh: "没有修改字段", en: "No fields to update" },
  MARKET_AUCTION_OBJECT_REQUIRED: { zh: "需要挂单对象", en: "Auction payload must be an object" },
  MARKET_AUCTION_POLARITY_INVALID: { zh: "无效极性", en: "Invalid polarity" },
  MARKET_AUCTION_PRICE_INVALID: { zh: "无效价格或声望", en: "Invalid price or mastery rank" },
  MARKET_AUCTION_PRICE_MISSING: { zh: "缺少价格", en: "Missing auction price" },
  MARKET_AUCTION_RIVEN_FIELD_INVALID: { zh: "无效紫卡字段：{field}", en: "Invalid Riven field: {field}" },
  MARKET_AUCTION_RIVEN_FIELD_UNKNOWN: { zh: "未知紫卡字段", en: "Unknown Riven field" },
  MARKET_AUCTION_RIVEN_MISSING: { zh: "缺少紫卡信息", en: "Missing Riven item details" },
  MARKET_AUCTION_RIVEN_NAME_INVALID: { zh: "无效紫卡名称或类型", en: "Invalid Riven name or type" },
  MARKET_AUCTION_VISIBLE_BOOL: { zh: "可见性应为布尔值", en: "Visibility must be a boolean" },
  MARKET_AUCTION_WEAPON_MISSING: { zh: "缺少武器标识", en: "Missing weapon slug" },
  MARKET_BULK_GUARD_INVALID: { zh: "批量任务验证参数无效", en: "Invalid bulk operation verification parameters" },
  MARKET_BUSINESS_REJECTED: { zh: "市场业务拒绝：请检查账户权限和订单字段{detail}", en: "Market rejected the operation: check account permissions and order fields{detail}" },
  MARKET_CLOSE_QUANTITY_REQUIRED: { zh: "成交登记需要数量", en: "Closing an order requires a quantity" },
  MARKET_CRED_CLEAR_FAILED: { zh: "当前会话已断开，但保存的登录未能清除，请检查文件权限", en: "Session disconnected, but saved login could not be removed; check file permissions" },
  MARKET_CRED_CORRUPTED: { zh: "保存的市场登录已损坏或无效，请重新登录", en: "Saved market login is corrupted or invalid; please sign in again" },
  MARKET_CRED_DPAPI_FAILED: { zh: "Windows 无法保护或恢复此登录，请在当前用户下重新登录", en: "Windows failed to protect or restore this login; sign in again under the current user" },
  MARKET_CRED_INVALID: { zh: "市场登录记录无效", en: "Invalid market login record" },
  MARKET_CRED_PATH_UNAVAILABLE: { zh: "登录存储位置不可用", en: "Login credential storage path is unavailable" },
  MARKET_CRED_PLATFORM_UNSUPPORTED: { zh: "此平台尚未配置安全登录存储", en: "Secure login storage is not available on this platform" },
  MARKET_CRED_READ_FAILED: { zh: "无法读取保存的市场登录，请重新登录", en: "Failed to read saved market login; please sign in again" },
  MARKET_CRED_SAVE_FAILED: { zh: "无法保存加密市场登录记录", en: "Failed to save encrypted market login record" },
  MARKET_GATE_LOCK_FAILED: { zh: "网络队列锁错误", en: "Market request queue lock error" },
  MARKET_GROUP_ONLY_VISIBILITY: { zh: "订单分组仅支持更新可见性", en: "Order group updates only support visibility" },
  MARKET_GROUP_UNSUPPORTED: { zh: "不支持的订单分组", en: "Unsupported order group" },
  MARKET_HTTP_ALREADY_EXISTS: { zh: "市场 HTTP {status}：WM 已存在相同挂单，请刷新我的订单{detail}", en: "Market HTTP {status}: identical order already exists on Warframe Market; refresh your orders{detail}" },
  MARKET_HTTP_BANNED: { zh: "市场 HTTP {status}：WM 限制了此账号的交易权限{detail}", en: "Market HTTP {status}: Warframe Market restricted trading on this account{detail}" },
  MARKET_HTTP_CONFLICT: { zh: "市场 HTTP {status}：订单冲突，请刷新我的订单{detail}", en: "Market HTTP {status}: order conflict; please refresh your orders{detail}" },
  MARKET_HTTP_FAILED: { zh: "市场 HTTP {status}：请求失败；写操作请先刷新挂单，勿直接重复提交{detail}", en: "Market HTTP {status}: request failed; refresh orders before retrying any write action{detail}" },
  MARKET_HTTP_FORBIDDEN: { zh: "市场 HTTP {status}：WM 拒绝了此操作，需检查账号权限或服务的访问限制{detail}", en: "Market HTTP {status}: access forbidden; check account permissions or service restrictions{detail}" },
  MARKET_HTTP_INVALID_FIELDS: { zh: "市场 HTTP {status}：WM 拒绝了订单字段，请检查物品、数量、价格和等级{detail}", en: "Market HTTP {status}: Warframe Market rejected the order fields; check item, quantity, price, and rank{detail}" },
  MARKET_HTTP_NOT_VERIFIED: { zh: "市场 HTTP {status}：WM 账号尚未完成游戏账号验证{detail}", en: "Market HTTP {status}: Warframe Market account is not verified{detail}" },
  MARKET_HTTP_ORDER_LIMIT: { zh: "市场 HTTP {status}：已达到 WM 挂单数量上限{detail}", en: "Market HTTP {status}: Warframe Market order limit reached{detail}" },
  MARKET_HTTP_RATE_LIMITED: { zh: "市场 HTTP {status}：请求过快，请稍后再试{detail}", en: "Market HTTP {status}: rate limited; please try again shortly{detail}" },
  MARKET_HTTP_SESSION_EXPIRED: { zh: "市场 HTTP {status}：登录会话已过期，请重新登录 WM{detail}", en: "Market HTTP {status}: session expired; please sign in to Warframe Market again{detail}" },
  MARKET_HTTP_WAF_BLOCKED: { zh: "市场 HTTP {status}（网页拦截）：WM 的网页访问检查拦截了请求，请检查网络或代理状态", en: "Market HTTP {status} (WAF challenge): Warframe Market web protection blocked the request; check your network or proxy" },
  MARKET_INVENTORY_BUSY: { zh: "库存繁忙", en: "Inventory lock is busy" },
  MARKET_INVENTORY_CHANGED_PREVIEW: { zh: "库存已变化，请重新生成预览；未发送变更", en: "Inventory changed since preview; regenerate preview before retrying" },
  MARKET_INVENTORY_UNAVAILABLE: { zh: "库存不可用", en: "Inventory is unavailable" },
  MARKET_LOCAL_PRE_SEND_ABORT: { zh: "请求发送前已被本地安全条件拦截，未修改市场订单", en: "Request aborted locally before sending; market order unchanged" },
  MARKET_LOGIN_CONNECT_FAILED: { zh: "无法连接 Warframe Market，请检查网络或代理设置", en: "Unable to connect to Warframe Market; check your network or proxy" },
  MARKET_LOGIN_FAILED: { zh: "登录失败：{detail}", en: "Sign-in failed: {detail}" },
  MARKET_LOGIN_HTTP_ERROR: { zh: "登录 HTTP {status}：{detail}", en: "Sign-in HTTP {status}: {detail}" },
  MARKET_LOGIN_INPUT_INVALID: { zh: "请输入有效邮箱和密码", en: "Please enter a valid email and password" },
  MARKET_LOGIN_NO_SESSION: { zh: "登录未返回会话；请到 Warframe Market 官网检查账户状态后重试登录", en: "Sign-in did not return a session token; verify your account on warframe.market and try again" },
  MARKET_LOGIN_REQUIRED: { zh: "请先登录 Warframe Market", en: "Please sign in to Warframe Market first" },
  MARKET_LOGIN_RESPONSE_INVALID: { zh: "登录响应格式异常，请稍后重试", en: "Unexpected sign-in response format; please retry" },
  MARKET_LOGIN_SEND_FAILED: { zh: "登录请求发送失败，请检查网络连接", en: "Failed to send sign-in request; check your network connection" },
  MARKET_LOGIN_SESSION_CHANGED: { zh: "市场会话状态已变化，请重试登录", en: "Market session state changed; please sign in again" },
  MARKET_LOGIN_TIMEOUT: { zh: "登录请求超时，请稍后重试", en: "Sign-in request timed out; please retry" },
  MARKET_LOGIN_WITH_TRACE: { zh: "{detail} [诊断编号 {traceId}]", en: "{detail} [trace {traceId}]" },
  MARKET_ORDERS_CHANGED_PREVIEW: { zh: "订单已变化，请重新生成预览；未发送变更", en: "Orders changed since preview; regenerate preview before retrying" },
  MARKET_ORDERS_FORMAT_INVALID: { zh: "订单数据格式无效", en: "Invalid orders data format" },
  MARKET_ORDER_FIELD_INVALID: { zh: "无效订单字段：{field}", en: "Invalid order field: {field}" },
  MARKET_ORDER_FIELD_UNKNOWN: { zh: "未知订单字段", en: "Unknown order field" },
  MARKET_ORDER_ITEM_ID_MISSING: { zh: "缺少物品 ID", en: "Missing item ID" },
  MARKET_ORDER_OBJECT_REQUIRED: { zh: "需要订单对象", en: "Order payload must be an object" },
  MARKET_ORDER_REQUIRED_FIELDS: { zh: "缺少价格、数量或买卖方向", en: "Missing platinum price, quantity, or order type" },
  MARKET_PARTNER_INVALID: { zh: "交易对象的市场标识待核实", en: "Invalid trade partner market slug" },
  MARKET_PLATFORM_MISMATCH: { zh: "平台与当前登录会话不匹配", en: "Requested platform does not match the active session" },
  MARKET_PLATFORM_UNSUPPORTED: { zh: "不支持的平台", en: "Unsupported market platform" },
  MARKET_PRECHECK_DATA_INVALID: { zh: "上架前订单数据无效；未发送变更", en: "Invalid pre-publish order data; no changes were sent" },
  MARKET_PRECHECK_FAILED: { zh: "上架前订单核对失败；未发送变更", en: "Pre-publish order verification failed; no changes were sent" },
  MARKET_PRECHECK_REJECTED: { zh: "上架前订单核对被拒绝；未发送变更", en: "Pre-publish order verification was rejected; no changes were sent" },
  MARKET_PROFILE_CONNECT_FAILED: { zh: "账户校验连接失败 [诊断编号 {traceId}]", en: "Account verification connection failed [trace {traceId}]" },
  MARKET_PROFILE_NAME_MISSING: { zh: "账户缺少市场名称", en: "Market profile is missing display name" },
  MARKET_PROFILE_SCHEMA_CHANGED: { zh: "账户响应格式变化", en: "Unexpected market profile response format" },
  MARKET_READ_CONNECT_FAILED: { zh: "无法读取 WM 数据，请检查网络或代理 [诊断编号 {traceId}]", en: "Unable to fetch Warframe Market data; check your network or proxy [trace {traceId}]" },
  MARKET_RESPONSE_INVALID_JSON: { zh: "市场响应格式异常，请先刷新挂单", en: "Malformed market response; please refresh your orders" },
  MARKET_RESPONSE_READ_FAILED: { zh: "市场响应读取失败", en: "Failed to read market response" },
  MARKET_RESPONSE_TOO_LARGE: { zh: "市场响应体过大", en: "Market response body exceeds size limit" },
  MARKET_REVIEW_INVALID: { zh: "评价内容无效", en: "Invalid review payload" },
  MARKET_RIVEN_ATTR_INVALID: { zh: "无效紫卡词条标识", en: "Invalid Riven attribute slug" },
  MARKET_SAVED_SESSION_EXPIRED: { zh: "保存的 WM 登录已过期，请重新登录", en: "Saved Warframe Market session expired; please sign in again" },
  MARKET_SCHEMA_CHANGED: { zh: "市场接口格式变化", en: "Unexpected Warframe Market API response format" },
  MARKET_SEARCH_FILTER_UNKNOWN: { zh: "未知筛选条件：{field}", en: "Unknown search filter: {field}" },
  MARKET_SEARCH_INVALID: { zh: "搜索条件无效", en: "Invalid market search criteria" },
  MARKET_SESSION_ACCOUNT_CHANGED: { zh: "WM 账号已变化，请重新登录", en: "Warframe Market account changed; please sign in again" },
  MARKET_SESSION_CHANGED_PREVIEW: { zh: "市场会话已变化，请重新生成预览", en: "Market session changed; please regenerate the preview" },
  MARKET_SESSION_EXPIRED: { zh: "WM 登录已过期，请重新登录", en: "Warframe Market session expired; please sign in again" },
  MARKET_SESSION_EXPIRED_TRACE: { zh: "WM 登录已过期，请重新登录 [诊断编号 {traceId}]", en: "Warframe Market session expired; please sign in again [trace {traceId}]" },
  MARKET_SESSION_RESTORE_FAILED: { zh: "暂时无法恢复 WM 登录：{detail}", en: "Unable to restore Warframe Market session right now: {detail}" },
  MARKET_SLUG_INVALID: { zh: "无效的市场标识", en: "Invalid market item slug" },
  MARKET_TASK_FAILED: { zh: "市场后台任务失败", en: "Market background task failed" },
  MARKET_TOKEN_INVALID: { zh: "无效会话令牌", en: "Invalid market session token" },
  MARKET_UPDATE_CRED_MISSING: { zh: "WM 登录记录未保存，暂不安装更新，请重新登录后重试", en: "Saved Warframe Market login is missing; sign in again before installing the update" },
  MARKET_VERIFICATION_UNKNOWN: { zh: "市场账户响应缺少 verification 状态，无法确认发布权限；请重新登录或等待接口适配", en: "Market account response omitted verification status; re-login to confirm publish permission" },
  MARKET_WRITE_CONNECT_FAILED: { zh: "市场连接失败或超时；写操作未自动重试，请先刷新挂单 [诊断编号 {traceId}]", en: "Market connection failed or timed out; write was not auto-retried, please refresh your orders [trace {traceId}]" },
  MARKET_WRITE_DUPLICATE: { zh: "相同写操作刚提交过；请刷新挂单确认结果后再操作", en: "Identical write action was just submitted; refresh your orders to verify before retrying" },
  MCP_CLIENT_PROTOCOL_INVALID: { zh: "外部 MCP 服务返回了无效的 JSON-RPC 协议响应", en: "External MCP server returned an invalid JSON-RPC protocol response" },
  MCP_CLIENT_REQUEST_FAILED: { zh: "请求外部 MCP 服务失败", en: "External MCP server request failed" },
  MCP_CLIENT_URL_INVALID: { zh: "外部 MCP 服务地址无效或不安全（远程必须使用 HTTPS，且禁止访问内网地址）", en: "Invalid or unsafe external MCP server URL (HTTPS required for remote hosts; private network addresses blocked)" },
  MCP_SERVER_BIND_FAILED: { zh: "无法启动本地 MCP 服务（端口被占用或绑定失败）", en: "Failed to start local MCP server (port in use or bind error)" },
  MCP_SERVER_NOT_RUNNING: { zh: "本地 MCP 服务未运行", en: "Local MCP server is not running" },
  MIRROR_CLIENT_INIT_FAILED: { zh: "网络检查客户端初始化失败：{detail}", en: "Failed to initialize mirror check HTTP client: {detail}" },
  NOTIFY_ACCOUNT_SWITCHED: { zh: "账户已切换，已取消旧账户提醒", en: "Active account changed; cancelled notification for previous account" },
  NOTIFY_CRED_PLATFORM_UNSUPPORTED: { zh: "此平台尚未配置安全密钥存储", en: "Secure credential storage is not configured on this platform" },
  NOTIFY_DIAG_FIELDS_INVALID: { zh: "提醒诊断字段无效", en: "Invalid notification diagnostic fields" },
  NOTIFY_DPAPI_UNAVAILABLE: { zh: "系统密钥保护不可用，未保存 Webhook", en: "System credential protection unavailable; Webhook was not saved" },
  NOTIFY_PLATFORM_UNSUPPORTED: { zh: "此平台未配置系统通知", en: "System notifications are not configured on this platform" },
  NOTIFY_SECRET_INVALID: { zh: "密钥记录无效", en: "Invalid credential record" },
  NOTIFY_SECRET_UNREADABLE: { zh: "密钥无法读取", en: "Failed to decode protected credential" },
  NOTIFY_TEMPLATE_EMPTY: { zh: "世界消息模板不能为空", en: "World notification template cannot be empty" },
  NOTIFY_TEMPLATE_INVALID: { zh: "消息模板无效或超过 1500 字符", en: "Notification message template is invalid or exceeds 1500 characters" },
  NOTIFY_WEBHOOK_URL_INVALID: { zh: "请输入有效的 Discord Webhook HTTPS 地址", en: "Please enter a valid Discord Webhook HTTPS URL" },
  ORDIS_CUSTOM_TOOL_LIMIT_REACHED: { zh: "当前账号的自定义工具数量已达上限（最多 100 个）", en: "Custom tool limit reached for this account (maximum 100)" },
  ORDIS_ENV_TASK_FAILED: { zh: "读取桌面环境状态失败", en: "Desktop environment snapshot task failed" },
  ORDIS_FLOAT_CURSOR_UNSUPPORTED: { zh: "当前平台不支持全局鼠标坐标读取", en: "Global cursor polling is not supported on this platform" },
  ORDIS_FLOAT_NOT_INITIALIZED: { zh: "悬浮 Ordis 窗口尚未初始化", en: "Floating Ordis window is not initialized" },
  ORDIS_INTERRUPTIBILITY_TASK_FAILED: { zh: "读取桌面窗口与勿扰状态失败", en: "Failed to read desktop interruptibility state" },
  ORDIS_MODEL_CORRUPTED: { zh: "模型文件校验或解析失败：{detail}", en: "Model file validation failed: {detail}" },
  ORDIS_MODEL_DOWNLOAD_FAILED: { zh: "下载多语言语义模型失败：{detail}", en: "Failed to download multilingual embedding model: {detail}" },
  ORDIS_MODEL_DOWNLOAD_IN_PROGRESS: { zh: "多语言语义模型正在下载中，请稍候", en: "Multilingual embedding model download is already in progress" },
  ORDIS_MODEL_IO_FAILED: { zh: "读写本地模型目录失败：{detail}", en: "Failed to access local model storage: {detail}" },
  ORDIS_MODEL_MIRROR_INVALID: { zh: "不支持的模型镜像源", en: "Unsupported model download mirror" },
  ORDIS_MODEL_TASK_FAILED: { zh: "多语言语义模型后台任务失败", en: "Multilingual embedding model background task failed" },
  ORDIS_MODEL_TOO_LARGE: { zh: "模型文件体积超出安全上限（600 MB）", en: "Model package exceeds maximum allowed size (600 MB)" },
  ORDIS_MODEL_URL_INVALID: { zh: "模型下载地址无效（远程地址必须使用公网 HTTPS）", en: "Invalid model download URL (remote endpoints must use public HTTPS)" },
  ORDIS_PTT_MODIFIER_REQUIRED: { zh: "按键说话快捷键（{shortcut}）必须包含修饰键（Ctrl/Alt/Shift），或使用 CapsLock / F1-F12 / `", en: "Push-to-Talk shortcut ({shortcut}) requires a modifier (Ctrl/Alt/Shift), or CapsLock / F1-F12 / `" },
  ORDIS_PTT_SHORTCUT_INVALID: { zh: "无效的按键说话快捷键：{shortcut}", en: "Invalid Push-to-Talk shortcut: {shortcut}" },
  ORDIS_SAPI_INVALID_WAV: { zh: "Windows 语音合成返回了无效的音频数据", en: "Windows speech synthesis returned invalid WAV audio" },
  ORDIS_SAPI_SYNTH_FAILED: { zh: "Windows 语音合成失败：{detail}", en: "Windows speech synthesis failed: {detail}" },
  ORDIS_SAPI_TASK_FAILED: { zh: "语音合成后台任务失败", en: "Speech synthesis background task failed" },
  ORDIS_SAPI_TEXT_EMPTY: { zh: "语音合成文本不能为空", en: "Speech synthesis text cannot be empty" },
  ORDIS_SAPI_UNSUPPORTED_PLATFORM: { zh: "当前平台不支持 Windows SAPI 语音合成", en: "Windows SAPI speech synthesis is not supported on this platform" },
  ORDIS_STANDING_WATCHER_LIMIT_REACHED: { zh: "当前账号的常驻事件触发器数量已达上限（最多 50 个）", en: "Standing watcher limit reached for this account (maximum 50)" },
  ORDIS_TOOL_CODE_EMPTY: { zh: "自定义工具沙箱代码不能为空", en: "Custom tool sandbox code cannot be empty" },
  ORDIS_TOOL_DB_DIR_FAILED: { zh: "无法创建 Ordis 自定义工具数据目录：{detail}", en: "Failed to create Ordis tool store directory: {detail}" },
  ORDIS_TOOL_DB_INIT_FAILED: { zh: "无法初始化 Ordis 自定义工具数据库表结构：{detail}", en: "Failed to initialize Ordis tool store database schema: {detail}" },
  ORDIS_TOOL_DB_LOCK_FAILED: { zh: "Ordis 自定义工具数据库锁错误", en: "Ordis tool store database lock error" },
  ORDIS_TOOL_DB_OPEN_FAILED: { zh: "无法打开 Ordis 自定义工具数据库：{detail}", en: "Failed to open Ordis tool store database: {detail}" },
  ORDIS_TOOL_DB_READ_FAILED: { zh: "读取 Ordis 自定义工具数据失败：{detail}", en: "Failed to read Ordis tool store data: {detail}" },
  ORDIS_TOOL_DB_TX_FAILED: { zh: "Ordis 自定义工具数据库事务失败：{detail}", en: "Ordis tool store database transaction failed: {detail}" },
  ORDIS_TOOL_DB_WRITE_FAILED: { zh: "保存 Ordis 自定义工具数据失败：{detail}", en: "Failed to save Ordis tool store data: {detail}" },
  ORDIS_TOOL_ID_INVALID: { zh: "无效的自定义工具 ID", en: "Invalid custom tool ID" },
  ORDIS_TOOL_IDENTIFIER_INVALID: { zh: "无效的自定义工具标识", en: "Invalid custom tool identifier" },
  ORDIS_TOOL_NAME_INVALID: { zh: "无效的自定义工具名称", en: "Invalid custom tool name" },
  ORDIS_TOOL_PAYLOAD_TOO_LARGE: { zh: "自定义工具字段（{field}）超过最大长度限制（{maxBytes} 字节）", en: "Custom tool field ({field}) exceeds maximum size ({maxBytes} bytes)" },
  ORDIS_TOOL_SCOPE_INVALID: { zh: "无效的自定义工具账户作用域", en: "Invalid account scope for Ordis tool store" },
  ORDIS_TOOL_SCOPE_MISMATCH: { zh: "拒绝跨账号访问或修改 Ordis 自定义工具", en: "Cross-account access to Ordis custom tools denied" },
  ORDIS_TOOL_SDK_VERSION_INVALID: { zh: "无效的工具 SDK 版本号", en: "Invalid tool SDK version" },
  ORDIS_TOOL_TASK_FAILED: { zh: "Ordis 自定义工具后台任务失败", en: "Ordis tool store background task failed" },
  ORDIS_TOOL_VERIFY_STATUS_INVALID: { zh: "无效的工具校验状态", en: "Invalid tool verification status" },
  ORDIS_VOICE_PACK_BUSY: { zh: "本地离线语音包正在下载中，请稍候", en: "Local offline voice pack download is currently in progress" },
  ORDIS_VOICE_PACK_DOWNLOAD_FAILED: { zh: "下载本地离线语音包失败", en: "Failed to download local offline voice pack" },
  ORDIS_VOICE_PACK_REMOVE_FAILED: { zh: "删除本地离线语音包失败：{detail}", en: "Failed to remove local offline voice pack: {detail}" },
  ORDIS_SHERPA_TTS_NOT_INSTALLED: { zh: "尚未下载 Sherpa-ONNX 离线神经语音包（TTS），请先在语音设置中一键下载", en: "Sherpa-ONNX offline neural TTS pack is not installed yet; download it in Voice Settings first" },
  ORDIS_SHERPA_TTS_FAILED: { zh: "Sherpa-ONNX 本地离线语音合成失败：{detail}", en: "Sherpa-ONNX offline speech synthesis failed: {detail}" },
  ORDIS_SHERPA_STT_NOT_INSTALLED: { zh: "尚未下载 Sherpa-ONNX 离线语音识别包（SenseVoice），请先在语音设置中一键下载", en: "Sherpa-ONNX offline STT pack (SenseVoice) is not installed yet; download it in Voice Settings first" },
  ORDIS_SHERPA_STT_FAILED: { zh: "Sherpa-ONNX 本地离线语音识别失败：{detail}", en: "Sherpa-ONNX offline speech recognition failed: {detail}" },
  ORDIS_SHERPA_AUDIO_INVALID: { zh: "待识别的音频格式无效或超过大小上限", en: "Input audio for offline recognition is invalid or exceeds size limit" },
  ORDIS_VOICE_PORT_INVALID: { zh: "本地语音服务端口无效（须大于等于 1024）", en: "Invalid local voice server port (must be 1024 or higher)" },
  ORDIS_VOICE_SIDECAR_MISSING: { zh: "未找到 Ordis 语音服务程序，请检查安装完整性", en: "Ordis voice sidecar executable not found; check your installation" },
  ORDIS_VOICE_SIDECAR_START_FAILED: { zh: "无法启动 Ordis 语音服务：{detail}", en: "Failed to start Ordis voice sidecar: {detail}" },
  ORDIS_WATCHER_CODE_EMPTY: { zh: "常驻触发器条件代码不能为空", en: "Standing watcher condition code cannot be empty" },
  ORDIS_WATCHER_IDENTIFIER_INVALID: { zh: "无效的常驻触发器标识", en: "Invalid standing watcher identifier" },
  ORDIS_WATCHER_NAME_INVALID: { zh: "无效的常驻触发器名称", en: "Invalid standing watcher name" },
  OVERLAY_ACCOUNT_MISSING: { zh: "覆盖层缺少账户", en: "Overlay payload is missing account scope" },
  OVERLAY_AUTO_HIDE_INVALID: { zh: "自动隐藏应为 1 至 60 秒", en: "Auto-hide duration must be between 1 and 60 seconds" },
  OVERLAY_DATA_TOO_LARGE: { zh: "覆盖层数据过大", en: "Overlay payload exceeds size limit" },
  OVERLAY_LOCK_FAILED: { zh: "覆盖层锁错误", en: "Overlay state lock error" },
  OVERLAY_NOT_OVERLAY_WINDOW: { zh: "此窗口不是覆盖层", en: "This window is not an overlay" },
  OVERLAY_POS_INVALID: { zh: "覆盖层位置无效或超出范围", en: "Overlay position is invalid or out of range" },
  OVERLAY_RELIC_SESSION_MISSING: { zh: "遗物推荐缺少会话或纪元", en: "Relic recommendation is missing session or era" },
  OVERLAY_SCALE_INVALID: { zh: "覆盖层缩放应为 70 至 150", en: "Overlay scale must be between 70 and 150" },
  OVERLAY_TASK_FAILED: { zh: "执行游戏覆盖层任务失败", en: "Game overlay task failed" },
  OVERLAY_TRADE_ID_INVALID: { zh: "成交窗口标识无效", en: "Invalid trade popup identifier" },
  OVERLAY_UNKNOWN: { zh: "未知覆盖层", en: "Unknown overlay" },
  PORTABLE_DATA_DIR_INVALID: { zh: "便携版数据目录（data）不能是文件或链接", en: "Portable data directory must not be a file or symlink" },
  PORTABLE_DATA_DIR_UNWRITABLE: { zh: "便携版数据目录不可写，请将程序解压到具有写入权限的文件夹", en: "Portable data directory is not writable; extract the app to a writable folder" },
  PORTABLE_EXE_DIR_MISSING: { zh: "无法定位程序所在目录", en: "Unable to locate executable directory" },
  PORTABLE_EXE_PATH_FAILED: { zh: "无法获取程序路径：{detail}", en: "Failed to locate executable path: {detail}" },
  PORTABLE_MARKER_CHECK_FAILED: { zh: "无法检查便携标记文件 {name}：{detail}", en: "Failed to inspect portable marker file {name}: {detail}" },
  PORTABLE_MARKER_SYMLINK: { zh: "便携标记文件不能是符号链接：{name}", en: "Portable marker file must not be a symlink: {name}" },
  PORTABLE_SYMLINK_BLOCKED: { zh: "便携版路径包含符号链接或挂载点，已拒绝启动", en: "Portable path contains a symlink or reparse point; startup blocked" },
  PREFERENCE_LOAD_FAILED: { zh: "读取应用偏好设置失败", en: "Failed to load application preferences" },
  PREFERENCE_SAVE_FAILED: { zh: "保存应用偏好设置失败", en: "Failed to save application preferences" },
  PRESENCE_ACK_TIMEOUT: { zh: "状态回执超时，请重连核对；未自动重试", en: "Timed out waiting for status acknowledgement. Reconnect to verify; not auto-retried." },
  PRESENCE_ACTION_UNKNOWN: { zh: "未知状态操作", en: "Unknown presence action" },
  PRESENCE_AUTH_FAILED: { zh: "市场状态认证失败，请重新登录", en: "Market status authentication failed. Sign in again." },
  PRESENCE_AUTH_SEND_FAILED: { zh: "状态认证请求发送失败", en: "Failed to send presence authentication" },
  PRESENCE_AUTO_MODE_INVALID: { zh: "Auto 模式值无效", en: "Invalid Auto presence mode" },
  PRESENCE_AUTO_SEND_UNKNOWN: { zh: "Auto 状态发送结果未知，请重连核对", en: "Auto status update delivery uncertain. Reconnect to verify." },
  PRESENCE_CONNECT_INIT_FAILED: { zh: "状态连接初始化失败", en: "Failed to initialize presence connection" },
  PRESENCE_CONNECT_TIMEOUT: { zh: "状态连接超时，请检查网络或代理是否运行", en: "Presence connection timed out; check your network or proxy" },
  PRESENCE_DISCONNECTED: { zh: "状态连接已断开，正在等待重连", en: "Market status connection closed; waiting to reconnect." },
  PRESENCE_DNS_FAILED: { zh: "状态连接域名解析失败", en: "Failed to resolve presence server hostname" },
  PRESENCE_HANDSHAKE_CF_CHALLENGE: { zh: "市场状态服务返回 Cloudflare 验证（HTTP 403）；请检查系统代理，稍后重连", en: "Presence server returned a Cloudflare challenge (HTTP 403); check your proxy and reconnect later" },
  PRESENCE_HANDSHAKE_FAILED: { zh: "市场状态 WebSocket 协议握手失败", en: "Presence WebSocket protocol handshake failed" },
  PRESENCE_HANDSHAKE_HTTP_REJECTED: { zh: "市场状态握手被拒绝（HTTP {status}）", en: "Presence WebSocket handshake rejected (HTTP {status})" },
  PRESENCE_HANDSHAKE_IO_FAILED: { zh: "市场状态连接中断，请检查网络或系统代理", en: "Presence connection interrupted; check your network or proxy" },
  PRESENCE_HANDSHAKE_TIMEOUT: { zh: "市场状态握手超时，请检查网络或系统代理", en: "Presence WebSocket handshake timed out; check your network or proxy" },
  PRESENCE_HANDSHAKE_TLS_FAILED: { zh: "市场状态 TLS 证书验证或加密协商失败", en: "Presence TLS certificate validation or negotiation failed" },
  PRESENCE_LOCK_FAILED: { zh: "状态锁错误", en: "Presence state lock error" },
  PRESENCE_PROXY_ADDR_INVALID: { zh: "代理地址无效", en: "Invalid proxy address" },
  PRESENCE_PROXY_AUTH_INVALID: { zh: "代理认证配置无效", en: "Invalid proxy authentication configuration" },
  PRESENCE_PROXY_AUTH_REQUIRED: { zh: "系统代理要求认证，请检查代理账号配置", en: "System proxy requires authentication; check proxy credentials" },
  PRESENCE_PROXY_HEADER_TOO_LARGE: { zh: "代理响应头超限", en: "Proxy response headers exceeded limit" },
  PRESENCE_PROXY_HTTP_REJECTED: { zh: "系统代理拒绝状态隧道（HTTP {status}）", en: "System proxy rejected presence tunnel (HTTP {status})" },
  PRESENCE_PROXY_RESPONSE_INVALID: { zh: "代理返回无效响应", en: "Proxy returned an invalid response" },
  PRESENCE_PROXY_SCHEME_UNSUPPORTED: { zh: "状态连接暂不支持此代理协议；请使用系统 HTTP 或 SOCKS5 代理", en: "Unsupported proxy protocol for presence; use HTTP or SOCKS5" },
  PRESENCE_PROXY_TUNNEL_CLOSED: { zh: "代理隧道提前关闭", en: "Proxy tunnel closed prematurely" },
  PRESENCE_PROXY_TUNNEL_SEND_FAILED: { zh: "代理隧道请求发送失败", en: "Failed to send proxy tunnel request" },
  PRESENCE_PROXY_TUNNEL_TIMEOUT: { zh: "代理隧道响应超时或断开", en: "Proxy tunnel response timed out or disconnected" },
  PRESENCE_SEND_UNKNOWN: { zh: "状态发送结果未知，请重连核对服务端状态", en: "Status update delivery uncertain. Reconnect to verify server state." },
  PRESENCE_SESSION_CHANGED: { zh: "市场会话已变化", en: "Market session changed" },
  PRESENCE_SOCKS5_AUTH_FAILED: { zh: "SOCKS5 代理认证失败，请检查代理账号配置", en: "SOCKS5 proxy authentication failed; check proxy credentials" },
  PRESENCE_SOCKS5_AUTH_REJECTED: { zh: "SOCKS5 代理拒绝认证方式，请检查代理配置", en: "SOCKS5 proxy rejected authentication method" },
  PRESENCE_SOCKS5_AUTH_REQUIRED: { zh: "SOCKS5 代理要求用户名和密码认证", en: "SOCKS5 proxy requires username/password authentication" },
  PRESENCE_SOCKS5_CRED_TOO_LONG: { zh: "SOCKS5 代理用户名或密码过长", en: "SOCKS5 proxy username or password is too long" },
  PRESENCE_SOCKS5_HANDSHAKE_FAILED: { zh: "SOCKS5 代理握手失败", en: "SOCKS5 proxy handshake failed" },
  PRESENCE_SOCKS5_HOST_INVALID: { zh: "SOCKS5 目标主机名无效", en: "Invalid SOCKS5 target hostname" },
  PRESENCE_SOCKS5_RESPONSE_INVALID: { zh: "SOCKS5 代理响应不完整或无效", en: "Incomplete or invalid SOCKS5 proxy response" },
  PRESENCE_SOCKS5_TUNNEL_REJECTED: { zh: "SOCKS5 代理拒绝状态隧道（{code}）", en: "SOCKS5 proxy rejected presence tunnel ({code})" },
  PRESENCE_STATUS_INVALID: { zh: "状态值无效", en: "Invalid presence status value" },
  PRESENCE_STATUS_REJECTED: { zh: "市场未接受此次状态变更", en: "Warframe Market rejected the status update." },
  PRESENCE_SUBPROTOCOL_MISSING: { zh: "状态服务未确认 wfm 子协议", en: "Presence server did not acknowledge the wfm subprotocol" },
  PRESENCE_TASK_FAILED: { zh: "状态任务失败", en: "Presence background task failed" },
  PRESENCE_TLS_INIT_FAILED: { zh: "状态协议初始化失败", en: "Failed to initialize presence TLS" },
  PRESENCE_URL_INVALID: { zh: "状态地址无效", en: "Invalid presence server URL" },
  PRESENCE_WORKER_BUSY: { zh: "状态任务忙，请稍后重试", en: "Presence worker is busy; please retry shortly" },
  PRICE_ENGINE_HTTP_FAILED: { zh: "Warframe Market 接口请求失败：{detail}", en: "Warframe Market request failed: {detail}" },
  PRICE_ENGINE_SEED_INVALID: { zh: "内置行情种子目录无效：{detail}", en: "Built-in price seed catalog is invalid: {detail}" },
  PRICE_ENGINE_STOPPED: { zh: "行情引擎已停止", en: "Price engine stopped" },
  PRICE_ENGINE_TASK_FAILED: { zh: "行情引擎操作失败：{detail}", en: "Price engine operation failed: {detail}" },
  PRICE_ENGINE_TOO_MANY_TARGETS: { zh: "单次预热物品数量过多（上限 1000）", en: "Too many price warmup targets (limit 1000)" },
  PRICE_FEED_CONNECT_FAILED: { zh: "行情同步源连接失败，请检查地址与网络", en: "Failed to connect to price feed server; check URL and network" },
  PRICE_FEED_HTTP_ERROR: { zh: "行情同步源返回 HTTP {status}", en: "Price feed server returned HTTP {status}" },
  PRICE_FEED_INTEGRITY_MISMATCH: { zh: "行情快照哈希校验未通过，已拒绝写入", en: "Price feed snapshot SHA-256 integrity check failed; rejected" },
  PRICE_FEED_KEY_CORRUPTED: { zh: "已保存的行情服务器密钥已损坏，请重新保存", en: "Saved price feed server key is corrupted; please save it again" },
  PRICE_FEED_KEY_DPAPI_FAILED: { zh: "Windows 无法加密或解密行情服务器密钥，请重新保存", en: "Windows failed to encrypt or decrypt the price feed server key; please save it again" },
  PRICE_FEED_KEY_GEN_FAILED: { zh: "系统密码学随机数生成失败，无法生成密钥", en: "CSPRNG failed to generate a price feed server key" },
  PRICE_FEED_KEY_INVALID: { zh: "行情服务器密钥格式无效（需 32 至 512 位可见 ASCII 字符）", en: "Invalid price feed server key (must be 32-512 visible ASCII characters)" },
  PRICE_FEED_KEY_PLATFORM_UNSUPPORTED: { zh: "当前平台不支持加密保存行情服务器密钥", en: "Encrypted price feed key storage is not supported on this platform" },
  PRICE_FEED_KEY_READ_FAILED: { zh: "无法读取已保存的行情服务器密钥", en: "Failed to read saved price feed server key" },
  PRICE_FEED_KEY_SAVE_FAILED: { zh: "无法保存行情服务器密钥", en: "Failed to save price feed server key" },
  PRICE_FEED_PAIRING_INVALID: { zh: "行情服务器配对码格式无效或已损坏", en: "Invalid or corrupted price feed pairing code" },
  PRICE_FEED_PQC_ENVELOPE_FAILED: { zh: "后量子密钥封装（ML-KEM-768）失败", en: "Post-quantum key encapsulation (ML-KEM-768) failed" },
  PRICE_FEED_PQC_PIN_MISMATCH: { zh: "行情服务器后量子身份密钥与已钉扎指纹不符，已拦截连接（若重装过服务器请清除并重新保存密钥）", en: "Price feed server post-quantum identity key does not match the pinned fingerprint; connection blocked (clear and re-save key if you reinstalled the server)" },
  PRICE_FEED_PQC_VERIFY_FAILED: { zh: "行情数据后量子数字签名（ML-DSA-65）校验未通过，已拒绝写入", en: "Price feed post-quantum signature (ML-DSA-65) verification failed; rejected" },
  PRICE_FEED_PRIVATE_IP_BLOCKED: { zh: "安全限制：行情服务器 {host} 解析到受限内网或保留地址（{ip}），已拒绝连接", en: "Security restriction: price feed host {host} resolved to a restricted private or reserved IP ({ip})" },
  PRICE_FEED_RESPONSE_INVALID: { zh: "行情同步源响应格式无效", en: "Invalid response payload from price feed server" },
  PRICE_FEED_RESPONSE_TOO_LARGE: { zh: "行情同步源响应体积超过安全上限", en: "Price feed response exceeds maximum allowed size" },
  PRICE_FEED_TASK_FAILED: { zh: "行情同步任务执行失败：{detail}", en: "Price feed background task failed: {detail}" },
  PRICE_FEED_URL_INVALID: { zh: "行情服务器地址无效（非本机地址必须使用 https://，仅 localhost 允许 http://）", en: "Invalid price feed server URL (https:// is required for remote hosts; http:// is only allowed for localhost)" },
  REFERENCE_URL_INVALID: { zh: "外部参考链接格式无效", en: "Invalid external reference URL" },
  REFERENCE_URL_OPEN_FAILED: { zh: "无法打开外部链接", en: "Failed to open external URL" },
  RIVEN_ATTR_COUNT_INVALID: { zh: "紫卡词条数量无效", en: "Invalid Riven attribute count" },
  RIVEN_ATTR_NOT_IN_CATALOG: { zh: "紫卡词条不在目录中", en: "Riven attribute is not in catalog" },
  RIVEN_ATTR_TAG_MISSING: { zh: "紫卡词条标识缺失", en: "Riven attribute tag is missing" },
  RIVEN_ATTR_UNMAPPED: { zh: "紫卡词条尚未映射市场属性", en: "Riven attribute is not yet mapped to a market attribute" },
  RIVEN_ATTR_VALUE_INVALID: { zh: "紫卡随机词条数值无效", en: "Invalid Riven attribute value" },
  RIVEN_BUFFS_MISSING: { zh: "紫卡正面词条缺失", en: "Riven positive attributes are missing" },
  RIVEN_CACHE_LOCK_FAILED: { zh: "紫卡行情缓存锁错误", en: "Riven market cache lock error" },
  RIVEN_COUNT_EXCEEDED: { zh: "紫卡数量超限", en: "Riven inventory count exceeds limit" },
  RIVEN_DISPOSITION_MISSING: { zh: "武器倾向缺失", en: "Weapon Riven disposition is missing" },
  RIVEN_FIELDS_INVALID: { zh: "紫卡等级、极性或洗练字段无效", en: "Invalid Riven rank, polarity, or reroll count" },
  RIVEN_HISTORY_CONNECT_FAILED: { zh: "历史来源连接失败或超时", en: "Failed to connect to Riven history source" },
  RIVEN_HISTORY_HTTP_ERROR: { zh: "历史来源 HTTP {status}；未读取任何账户凭据", en: "Riven history source HTTP {status}; no account credentials were sent" },
  RIVEN_HTTP_CLIENT_UNAVAILABLE: { zh: "公开紫卡 HTTP 客户端不可用", en: "Public Riven HTTP client is unavailable" },
  RIVEN_INVENTORY_INVALID: { zh: "紫卡库存字段无效或重复", en: "Invalid or duplicate Riven inventory fields" },
  RIVEN_MARKET_CONNECT_FAILED: { zh: "Riven.market 连接失败或超时", en: "Failed to connect to Riven.market" },
  RIVEN_MARKET_MOBILE_UNSUPPORTED: { zh: "Riven.market 暂未收录移动端（Mobile）挂牌，请切换至 PC 或使用 Warframe.market 直连来源", en: "Riven.market does not list Mobile auctions; switch to PC or use Warframe.market directly" },
  RIVEN_MARKET_PLATFORM_INVALID: { zh: "来源平台无效", en: "Invalid Riven source platform" },
  RIVEN_MARKET_QUERY_INVALID: { zh: "来源武器名称或页码无效", en: "Invalid Riven weapon name or page number" },
  RIVEN_MARKET_SCHEMA_CHANGED: { zh: "Riven.market 页面结构变化或挂牌字段不完整，未生成推测挂牌", en: "Riven.market page structure changed or listing fields are incomplete" },
  RIVEN_MARKET_URL_INVALID: { zh: "Riven.market 来源链接无效", en: "Invalid Riven.market URL" },
  RIVEN_MARKET_UTF8_INVALID: { zh: "来源文字编码无效", en: "Invalid text encoding in Riven source response" },
  RIVEN_MIN_PRICE_UNAVAILABLE: { zh: "最低价格式无效或暂无报价", en: "No valid minimum price available" },
  RIVEN_MONITOR_NOTIFY_INVALID: { zh: "紫卡监控提醒参数无效", en: "Invalid Riven monitor notification payload" },
  RIVEN_MONITOR_NOTIFY_TASK_FAILED: { zh: "发送紫卡监控提醒任务失败", en: "Riven monitor notification task failed" },
  RIVEN_QUANTITY_INVALID: { zh: "紫卡库存数量缺失或无效，请重新读取库存", en: "Riven inventory quantity is missing or invalid; please refresh inventory" },
  RIVEN_SIMILAR_ATTR_LIMIT: { zh: "最多选择 4 个已核实词条", en: "At most 4 verified Riven attributes may be selected" },
  RIVEN_SIMILAR_CONNECT_FAILED: { zh: "AlecaFrame 公开合并来源连接失败", en: "Failed to connect to AlecaFrame similar Rivens source" },
  RIVEN_SIMILAR_FILTER_INVALID: { zh: "紫卡筛选条件无效或未核实", en: "Invalid or unverified Riven filter criteria" },
  RIVEN_SIMILAR_HTTP_ERROR: { zh: "AlecaFrame 公开合并来源 HTTP {status}", en: "AlecaFrame similar Rivens source HTTP {status}" },
  RIVEN_SOURCE_JSON_INVALID: { zh: "紫卡来源不是有效 JSON", en: "Riven source did not return valid JSON" },
  RIVEN_SOURCE_READ_FAILED: { zh: "紫卡来源读取失败", en: "Failed to read Riven source response" },
  RIVEN_SOURCE_RESPONSE_TOO_LARGE: { zh: "紫卡来源响应过大", en: "Riven source response exceeds size limit" },
  RIVEN_SOURCE_SCHEMA_CHANGED: { zh: "紫卡来源数据结构已变化", en: "Unexpected Riven source data structure" },
  RIVEN_SOURCE_URL_INVALID: { zh: "紫卡来源链接格式无效", en: "Invalid Riven source URL" },
  RIVEN_SOURCE_URL_UNVERIFIED: { zh: "紫卡来源链接不在允许域名列表中", en: "Riven source URL host is not verified" },
  RIVEN_TASK_FAILED: { zh: "紫卡行情任务失败", en: "Riven market background task failed" },
  RIVEN_TRADE_DATA_INCOMPLETE: { zh: "紫卡交易资料不完整", en: "Incomplete Riven trade details" },
  RIVEN_WEAPON_MISSING: { zh: "缺少紫卡武器", en: "Riven is missing weapon reference" },
  RIVEN_WEAPON_NOT_IN_CATALOG: { zh: "紫卡武器目录尚未收录", en: "Riven weapon is not in catalog" },
  RIVEN_WEAPON_SLUG_INVALID: { zh: "武器市场标识无效", en: "Invalid weapon market slug" },
  RIVEN_WEAPON_UNMAPPED: { zh: "武器尚未映射市场目录", en: "Weapon is not yet mapped to the market catalog" },
  SAVE_DIALOG_FAILED: { zh: "无法打开保存对话框", en: "Failed to open save dialog" },
  SAVE_DIALOG_UNSUPPORTED: { zh: "当前平台不支持保存对话框", en: "Save dialog is not supported on this platform" },
  SAVE_PATH_INVALID: { zh: "保存路径无效", en: "Invalid save path" },
  SINGLE_INSTANCE_LOCK_FAILED: { zh: "单实例互斥锁初始化失败", en: "Failed to initialize single-instance lock" },
  STATS_CSV_CONVERT_FAILED: { zh: "交易 CSV 转换失败", en: "Failed to convert trades to CSV" },
  STATS_CSV_FORMAT_INVALID: { zh: "交易 CSV 记录格式无效", en: "Invalid trade CSV record format" },
  STATS_SHARE_ACTION_UNKNOWN: { zh: "未知统计操作", en: "Unknown stats share action" },
  STATS_SHARE_CLIENT_FAILED: { zh: "无法创建统计连接", en: "Failed to initialize stats share HTTP client" },
  STATS_SHARE_CONNECT_FAILED: { zh: "统计服务连接失败，请检查地址和网络", en: "Failed to connect to stats service; check URL and network" },
  STATS_SHARE_CONSENT_INVALID: { zh: "本地分享授权记录无效", en: "Invalid local share consent record" },
  STATS_SHARE_CONSENT_LIMIT: { zh: "本地分享授权过多", en: "Local share consent limit exceeded" },
  STATS_SHARE_CONSENT_SAVE_FAILED: { zh: "本地分享授权保存失败", en: "Failed to save local share consent" },
  STATS_SHARE_DPAPI_FAILED: { zh: "Windows 无法加密或解密统计分享管理密钥，请重新保存", en: "Windows failed to encrypt or decrypt the stats share admin token; please save it again" },
  STATS_SHARE_DPAPI_UNSUPPORTED: { zh: "当前平台不支持加密保存统计分享管理密钥", en: "Secure stats share token storage is not supported on this platform" },
  STATS_SHARE_EXPIRY_INVALID: { zh: "链接有效期应为 1 至 365 天", en: "Share link expiration must be between 1 and 365 days" },
  STATS_SHARE_FIELDS_INVALID: { zh: "请选择有效统计字段", en: "Please select valid stats fields" },
  STATS_SHARE_HTTP_ERROR: { zh: "统计服务返回 HTTP {status}", en: "Stats service returned HTTP {status}" },
  STATS_SHARE_ID_INVALID: { zh: "分享标识无效", en: "Invalid share identifier" },
  STATS_SHARE_LIST_INVALID: { zh: "统计列表格式无效", en: "Invalid share list format" },
  STATS_SHARE_NOT_OWNED: { zh: "此分享不属于当前账号", en: "This share does not belong to the current account" },
  STATS_SHARE_PATH_INVALID: { zh: "统计路径无效", en: "Invalid stats service endpoint path" },
  STATS_SHARE_RESPONSE_INVALID: { zh: "统计服务响应无效", en: "Invalid stats service response" },
  STATS_SHARE_RESPONSE_READ_FAILED: { zh: "统计服务响应读取失败", en: "Failed to read stats service response" },
  STATS_SHARE_RESPONSE_TOO_LARGE: { zh: "统计服务响应过大", en: "Stats service response exceeds size limit" },
  STATS_SHARE_TASK_FAILED: { zh: "统计服务任务失败", en: "Stats share background task failed" },
  STATS_SHARE_TITLE_INVALID: { zh: "分享名称无效", en: "Invalid share title" },
  STATS_SHARE_TOKEN_CLEAR_FAILED: { zh: "无法清除已保存的统计分享管理密钥", en: "Failed to clear saved stats share admin token" },
  STATS_SHARE_TOKEN_CORRUPTED: { zh: "已保存的统计分享管理密钥损坏或无效，请重新保存", en: "Saved stats share admin token is corrupted or invalid; please save it again" },
  STATS_SHARE_TOKEN_INVALID: { zh: "管理密钥格式无效", en: "Invalid admin token format" },
  STATS_SHARE_TOKEN_READ_FAILED: { zh: "无法读取已保存的统计分享管理密钥", en: "Failed to read saved stats share admin token" },
  STATS_SHARE_TOKEN_SAVE_FAILED: { zh: "无法保存统计分享管理密钥", en: "Failed to save stats share admin token" },
  STATS_SHARE_URL_INVALID: { zh: "统计服务地址无效（远程需 HTTPS，本机可用 HTTP，不含路径或令牌）", en: "Invalid stats share URL (HTTPS required for remote hosts, loopback HTTP allowed, no path or token)" },
  STORE_COLUMNS_INCOMPATIBLE: { zh: "数据库迁移发现不兼容列，已保留旧档", en: "Incompatible database columns detected during migration; existing data preserved" },
  STORE_SCHEMA_INCOMPATIBLE: { zh: "数据库迁移发现不兼容结构，已保留旧档", en: "Incompatible database schema detected during migration; existing data preserved" },
  TASK_JOIN_FAILED: { zh: "后台任务意外终止", en: "Background task aborted unexpectedly" },
  THEME_COLORS_EMPTY: { zh: "主题颜色为空", en: "Theme color definitions cannot be empty" },
  THEME_COLORS_INVALID: { zh: "主题颜色格式或字段无效（须为六位或八位十六进制颜色）", en: "Invalid theme color syntax or slot (must be 6- or 8-digit hex)" },
  THEME_COLORS_TOO_LARGE: { zh: "主题颜色文本过大", en: "Theme color definitions exceed size limit" },
  THEME_DATE_INVALID: { zh: "主题日期无效", en: "Invalid theme creation date" },
  THEME_MOTION_INVALID: { zh: "主题动效配置无效", en: "Invalid theme motion configuration" },
  THEME_DELETE_FAILED: { zh: "主题删除失败", en: "Failed to delete theme file" },
  THEME_DIR_CREATE_FAILED: { zh: "无法创建主题目录", en: "Failed to create theme directory" },
  THEME_DIR_INVALID: { zh: "主题目录不可用或超出应用范围", en: "Theme directory is unavailable or outside app data" },
  THEME_DIR_LIMIT_EXCEEDED: { zh: "主题目录文件过多（最多支持 50 个主题）", en: "Theme directory exceeds maximum limit (up to 50 themes)" },
  THEME_DIR_READ_FAILED: { zh: "主题目录不可读", en: "Failed to read theme directory" },
  THEME_FILENAME_INVALID: { zh: "主题文件名无效", en: "Invalid theme filename" },
  THEME_FILE_JSON_INVALID: { zh: "主题 JSON 无效", en: "Invalid theme JSON" },
  THEME_FILE_LINK_OR_LARGE: { zh: "主题文件不能是链接且必须小于 64KB", en: "Theme file must not be a symlink and must be under 64 KB" },
  THEME_FILE_READ_FAILED: { zh: "主题文件不可读", en: "Failed to read theme file" },
  THEME_FILE_UTF8_INVALID: { zh: "主题文件不是有效 UTF-8", en: "Theme file is not valid UTF-8" },
  THEME_ICON_INVALID: { zh: "主题图标必须是 15KB 以内且尺寸有效的 PNG", en: "Theme icon must be a valid PNG under 15 KB with valid dimensions" },
  THEME_META_INVALID: { zh: "主题名称或作者无效", en: "Invalid theme name or author" },
  THEME_OPEN_DIR_FAILED: { zh: "无法打开主题目录", en: "Failed to open theme directory" },
  THEME_OPEN_DIR_UNSUPPORTED: { zh: "此平台尚未配置主题目录打开方式", en: "Opening the theme directory is not supported on this platform" },
  THEME_SERIALIZE_FAILED: { zh: "主题序列化失败", en: "Failed to serialize theme preset" },
  THEME_WRITE_FAILED: { zh: "主题写入或替换失败", en: "Failed to write or replace theme file" },
  TOAST_ACK_TIMEOUT: { zh: "等待系统通知回执超时：{detail}", en: "Timed out waiting for notification acknowledgement: {detail}" },
  TOAST_ASSET_WRITE_FAILED: { zh: "写入通知资源文件失败（{path}）：{detail}", en: "Failed to write notification asset ({path}): {detail}" },
  TOAST_HOST_EXITED: { zh: "系统通知宿主进程已意外退出", en: "Notification host process exited unexpectedly" },
  TOAST_HOST_FATAL: { zh: "系统通知宿主发生致命错误", en: "Notification host encountered a fatal error" },
  TOAST_HOST_IO_FAILED: { zh: "与系统通知宿主通信失败：{detail}", en: "Notification host I/O error: {detail}" },
  TOAST_HOST_NOT_READY: { zh: "系统通知宿主尚未就绪", en: "Notification host is not ready" },
  TOAST_HOST_SHUTTING_DOWN: { zh: "系统通知宿主正在关闭", en: "Notification host is shutting down" },
  TOAST_HOST_SPAWN_FAILED: { zh: "无法启动系统通知宿主进程：{detail}", en: "Failed to launch notification host process: {detail}" },
  TOAST_HOST_STDIN_UNAVAILABLE: { zh: "通知宿主进程标准输入不可用", en: "Notification host stdin is unavailable" },
  TOAST_HOST_STDOUT_UNAVAILABLE: { zh: "通知宿主进程标准输出不可用", en: "Notification host stdout is unavailable" },
  TOAST_INIT_FAILED: { zh: "系统通知初始化失败", en: "Failed to initialize system notifications" },
  TOAST_SEND_FAILED: { zh: "系统通知发送失败", en: "Failed to send system notification" },
  TOAST_USERPROFILE_UNAVAILABLE: { zh: "无法定位用户主目录以初始化系统通知", en: "Unable to locate user profile directory for system notifications" },
  TODO_DIR_CREATE_FAILED: { zh: "创建数据目录失败：{detail}", en: "Failed to create Todo data directory: {detail}" },
  TODO_FILE_SYMLINK: { zh: "Todo 数据文件路径不能是链接", en: "Todo data file must not be a symlink" },
  TODO_HOTKEY_CONFLICT: { zh: "Todo 悬浮窗快捷键（{shortcut}）已被其他程序占用，请更换组合键", en: "Todo HUD hotkey ({shortcut}) is already in use by another application; choose another shortcut" },
  TODO_HOTKEY_INVALID: { zh: "无效的 Todo 悬浮窗快捷键：{shortcut}", en: "Invalid Todo HUD hotkey: {shortcut}" },
  TODO_HOTKEY_MODIFIER_REQUIRED: { zh: "Todo 悬浮窗快捷键（{shortcut}）必须包含修饰键（Ctrl/Alt/Shift），或使用 F1-F12", en: "Todo HUD hotkey ({shortcut}) requires a modifier (Ctrl/Alt/Shift), or a function key (F1-F12)" },
  TODO_HOTKEY_THREAD_UNAVAILABLE: { zh: "Todo 快捷键监听线程不可用", en: "Todo hotkey listener thread is unavailable" },
  TODO_HOTKEY_TIMEOUT: { zh: "更新 Todo 悬浮窗快捷键超时，请重试", en: "Timed out updating Todo HUD hotkey; please retry" },
  TODO_JSON_INVALID: { zh: "Todo 数据不是有效的 JSON 格式", en: "Todo data is not valid JSON" },
  TODO_JSON_NOT_ARRAY: { zh: "Todo 数据必须是 JSON 数组", en: "Todo data must be a JSON array" },
  TODO_NOTICE_BODY_INVALID: { zh: "Todo 提醒内容无效", en: "Invalid Todo reminder body" },
  TODO_NOTICE_ID_INVALID: { zh: "Todo 提醒 ID 无效", en: "Invalid Todo reminder ID" },
  TODO_NOTICE_TITLE_INVALID: { zh: "Todo 提醒标题无效", en: "Invalid Todo reminder title" },
  TODO_PAYLOAD_TOO_LARGE: { zh: "Todo 数据超过最大限制（{maxKb} KB）", en: "Todo data exceeds maximum size limit ({maxKb} KB)" },
  TODO_READ_FAILED: { zh: "读取 Todo 数据失败：{detail}", en: "Failed to read Todo data: {detail}" },
  TODO_TASK_FAILED: { zh: "Todo 后台任务失败", en: "Todo background task failed" },
  TODO_WRITE_FAILED: { zh: "保存 Todo 数据失败：{detail}", en: "Failed to save Todo data: {detail}" },
  TRADE_RECEIPT_ID_INVALID: { zh: "成交回执标识无效", en: "Invalid trade receipt ID" },
  TRADE_RECEIPT_INTENT_MISSING: { zh: "成交操作没有有效执行意图，或已完成", en: "Trade action has no active intent or is already completed" },
  TRADE_RECEIPT_STATUS_INVALID: { zh: "成交回执状态无效", en: "Invalid trade receipt status" },
  TRADE_RECEIPT_TASK_FAILED: { zh: "成交回执后台任务失败", en: "Trade receipt background task failed" },
  UNSUPPORTED_PLATFORM: { zh: "当前平台不支持此操作", en: "This operation is not supported on the current platform" },
  UPDATER_CHECK_FAILED: { zh: "检查更新失败", en: "Failed to check for updates" },
  UPDATER_DISABLED_IN_PRE: { zh: "预览版（Pre）已禁用自动更新", en: "Auto-updater is disabled in Preview (Pre) builds" },
  UPDATER_INSTALL_FAILED: { zh: "安装更新失败", en: "Failed to install update" },
  VISION_CONSENT_TASK_FAILED: { zh: "更新屏幕截取授权任务失败", en: "Failed to update screen capture consent" },
  WARFRAME_CAPTURE_FAILED: { zh: "截取 Warframe 游戏画面失败", en: "Failed to capture Warframe game window" },
  WARFRAME_CAPTURE_TASK_FAILED: { zh: "游戏画面截取任务失败", en: "Game window capture task failed" },
  WARFRAME_CAPTURE_UNSUPPORTED: { zh: "当前平台不支持截取 Warframe 游戏画面", en: "Warframe window capture is not supported on this platform" },
  WARFRAME_NOT_RUNNING: { zh: "未检测到运行中的 Warframe 游戏进程", en: "Warframe is not currently running" },
  WARFRAME_WINDOW_UNAVAILABLE: { zh: "无法定位有效的 Warframe 游戏窗口（请确认游戏未最小化）", en: "Unable to locate an active Warframe window (ensure the game is not minimized)" },
  WIKI_ARTICLE_NOT_FOUND: { zh: "未找到对应的 Wiki 词条正文", en: "Requested Wiki article content was not found" },
  WIKI_FETCH_FAILED: { zh: "获取 Wiki 词条正文失败：{detail}", en: "Failed to fetch Wiki article summary: {detail}" },
  WIKI_URL_NOT_ALLOWED: { zh: "Wiki 链接不在受信任的官方或灰机域名列表中", en: "Wiki URL is not on the verified Warframe Wiki host allowlist" },
  WINDOW_CAPTURE_REGION_INVALID: { zh: "框选截屏区域尺寸无效", en: "Selected screen capture region dimensions are invalid" },
  WINDOW_CAPTURE_SCOPE_DENIED: { zh: "未获得屏幕截取授权或截取范围无效", en: "Screen capture consent is disabled or capture scope is invalid" },
  WINDOW_CAPTURE_TARGET_UNAVAILABLE: { zh: "无法定位有效的活动窗口（请确认目标窗口未最小化）", en: "Unable to locate an active window to capture (ensure the window is not minimized)" },
  WINDOW_HANDLE_UNAVAILABLE: { zh: "无法获取应用窗口句柄", en: "Unable to access application window handle" },
  WINDOW_ZOOM_INVALID: { zh: "界面缩放比例无效", en: "Invalid window zoom factor" },
  WM_RATE_LIMIT_COOLDOWN: { zh: "Warframe Market 请求限流冷却中，请在 {seconds} 秒后重试", en: "Warframe Market rate-limit cooldown active; retry in {seconds}s" },
  WORKSHOP_DEMAND_OVERFLOW: { zh: "制造需求溢出", en: "Crafting requirement overflow" },
  WORKSHOP_RECIPE_CYCLE: { zh: "配方循环或超过树大小限制", en: "Recipe cycle detected or tree size limit exceeded" },
  WORKSHOP_RECIPE_ZERO_YIELD: { zh: "配方产量为零", en: "Recipe yield is zero" },
  WORKSHOP_REUSABLE_CONFLICT: { zh: "同一物料可复用属性冲突", en: "Conflicting reusable flag for the same component" },
  WORLD_ALERT_EXPIRED: { zh: "提醒已过期", en: "Alert has expired" },
  WORLD_ALERT_FILTER_INVALID: { zh: "世界提醒条件无效", en: "Invalid world alert filter" },
  WORLD_ARB_SCHEDULE_EMPTY: { zh: "仲裁排期无有效记录", en: "No valid records in arbitration schedule" },
  WORLD_CONVERSATION_EVENT_INVALID: { zh: "游戏会话事件字段无效", en: "Invalid in-game conversation event fields" },
  WORLD_CONVERSATION_NOTIFY_DISABLED: { zh: "游戏会话提醒已关闭", en: "In-game conversation notifications are disabled" },
  WORLD_CYCLE_LEAD_INVALID: { zh: "世界周期提前提醒必须为 0 到 60 分钟", en: "World cycle lead time must be between 0 and 60 minutes" },
  WORLD_DATA_STALE: { zh: "官方世界状态已过期；保留上次数据", en: "Official WorldState data is stale; keeping previous snapshot" },
  WORLD_FETCH_FAILED: { zh: "世界状态网络请求失败", en: "WorldState network request failed" },
  WORLD_FISSURE_SUB_INVALID: { zh: "裂缝订阅条件无效", en: "Invalid Void Fissure subscription filter" },
  WORLD_HTTP_ERROR: { zh: "世界状态服务返回错误", en: "WorldState service returned an error" },
  WORLD_JSON_INVALID: { zh: "官方世界状态 JSON 无效", en: "Official WorldState JSON is invalid" },
  WORLD_LOCK_FAILED: { zh: "世界状态锁失败", en: "World state lock error" },
  WORLD_MISSIONS_MISSING: { zh: "官方世界状态缺少任务列表", en: "Official WorldState is missing mission list" },
  WORLD_NOTICE_FIELDS_INVALID: { zh: "通知回执字段无效", en: "Invalid notification receipt fields" },
  WORLD_NOTICE_RECEIPT_CORRUPTED: { zh: "通知回执损坏", en: "Notification receipt is corrupted" },
  WORLD_RESPONSE_READ_FAILED: { zh: "世界状态响应读取失败", en: "Failed to read WorldState response" },
  WORLD_RESPONSE_TOO_LARGE: { zh: "世界状态响应超限", en: "WorldState response exceeds size limit" },
  WORLD_REWARD_SUB_INVALID: { zh: "奖励订阅无效", en: "Invalid reward subscription" },
  WORLD_SECRET_DELETE_FAILED: { zh: "无法删除密钥", en: "Failed to delete protected webhook secret" },
  WORLD_SECRET_SAVE_FAILED: { zh: "无法保存受保护密钥", en: "Failed to save protected webhook secret" },
  WORLD_STATUS_TASK_FAILED: { zh: "读取世界状态任务失败", en: "World state task failed" },
  WORLD_SUBSCRIPTIONS_TASK_FAILED: { zh: "更新世界提醒订阅任务失败", en: "World notification subscription task failed" },
  WORLD_SUB_LIMIT_EXCEEDED: { zh: "订阅条件过多", en: "Too many subscription filters" },
  WORLD_TEST_BOUNTY_NOTIFICATION_TASK_FAILED: { zh: "发送赏金测试提醒任务失败", en: "Bounty test notification task failed" },
  WORLD_TEST_NOTIFICATION_TASK_FAILED: { zh: "发送世界测试提醒任务失败", en: "World test notification task failed" },
  WORLD_TEST_RATE_LIMITED: { zh: "请稍后再测试提醒", en: "Please wait before sending another test notification" },
  WORLD_TIMESTAMP_MISSING: { zh: "官方世界状态缺少时间戳", en: "Official WorldState is missing timestamp" },
  WORLD_WEBHOOK_REQUIRED: { zh: "请先显式配置 Webhook，再开启 Discord 通知", en: "Configure a Discord Webhook URL before enabling Discord notifications" },
  WORLD_WFM_EVENT_INVALID: { zh: "WFM 消息事件字段无效", en: "Invalid WFM message event fields" },
  WORLD_WFM_NOTIFY_DISABLED: { zh: "WFM 消息提醒已关闭", en: "Warframe.market message notifications are disabled" },
};

const CODE_TOKEN_RE = /ERR::([A-Z][A-Z0-9_]*)(?:::)?/;

function extractErrorString(err: unknown): string {
  if (typeof err === 'string') return err.trim();
  if (err instanceof Error) return err.message.trim();
  if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    if (typeof rec.message === 'string' && rec.message.trim()) {
      return rec.message.trim();
    }
    if (typeof rec.error === 'string' && rec.error.trim()) {
      return rec.error.trim();
    }
    if (rec.cause !== undefined && rec.cause !== err) {
      const nested = extractErrorString(rec.cause);
      if (nested) return nested;
    }
    if (rec.lastError !== undefined && rec.lastError !== err) {
      const nested = extractErrorString(rec.lastError);
      if (nested) return nested;
    }
  }
  if (err === null || err === undefined) return '';
  return String(err).trim();
}

function extractBalancedJsonObject(input: string): Record<string, unknown> {
  const trimmed = input.trim();
  if (!trimmed.startsWith('{')) return {};
  try {
    const direct = JSON.parse(trimmed) as unknown;
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return direct as Record<string, unknown>;
    }
  } catch {
    // Fall through to balanced-brace prefix scan when trailing text exists.
  }

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        const slice = trimmed.slice(0, i + 1);
        try {
          const parsed = JSON.parse(slice) as unknown;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return parsed as Record<string, unknown>;
          }
        } catch {
          return {};
        }
        return {};
      }
    }
  }
  return {};
}

function readStructuredMetadata(err: unknown, depth = 0): ParsedBackendError | null {
  if (!err || typeof err !== 'object' || depth > 6) return null;
  const rec = err as Record<string, unknown>;
  const codeCandidate =
    typeof rec.backendErrorCode === 'string' && rec.backendErrorCode.trim()
      ? rec.backendErrorCode.trim()
      : typeof rec.backendCode === 'string' && rec.backendCode.trim()
        ? rec.backendCode.trim()
        : null;
  if (codeCandidate && /^[A-Z][A-Z0-9_]*$/.test(codeCandidate)) {
    const params =
      rec.backendErrorParams &&
      typeof rec.backendErrorParams === 'object' &&
      !Array.isArray(rec.backendErrorParams)
        ? (rec.backendErrorParams as Record<string, unknown>)
        : {};
    const raw =
      typeof rec.rawBackendError === 'string'
        ? rec.rawBackendError
        : typeof rec.rawError === 'string'
          ? rec.rawError
          : `${BACKEND_ERROR_PREFIX}${codeCandidate}`;
    return { code: codeCandidate, params, raw };
  }
  if (rec.rawBackendError !== undefined && rec.rawBackendError !== err) {
    const nested = parseBackendError(rec.rawBackendError);
    if (nested) return nested;
  }
  if (rec.rawError !== undefined && rec.rawError !== err) {
    const nested = parseBackendError(rec.rawError);
    if (nested) return nested;
  }
  if (rec.cause !== undefined && rec.cause !== err) {
    const nested = readStructuredMetadata(rec.cause, depth + 1);
    if (nested) return nested;
  }
  if (rec.lastError !== undefined && rec.lastError !== err) {
    const nested = readStructuredMetadata(rec.lastError, depth + 1);
    if (nested) return nested;
  }
  return null;
}

/**
 * Parse a structured `ERR::<CODE>` or `ERR::<CODE>::<JSON>` error from preserved
 * metadata on a `LocalizedBackendError`, a raw string, `Error`, or Tauri IPC rejection.
 * Returns `null` if unstructured.
 */
export function parseBackendError(err: unknown): ParsedBackendError | null {
  const fromMeta = readStructuredMetadata(err);
  if (fromMeta) return fromMeta;

  const raw = extractErrorString(err);
  if (!raw) return null;

  const match = CODE_TOKEN_RE.exec(raw);
  if (!match) return null;

  const code = match[1];
  const fullMatch = match[0];
  let params: Record<string, unknown> = {};
  if (fullMatch.endsWith('::')) {
    const jsonStart = match.index + fullMatch.length;
    params = extractBalancedJsonObject(raw.slice(jsonStart));
  }

  return { code, params, raw };
}

export function hasBackendErrorCode(err: unknown, code: string): boolean {
  const parsed = parseBackendError(err);
  return parsed !== null && parsed.code === code;
}

export function unwrapMarketTraceError(err: unknown): {
  parsed: ParsedBackendError | null;
  detail: string | null;
} {
  let current = parseBackendError(err);
  let detail: string | null = null;
  for (let depth = 0; depth < 6 && current?.code === 'MARKET_LOGIN_WITH_TRACE'; depth += 1) {
    if (typeof current.params.detail !== 'string') break;
    detail = current.params.detail;
    const inner = parseBackendError(detail);
    if (!inner) {
      return { parsed: null, detail };
    }
    current = inner;
  }
  return { parsed: current, detail };
}

const MARKET_SESSION_RESET_CODES = new Set([
  'MARKET_LOGIN_REQUIRED',
  'MARKET_SAVED_SESSION_EXPIRED',
  'MARKET_SESSION_ACCOUNT_CHANGED',
  'MARKET_SESSION_CHANGED_PREVIEW',
  'MARKET_SESSION_EXPIRED',
  'MARKET_PLATFORM_MISMATCH',
  'MARKET_HTTP_SESSION_EXPIRED',
  'MARKET_SESSION_EXPIRED_TRACE',
  'MARKET_ACCOUNT_CHANGED',
  'MARKET_LOGIN_SESSION_CHANGED',
]);

const LEGACY_MARKET_SESSION_RESET_RE =
  /401|请先登录|登录已过期|会话已变化|账号或平台已变化|任务平台与请求平台不匹配|当前登录会话平台不匹配|Market account changed/i;

/**
 * Determine whether a market IPC error indicates the session/account/platform
 * is no longer valid and callers must abort pending work & refresh session state.
 */
export function isMarketSessionResetError(err: unknown): boolean {
  const { parsed, detail } = unwrapMarketTraceError(err);
  if (parsed) {
    if (parsed.code === 'MARKET_HTTP_WAF_BLOCKED') return false;
    if (MARKET_SESSION_RESET_CODES.has(parsed.code)) return true;
    const rawStatus = parsed.params.status;
    const status =
      typeof rawStatus === 'number'
        ? rawStatus
        : typeof rawStatus === 'string' && rawStatus.trim()
          ? Number(rawStatus)
          : NaN;
    return status === 401;
  }
  const message = detail ?? extractErrorString(err);
  return LEGACY_MARKET_SESSION_RESET_RE.test(message);
}

/**
 * Wrap any raw backend error into an `Error` whose `.message` is localized for UI display
 * while preserving machine-readable `backendErrorCode` / `backendErrorParams` / `rawBackendError`.
 */
export function createLocalizedBackendError(
  err: unknown,
  lang: BackendErrorLang,
): LocalizedBackendError {
  const parsed = parseBackendError(err);
  const localized = new Error(localizeBackendError(err, lang)) as LocalizedBackendError;
  if (parsed) {
    localized.backendErrorCode = parsed.code;
    localized.backendErrorParams = parsed.params;
    localized.backendCode = parsed.code;
  }
  Object.defineProperty(localized, 'rawBackendError', {
    value: err,
    enumerable: false,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(localized, 'rawError', {
    value: err,
    enumerable: false,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(localized, 'toString', {
    value: function toLocalizedString(this: Error): string {
      return this.message;
    },
    enumerable: false,
    configurable: true,
    writable: true,
  });
  return localized;
}

function formatParamValue(key: string, value: unknown, lang: BackendErrorLang, depth: number): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') {
    if (key === 'field' && FIELD_LABELS[value]) {
      return FIELD_LABELS[value][lang];
    }
    if (depth < 4 && value.includes(BACKEND_ERROR_PREFIX)) {
      const nested = parseBackendError(value);
      if (nested) {
        return formatParsedBackendError(nested, lang, depth + 1);
      }
    }
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function formatParsedBackendError(
  parsed: ParsedBackendError,
  lang: BackendErrorLang,
  depth: number,
): string {
  const entry = BACKEND_ERROR_CATALOG[parsed.code];
  if (!entry) {
    const rawDetail =
      typeof parsed.params.detail === 'string' && parsed.params.detail.trim()
        ? formatParamValue('detail', parsed.params.detail.trim(), lang, depth + 1)
        : '';
    if (lang === 'en') {
      return rawDetail
        ? `Backend error (${parsed.code}): ${rawDetail}`
        : `Backend error (${parsed.code})`;
    }
    return rawDetail
      ? `后端错误（${parsed.code}）：${rawDetail}`
      : `后端错误（${parsed.code}）`;
  }

  const template = entry[lang];
  const usedDetail = template.includes('{detail}');
  const rendered = template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_all, key: string) => {
    if (!(key in parsed.params)) return '';
    return formatParamValue(key, parsed.params[key], lang, depth + 1);
  });

  if (!usedDetail && typeof parsed.params.detail === 'string' && parsed.params.detail.trim()) {
    const detailText = formatParamValue('detail', parsed.params.detail.trim(), lang, depth + 1);
    if (detailText) {
      return lang === 'en' ? `${rendered}: ${detailText}` : `${rendered}：${detailText}`;
    }
  }

  return rendered;
}

/**
 * Localize an error only if it carries a structured `ERR::<CODE>` payload.
 * Returns `null` for unstructured errors.
 */
export function localizeBackendErrorIfStructured(
  err: unknown,
  lang: BackendErrorLang,
): string | null {
  const parsed = parseBackendError(err);
  if (!parsed) return null;
  return formatParsedBackendError(parsed, lang, 0);
}

/**
 * Localize any backend error (structured `ERR::<CODE>` or raw fallback) for display.
 * Never leaks raw Chinese backend prose when `lang === 'en'`.
 */
export function localizeBackendError(err: unknown, lang: BackendErrorLang): string {
  const structured = localizeBackendErrorIfStructured(err, lang);
  if (structured !== null) return structured;
  const raw = extractErrorString(err);
  if (!raw) {
    return lang === 'en' ? 'Unknown error' : '未知错误';
  }
  return raw;
}
