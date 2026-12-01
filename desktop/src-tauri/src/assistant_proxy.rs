//! CORS-free outbound HTTP proxy (blocking + async SSE streaming with true cancellation)
//! and current-user DPAPI multi-profile API-key vault for the built-in AI assistant.
//! Decrypted API keys never return to the webview; JS references them via sentinel tokens.
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::io::Read;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::Manager;

pub const SAVED_KEY_SENTINEL: &str = "__TENNO_SAVED_KEY__";
pub const SAVED_KEY_PREFIX: &str = "__TENNO_SAVED_KEY:";
pub const SAVED_KEY_SUFFIX: &str = "__";
const LEGACY_PROFILE_ID: &str = "__legacy__";

const SECRET_MAGIC_V1: &[u8; 5] = b"TLAI1";
const SECRET_MAGIC_V2: &[u8; 5] = b"TLAI2";
const SECRET_FILE_NAME: &str = "assistant-secret.dpapi";
const MAX_KEY_BYTES: usize = 8192;
const MAX_PROFILE_ID_LEN: usize = 48;
const MAX_PROFILES: usize = 64;
const MAX_VAULT_FILE_BYTES: usize = 512 * 1024;
const MAX_URL_BYTES: usize = 8192;
const MAX_REQUEST_ID_LEN: usize = 128;
const MAX_BODY_BYTES: usize = 8 * 1024 * 1024;
const MAX_RESPONSE_BYTES: usize = 12 * 1024 * 1024;
const MAX_STREAM_BYTES: usize = 16 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS: u64 = 90_000;
const MIN_TIMEOUT_MS: u64 = 5_000;
const MAX_TIMEOUT_MS: u64 = 180_000;
const STREAM_CONNECT_TIMEOUT_SECS: u64 = 30;

static TEMP_SEQ: AtomicU64 = AtomicU64::new(1);
static INFLIGHT_GEN: AtomicU64 = AtomicU64::new(1);
static VAULT_LOCK: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct SavedKeyRecordV1 {
    key: String,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct SavedKeyVaultV2 {
    entries: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantHttpRequest {
    pub url: String,
    pub method: String,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantHttpResponse {
    pub status: u16,
    pub headers: BTreeMap<String, String>,
    pub body: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "event", rename_all = "camelCase")]
pub enum AssistantStreamEvent {
    Headers {
        status: u16,
        headers: BTreeMap<String, String>,
    },
    Chunk {
        #[serde(rename = "dataBase64")]
        data_base64: String,
    },
    End,
    Error {
        message: String,
    },
}

type InflightEntry = (u64, tauri::async_runtime::JoinHandle<()>);

pub struct AssistantProxyState {
    client: reqwest::Client,
    inflight: Arc<Mutex<HashMap<String, InflightEntry>>>,
}

impl AssistantProxyState {
    pub fn new() -> Result<Self, String> {
        // Intentionally respects Windows system proxy settings.
        // Disable automatic redirects to prevent SSRF bypasses and cross-host API key header leaks.
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(STREAM_CONNECT_TIMEOUT_SECS))
            .read_timeout(Duration::from_millis(MAX_TIMEOUT_MS))
            .build()
            .map_err(|e| format!("无法初始化异步 AI HTTP 客户端：{e}"))?;
        Ok(Self {
            client,
            inflight: Arc::new(Mutex::new(HashMap::new())),
        })
    }

    pub fn cancel(&self, request_id: &str) -> bool {
        let entry = self
            .inflight
            .lock()
            .ok()
            .and_then(|mut map| map.remove(request_id));
        if let Some((_, handle)) = entry {
            handle.abort();
            true
        } else {
            false
        }
    }
}

struct InflightGuard {
    inflight: Arc<Mutex<HashMap<String, InflightEntry>>>,
    request_id: String,
    generation: u64,
}

impl Drop for InflightGuard {
    fn drop(&mut self) {
        if let Ok(mut map) = self.inflight.lock() {
            if map
                .get(&self.request_id)
                .is_some_and(|(gen_id, _)| *gen_id == self.generation)
            {
                map.remove(&self.request_id);
            }
        }
    }
}

struct PreparedRequest {
    url: reqwest::Url,
    method: reqwest::Method,
    headers: Vec<(String, String)>,
    body: Option<String>,
    timeout_ms: u64,
    explicit_timeout_ms: Option<u64>,
    key_for_redaction: Option<String>,
}

pub fn secret_path(directory: &Path) -> PathBuf {
    directory.join(SECRET_FILE_NAME)
}

fn app_secret_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "无法定位应用数据目录".to_string())?;
    Ok(secret_path(&dir))
}

fn valid_api_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= MAX_KEY_BYTES && !key.chars().any(|c| c.is_control())
}

pub fn valid_profile_id(profile_id: &str) -> bool {
    let trimmed = profile_id.trim();
    !trimmed.is_empty()
        && trimmed.len() <= MAX_PROFILE_ID_LEN
        && trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn valid_request_id(request_id: &str) -> bool {
    let trimmed = request_id.trim();
    !trimmed.is_empty()
        && trimmed.len() <= MAX_REQUEST_ID_LEN
        && trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
}

fn write_vault_to_path(path: &Path, vault: &SavedKeyVaultV2) -> Result<(), String> {
    if vault.entries.is_empty() {
        return clear_key_at_path(path);
    }
    if vault.entries.len() > MAX_PROFILES {
        return Err("已保存的服务商密钥数量超过上限".into());
    }
    let plain = serde_json::to_vec(vault).map_err(|_| "无法序列化 API 密钥保险库")?;
    let cipher = protect(&plain, false)?;
    let mut bytes = SECRET_MAGIC_V2.to_vec();
    bytes.extend(cipher);

    let parent = path.parent().ok_or("API 密钥存储位置无效")?;
    std::fs::create_dir_all(parent).map_err(|_| "无法创建安全密钥存储目录")?;

    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let temporary = parent.join(format!("assistant-secret.{}.{seq}.tmp", std::process::id()));
    {
        let mut file =
            std::fs::File::create(&temporary).map_err(|_| "无法写入加密 API 密钥")?;
        if file.write_all(&bytes).is_err() || file.sync_all().is_err() {
            drop(file);
            let _ = std::fs::remove_file(&temporary);
            return Err("无法写入加密 API 密钥".into());
        }
    }
    for attempt in 0..6 {
        if std::fs::rename(&temporary, path).is_ok() {
            return Ok(());
        }
        if attempt < 5 {
            std::thread::sleep(Duration::from_millis(40));
        }
    }
    let _ = std::fs::remove_file(&temporary);
    Err("无法更新加密 API 密钥".into())
}

fn load_vault_from_path(path: &Path) -> Result<SavedKeyVaultV2, String> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(SavedKeyVaultV2::default()),
        Err(_) => return Err("无法读取已保存的 API 密钥".into()),
    };
    if bytes.len() > MAX_VAULT_FILE_BYTES {
        return Err("已保存的 API 密钥已损坏，请重新保存".into());
    }
    if bytes.starts_with(SECRET_MAGIC_V2) {
        let plain = protect(&bytes[SECRET_MAGIC_V2.len()..], true)?;
        let vault: SavedKeyVaultV2 =
            serde_json::from_slice(&plain).map_err(|_| "已保存的 API 密钥无效，请重新保存")?;
        for (profile, key) in &vault.entries {
            if (profile != LEGACY_PROFILE_ID && !valid_profile_id(profile)) || !valid_api_key(key) {
                return Err("已保存的 API 密钥无效，请重新保存".into());
            }
        }
        return Ok(vault);
    }
    if bytes.starts_with(SECRET_MAGIC_V1) {
        let plain = protect(&bytes[SECRET_MAGIC_V1.len()..], true)?;
        let record: SavedKeyRecordV1 =
            serde_json::from_slice(&plain).map_err(|_| "已保存的 API 密钥无效，请重新保存")?;
        if !valid_api_key(&record.key) {
            return Err("已保存的 API 密钥无效，请重新保存".into());
        }
        let mut vault = SavedKeyVaultV2::default();
        vault
            .entries
            .insert(LEGACY_PROFILE_ID.to_string(), record.key);
        return Ok(vault);
    }
    Err("已保存的 API 密钥已损坏，请重新保存".into())
}

pub fn save_profile_key_to_path(
    path: &Path,
    profile_id: &str,
    raw_key: &str,
) -> Result<(), String> {
    let profile = profile_id.trim();
    if !valid_profile_id(profile) {
        return Err("无效的服务商配置 ID".into());
    }
    let key = raw_key.trim();
    if !valid_api_key(key) {
        return Err("API 密钥无效（为空、过长或包含非法控制字符）".into());
    }
    let _guard = VAULT_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut vault = load_vault_from_path(path)?;
    vault.entries.insert(profile.to_string(), key.to_string());
    if profile == "default" {
        vault.entries.remove(LEGACY_PROFILE_ID);
    }
    write_vault_to_path(path, &vault)
}

pub fn load_profile_key_from_path(
    path: &Path,
    profile_id: Option<&str>,
) -> Result<Option<String>, String> {
    let _guard = VAULT_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let vault = load_vault_from_path(path)?;
    match profile_id {
        Some(id) => {
            let trimmed = id.trim();
            if let Some(found) = vault.entries.get(trimmed) {
                return Ok(Some(found.clone()));
            }
            if trimmed == LEGACY_PROFILE_ID || trimmed == "default" {
                return Ok(vault.entries.get(LEGACY_PROFILE_ID).cloned());
            }
            Ok(None)
        }
        None => {
            if let Some(found) = vault.entries.get("default") {
                return Ok(Some(found.clone()));
            }
            if let Some(found) = vault.entries.get(LEGACY_PROFILE_ID) {
                return Ok(Some(found.clone()));
            }
            if vault.entries.len() == 1 {
                return Ok(vault.entries.values().next().cloned());
            }
            Ok(None)
        }
    }
}

pub fn clear_profile_key_at_path(path: &Path, profile_id: &str) -> Result<(), String> {
    let profile = profile_id.trim();
    if !valid_profile_id(profile) {
        return Err("无效的服务商配置 ID".into());
    }
    let _guard = VAULT_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut vault = load_vault_from_path(path)?;
    let removed_named = vault.entries.remove(profile).is_some();
    let removed_legacy = if profile == "default" {
        vault.entries.remove(LEGACY_PROFILE_ID).is_some()
    } else {
        false
    };
    if !removed_named && !removed_legacy {
        return Ok(());
    }
    write_vault_to_path(path, &vault)
}

pub fn list_saved_key_profiles_at_path(path: &Path) -> Result<Vec<String>, String> {
    let _guard = VAULT_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let vault = load_vault_from_path(path)?;
    Ok(vault.entries.keys().cloned().collect())
}

pub fn migrate_legacy_key_at_path(path: &Path, target_profile_id: &str) -> Result<bool, String> {
    let target = target_profile_id.trim();
    if !valid_profile_id(target) {
        return Err("无效的服务商配置 ID".into());
    }
    let _guard = VAULT_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut vault = load_vault_from_path(path)?;
    let Some(legacy_key) = vault.entries.remove(LEGACY_PROFILE_ID) else {
        return Ok(false);
    };
    vault.entries.entry(target.to_string()).or_insert(legacy_key);
    write_vault_to_path(path, &vault)?;
    Ok(true)
}

pub fn save_key_to_path(path: &Path, raw_key: &str) -> Result<(), String> {
    save_profile_key_to_path(path, "default", raw_key)
}

pub fn load_key_from_path(path: &Path) -> Result<Option<String>, String> {
    load_profile_key_from_path(path, None)
}

pub fn has_key_at_path(path: &Path) -> bool {
    load_vault_from_path(path)
        .map(|v| !v.entries.is_empty())
        .unwrap_or(false)
}

pub fn clear_key_at_path(path: &Path) -> Result<(), String> {
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err("无法清除已保存的 API 密钥，请检查文件权限".into()),
    }
}

#[cfg(windows)]
fn protect(bytes: &[u8], decrypt: bool) -> Result<Vec<u8>, String> {
    #[repr(C)]
    struct Blob {
        len: u32,
        bytes: *mut u8,
    }
    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(
            input: *const Blob,
            description: *const u16,
            entropy: *const Blob,
            reserved: *mut std::ffi::c_void,
            prompt: *mut std::ffi::c_void,
            flags: u32,
            output: *mut Blob,
        ) -> i32;
        fn CryptUnprotectData(
            input: *const Blob,
            description: *mut *mut u16,
            entropy: *const Blob,
            reserved: *mut std::ffi::c_void,
            prompt: *mut std::ffi::c_void,
            flags: u32,
            output: *mut Blob,
        ) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(value: *mut std::ffi::c_void) -> *mut std::ffi::c_void;
    }
    let input = Blob {
        len: bytes.len() as u32,
        bytes: bytes.as_ptr() as *mut u8,
    };
    let mut output = Blob {
        len: 0,
        bytes: std::ptr::null_mut(),
    };
    let success = unsafe {
        if decrypt {
            CryptUnprotectData(
                &input,
                std::ptr::null_mut(),
                std::ptr::null(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                1,
                &mut output,
            )
        } else {
            CryptProtectData(
                &input,
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                1,
                &mut output,
            )
        }
    };
    if success == 0 {
        return Err("Windows 无法加密或解密此 API 密钥，请在当前用户下重新保存".into());
    }
    let result = unsafe { std::slice::from_raw_parts(output.bytes, output.len as usize).to_vec() };
    unsafe {
        LocalFree(output.bytes.cast());
    }
    Ok(result)
}

#[cfg(not(windows))]
fn protect(_: &[u8], _: bool) -> Result<Vec<u8>, String> {
    Err("当前平台尚未配置安全 API 密钥存储".into())
}

fn is_loopback_host(url: &reqwest::Url) -> bool {
    match url.host_str() {
        Some(host) => {
            host.eq_ignore_ascii_case("localhost")
                || host == "127.0.0.1"
                || host == "::1"
                || host == "[::1]"
        }
        None => false,
    }
}

pub fn validate_assistant_url(raw: &str) -> Result<reqwest::Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_URL_BYTES {
        return Err("请求地址为空或过长".into());
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| "请求地址格式无效".to_string())?;
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("请求地址不允许包含内嵌凭据".into());
    }
    if parsed.host().is_none() {
        return Err("请求地址缺少有效主机名".into());
    }
    match parsed.scheme() {
        "https" => Ok(parsed),
        "http" if is_loopback_host(&parsed) => Ok(parsed),
        "http" => Err(
            "安全限制：仅本地回环地址（127.0.0.1 / localhost / ::1）允许使用明文 HTTP，远程服务必须使用 HTTPS"
                .into(),
        ),
        _ => Err("安全限制：仅支持 HTTPS（或本地回环 HTTP）协议".into()),
    }
}

fn validate_method(raw: &str) -> Result<reqwest::Method, String> {
    match raw.trim().to_ascii_uppercase().as_str() {
        "GET" => Ok(reqwest::Method::GET),
        "POST" => Ok(reqwest::Method::POST),
        _ => Err("仅支持 GET 与 POST 请求方法".into()),
    }
}

fn is_hop_by_hop_header(name_lower: &str) -> bool {
    matches!(
        name_lower,
        "host" | "content-length" | "connection" | "transfer-encoding" | "accept-encoding"
    )
}

fn contains_any_sentinel_marker(text: &str) -> bool {
    text.contains(SAVED_KEY_SENTINEL) || text.contains(SAVED_KEY_PREFIX)
}

/// Finds a sentinel token inside `text`, returning `(full_sentinel, Option<profile_id>)`.
/// Returns `Err` if a malformed scoped sentinel is found.
fn find_sentinel_in_str(text: &str) -> Result<Option<(String, Option<String>)>, String> {
    if text.contains(SAVED_KEY_SENTINEL) {
        return Ok(Some((SAVED_KEY_SENTINEL.to_string(), None)));
    }
    if let Some(start) = text.find(SAVED_KEY_PREFIX) {
        let after_prefix = &text[start + SAVED_KEY_PREFIX.len()..];
        let Some(end_offset) = after_prefix.find(SAVED_KEY_SUFFIX) else {
            return Err("API 密钥占位符格式无效".into());
        };
        let profile_id = &after_prefix[..end_offset];
        if !valid_profile_id(profile_id) {
            return Err("API 密钥占位符包含无效的服务商 ID".into());
        }
        let full = format!("{SAVED_KEY_PREFIX}{profile_id}{SAVED_KEY_SUFFIX}");
        return Ok(Some((full, Some(profile_id.to_string()))));
    }
    Ok(None)
}

fn sanitize_error(message: &str, key_value: Option<&str>) -> String {
    let Some(key_value) = key_value else {
        return message.to_string();
    };
    if key_value.is_empty() {
        return message.to_string();
    }
    let mut scrubbed = message.replace(key_value, "[REDACTED]");
    // Also scrub both RFC 3986 percent-encoding and application/x-www-form-urlencoded forms.
    let mut rfc3986 = String::with_capacity(key_value.len());
    let mut form_encoded = String::with_capacity(key_value.len());
    for byte in key_value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            rfc3986.push(byte as char);
        } else {
            use std::fmt::Write as _;
            let _ = write!(rfc3986, "%{byte:02X}");
        }
        if byte == b' ' {
            form_encoded.push('+');
        } else if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'*') {
            form_encoded.push(byte as char);
        } else {
            use std::fmt::Write as _;
            let _ = write!(form_encoded, "%{byte:02X}");
        }
    }
    for encoded in [&rfc3986, &form_encoded] {
        if !encoded.is_empty() && encoded.as_str() != key_value {
            scrubbed = scrubbed.replace(encoded.as_str(), "[REDACTED]");
        }
    }
    scrubbed
}

fn prepare_request(
    request: &AssistantHttpRequest,
    load_key: impl FnOnce(Option<&str>) -> Result<Option<String>, String>,
) -> Result<PreparedRequest, String> {
    let method = validate_method(&request.method)?;
    let mut url = validate_assistant_url(&request.url)?;

    if let Some(body) = &request.body {
        if body.len() > MAX_BODY_BYTES {
            return Err("请求体超过大小限制".into());
        }
    }

    // Disallow sentinel in non-query parts of the URL (host, path, fragment).
    if contains_any_sentinel_marker(url.path())
        || url.host_str().is_some_and(contains_any_sentinel_marker)
        || url.fragment().is_some_and(contains_any_sentinel_marker)
    {
        return Err("API 密钥占位符仅允许出现在请求头或查询参数中".into());
    }

    let mut sentinel_match: Option<(String, Option<String>)> = None;
    for (k, v) in url.query_pairs() {
        if let Some(found) = find_sentinel_in_str(&k)? {
            sentinel_match = Some(found);
            break;
        }
        if let Some(found) = find_sentinel_in_str(&v)? {
            sentinel_match = Some(found);
            break;
        }
    }
    if sentinel_match.is_none() {
        for v in request.headers.values() {
            if let Some(found) = find_sentinel_in_str(v)? {
                sentinel_match = Some(found);
                break;
            }
        }
    }

    let loaded_key = if let Some((_, ref profile_id)) = sentinel_match {
        let Some(found) = load_key(profile_id.as_deref())? else {
            return Err("尚未为当前服务商保存 API 密钥，请在 AI 助手设置中输入并保存 API 密钥".into());
        };
        Some(found)
    } else {
        None
    };

    if let (Some((ref full_sentinel, _)), Some(ref key_val)) = (&sentinel_match, &loaded_key) {
        let has_query_sentinel = url
            .query_pairs()
            .any(|(k, v)| k.contains(full_sentinel.as_str()) || v.contains(full_sentinel.as_str()));
        if has_query_sentinel {
            let pairs: Vec<(String, String)> = url
                .query_pairs()
                .map(|(k, v)| {
                    (
                        k.replace(full_sentinel.as_str(), key_val),
                        v.replace(full_sentinel.as_str(), key_val),
                    )
                })
                .collect();
            url.query_pairs_mut().clear().extend_pairs(pairs);
        }
    }

    let mut headers = Vec::with_capacity(request.headers.len());
    for (name, value) in &request.headers {
        let trimmed_name = name.trim();
        if trimmed_name.is_empty() {
            continue;
        }
        let lower = trimmed_name.to_ascii_lowercase();
        if is_hop_by_hop_header(&lower) {
            continue;
        }
        let resolved_value =
            if let (Some((ref full_sentinel, _)), Some(ref key_val)) = (&sentinel_match, &loaded_key) {
                value.replace(full_sentinel.as_str(), key_val)
            } else {
                value.clone()
            };
        // Validate header syntax without echoing the key on error.
        reqwest::header::HeaderName::from_bytes(trimmed_name.as_bytes())
            .map_err(|_| format!("无效请求头名称：{trimmed_name}"))?;
        reqwest::header::HeaderValue::from_str(&resolved_value)
            .map_err(|_| format!("请求头 {trimmed_name} 包含无效字符"))?;
        headers.push((trimmed_name.to_string(), resolved_value));
    }

    let explicit_timeout_ms = request
        .timeout_ms
        .map(|ms| ms.clamp(MIN_TIMEOUT_MS, MAX_TIMEOUT_MS));
    let timeout_ms = explicit_timeout_ms.unwrap_or(DEFAULT_TIMEOUT_MS);

    Ok(PreparedRequest {
        url,
        method,
        headers,
        body: request.body.clone(),
        timeout_ms,
        explicit_timeout_ms,
        key_for_redaction: loaded_key,
    })
}

fn collect_response_headers(headers: &reqwest::header::HeaderMap) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    for (name, value) in headers {
        let key = name.as_str().to_ascii_lowercase();
        if let Ok(val_str) = value.to_str() {
            out.entry(key)
                .and_modify(|existing: &mut String| {
                    existing.push_str(", ");
                    existing.push_str(val_str);
                })
                .or_insert_with(|| val_str.to_string());
        }
    }
    out
}

fn execute_prepared(prepared: PreparedRequest) -> Result<AssistantHttpResponse, String> {
    let key_ref = prepared.key_for_redaction.as_deref();
    // Intentionally respects Windows system proxy settings.
    // Disable automatic redirects to prevent SSRF bypasses and cross-host API key header leaks.
    let client = reqwest::blocking::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_millis(prepared.timeout_ms))
        .build()
        .map_err(|e| sanitize_error(&format!("无法初始化 HTTP 客户端：{}", e.without_url()), key_ref))?;

    let mut builder = client.request(prepared.method, prepared.url);
    for (name, value) in &prepared.headers {
        builder = builder.header(name.as_str(), value.as_str());
    }
    if let Some(body) = prepared.body {
        builder = builder.body(body);
    }

    let response = builder
        .send()
        .map_err(|e| sanitize_error(&format!("AI 服务请求失败：{}", e.without_url()), key_ref))?;

    let status = response.status().as_u16();
    let headers = collect_response_headers(response.headers());

    let mut limited = response.take((MAX_RESPONSE_BYTES + 1) as u64);
    let mut buf = Vec::new();
    limited
        .read_to_end(&mut buf)
        .map_err(|e| sanitize_error(&format!("读取 AI 服务响应失败：{e}"), key_ref))?;
    if buf.len() > MAX_RESPONSE_BYTES {
        return Err("AI 服务响应体过大".into());
    }
    let body = String::from_utf8_lossy(&buf).into_owned();

    Ok(AssistantHttpResponse {
        status,
        headers,
        body,
    })
}

async fn execute_prepared_stream(
    client: reqwest::Client,
    prepared: PreparedRequest,
    mut emit: impl FnMut(AssistantStreamEvent) -> bool,
) {
    let key_ref = prepared.key_for_redaction.as_deref();
    let mut builder = client.request(prepared.method, prepared.url);
    if let Some(explicit_ms) = prepared.explicit_timeout_ms {
        builder = builder.timeout(Duration::from_millis(explicit_ms));
    }
    let started_at = std::time::Instant::now();
    let max_stream_wall = Duration::from_secs(600);
    for (name, value) in &prepared.headers {
        builder = builder.header(name.as_str(), value.as_str());
    }
    if let Some(body) = prepared.body {
        builder = builder.body(body);
    }

    let mut response = match builder.send().await {
        Ok(resp) => resp,
        Err(e) => {
            let msg = sanitize_error(&format!("AI 服务请求失败：{}", e.without_url()), key_ref);
            let _ = emit(AssistantStreamEvent::Error { message: msg });
            return;
        }
    };

    let status = response.status().as_u16();
    let headers = collect_response_headers(response.headers());
    if !emit(AssistantStreamEvent::Headers { status, headers }) {
        return;
    }

    let mut total_bytes: usize = 0;
    loop {
        if started_at.elapsed() > max_stream_wall {
            let _ = emit(AssistantStreamEvent::Error {
                message: "AI 服务流式响应超过最长持续时间限制".into(),
            });
            return;
        }
        match response.chunk().await {
            Ok(Some(chunk)) => {
                total_bytes = total_bytes.saturating_add(chunk.len());
                if total_bytes > MAX_STREAM_BYTES {
                    let _ = emit(AssistantStreamEvent::Error {
                        message: "AI 服务流式响应体超过大小限制".into(),
                    });
                    return;
                }
                if !chunk.is_empty() {
                    let encoded = base64::engine::general_purpose::STANDARD.encode(&chunk);
                    if !emit(AssistantStreamEvent::Chunk {
                        data_base64: encoded,
                    }) {
                        return;
                    }
                }
            }
            Ok(None) => {
                let _ = emit(AssistantStreamEvent::End);
                return;
            }
            Err(e) => {
                let msg = sanitize_error(&format!("读取 AI 流式响应失败：{}", e.without_url()), key_ref);
                let _ = emit(AssistantStreamEvent::Error { message: msg });
                return;
            }
        }
    }
}

#[tauri::command]
pub fn assistant_save_api_key(key: String, app: tauri::AppHandle) -> Result<(), String> {
    let path = app_secret_path(&app)?;
    save_key_to_path(&path, &key)
}

#[tauri::command]
pub fn assistant_has_api_key(app: tauri::AppHandle) -> Result<bool, String> {
    let path = app_secret_path(&app)?;
    Ok(has_key_at_path(&path))
}

#[tauri::command]
pub fn assistant_clear_api_key(app: tauri::AppHandle) -> Result<(), String> {
    let path = app_secret_path(&app)?;
    clear_key_at_path(&path)
}

#[tauri::command]
pub fn assistant_save_profile_key(
    profile_id: String,
    key: String,
    app: tauri::AppHandle,
) -> Result<(), String> {
    let path = app_secret_path(&app)?;
    save_profile_key_to_path(&path, &profile_id, &key)
}

#[tauri::command]
pub fn assistant_clear_profile_key(
    profile_id: String,
    app: tauri::AppHandle,
) -> Result<(), String> {
    let path = app_secret_path(&app)?;
    clear_profile_key_at_path(&path, &profile_id)
}

#[tauri::command]
pub fn assistant_list_saved_key_profiles(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    let path = app_secret_path(&app)?;
    list_saved_key_profiles_at_path(&path)
}

#[tauri::command]
pub fn assistant_migrate_legacy_key(
    profile_id: String,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    let path = app_secret_path(&app)?;
    migrate_legacy_key_at_path(&path, &profile_id)
}

#[tauri::command]
pub async fn assistant_http_request(
    request: AssistantHttpRequest,
    app: tauri::AppHandle,
) -> Result<AssistantHttpResponse, String> {
    let path = app_secret_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let prepared = prepare_request(&request, |profile| load_profile_key_from_path(&path, profile))?;
        execute_prepared(prepared)
    })
    .await
    .map_err(|_| "AI 请求任务意外终止".to_string())?
}

#[tauri::command]
pub async fn assistant_http_stream(
    request_id: String,
    request: AssistantHttpRequest,
    on_event: Channel<AssistantStreamEvent>,
    state: tauri::State<'_, AssistantProxyState>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    if !valid_request_id(&request_id) {
        return Err("无效的流式请求 ID".into());
    }
    let path = app_secret_path(&app)?;
    let prepared = prepare_request(&request, |profile| {
        load_profile_key_from_path(&path, profile)
    })?;

    let client = state.client.clone();
    let inflight = Arc::clone(&state.inflight);
    let generation = INFLIGHT_GEN.fetch_add(1, Ordering::Relaxed);
    let id_for_task = request_id.clone();

    // Hold the inflight lock across stale cancellation + spawn + insert so a fast-completing
    // task cannot race InflightGuard::drop before map insertion.
    let mut map = state
        .inflight
        .lock()
        .map_err(|_| "流式请求注册表锁错误".to_string())?;
    if let Some((_, old_handle)) = map.remove(&request_id) {
        old_handle.abort();
    }
    let handle = tauri::async_runtime::spawn(async move {
        let _guard = InflightGuard {
            inflight,
            request_id: id_for_task,
            generation,
        };
        execute_prepared_stream(client, prepared, |evt| on_event.send(evt).is_ok()).await;
    });
    map.insert(request_id, (generation, handle));
    Ok(())
}

#[tauri::command]
pub fn assistant_http_cancel(
    request_id: String,
    state: tauri::State<'_, AssistantProxyState>,
) -> Result<bool, String> {
    if !valid_request_id(&request_id) {
        return Ok(false);
    }
    Ok(state.cancel(&request_id))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn url_validation_allows_https_and_loopback_http_only() {
        for ok_url in [
            "https://api.openai.com/v1/chat/completions",
            "https://api.deepseek.com/v1/chat/completions",
            "https://api.anthropic.com/v1/messages",
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=__TENNO_SAVED_KEY__",
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?key=__TENNO_SAVED_KEY:google__&alt=sse",
            "http://127.0.0.1:11434/v1/chat/completions",
            "http://localhost:1234/v1/models",
            "http://[::1]:11434/v1/chat/completions",
        ] {
            assert!(
                validate_assistant_url(ok_url).is_ok(),
                "expected allowed URL: {ok_url}"
            );
        }

        for bad_url in [
            "",
            "   ",
            "not-a-url",
            "http://example.com/v1/chat/completions",
            "http://api.openai.com/v1/chat/completions",
            "http://192.168.1.50:11434/v1/models",
            "file:///C:/Windows/System32/drivers/etc/hosts",
            "ftp://example.com/model",
            "https://user:pass@api.openai.com/v1/chat/completions",
            "javascript:alert(1)",
        ] {
            assert!(
                validate_assistant_url(bad_url).is_err(),
                "expected rejected URL: {bad_url}"
            );
        }
    }

    #[test]
    fn method_validation_only_allows_get_and_post() {
        assert_eq!(validate_method("POST").unwrap(), reqwest::Method::POST);
        assert_eq!(validate_method("get").unwrap(), reqwest::Method::GET);
        for bad in ["PUT", "DELETE", "PATCH", "HEAD", "OPTIONS", ""] {
            assert!(
                validate_method(bad).is_err(),
                "expected rejected method: {bad}"
            );
        }
    }

    #[test]
    fn sentinel_substitution_supports_legacy_and_scoped_profiles() {
        const SECRET: &str = "sk-test-super-secret-value-9988";
        let mut headers = BTreeMap::new();
        headers.insert(
            "Authorization".to_string(),
            "Bearer __TENNO_SAVED_KEY:deepseek__".to_string(),
        );
        headers.insert("Host".to_string(), "evil.example".to_string());

        let req = AssistantHttpRequest {
            url: "https://api.deepseek.com/v1/chat/completions".to_string(),
            method: "POST".to_string(),
            headers,
            body: Some("{\"stream\":true}".to_string()),
            timeout_ms: Some(15_000),
        };

        let mut requested_profile = None;
        let prepared = prepare_request(&req, |profile| {
            requested_profile = profile.map(str::to_string);
            Ok(Some(SECRET.to_string()))
        })
        .unwrap();
        assert_eq!(requested_profile.as_deref(), Some("deepseek"));
        assert_eq!(prepared.timeout_ms, 15_000);
        assert!(!prepared
            .headers
            .iter()
            .any(|(k, _)| k.eq_ignore_ascii_case("host")));
        assert_eq!(
            prepared
                .headers
                .iter()
                .find(|(k, _)| k == "Authorization")
                .map(|(_, v)| v.as_str()),
            Some("Bearer sk-test-super-secret-value-9988")
        );

        let sanitized = sanitize_error(
            &format!("request failed for https://example.com?key={SECRET}"),
            Some(SECRET),
        );
        assert!(!sanitized.contains(SECRET));
        assert!(sanitized.contains("[REDACTED]"));
    }

    #[test]
    fn sentinel_errors_cleanly_when_missing_key_or_in_path() {
        let mut headers = BTreeMap::new();
        headers.insert(
            "Authorization".into(),
            format!("Bearer {SAVED_KEY_SENTINEL}"),
        );
        let req = AssistantHttpRequest {
            url: "https://api.deepseek.com/v1/chat/completions".into(),
            method: "POST".into(),
            headers,
            body: None,
            timeout_ms: None,
        };
        let err = prepare_request(&req, |_| Ok(None)).err().unwrap();
        assert!(err.contains("API 密钥"));

        let path_req = AssistantHttpRequest {
            url: format!("https://api.deepseek.com/{SAVED_KEY_PREFIX}deepseek{SAVED_KEY_SUFFIX}/v1"),
            method: "GET".into(),
            headers: BTreeMap::new(),
            body: None,
            timeout_ms: None,
        };
        assert!(prepare_request(&path_req, |_| Ok(Some("sk-abc".into()))).is_err());
    }

    #[test]
    fn local_request_without_sentinel_does_not_require_saved_key() {
        let req = AssistantHttpRequest {
            url: "http://127.0.0.1:11434/v1/chat/completions".into(),
            method: "POST".into(),
            headers: BTreeMap::new(),
            body: Some("{}".into()),
            timeout_ms: None,
        };
        let prepared = prepare_request(&req, |_| {
            panic!("should not load saved key when sentinel is absent")
        })
        .unwrap();
        assert_eq!(prepared.timeout_ms, DEFAULT_TIMEOUT_MS);
        assert!(prepared.key_for_redaction.is_none());
    }

    #[cfg(windows)]
    #[test]
    fn dpapi_v2_multi_profile_isolation_and_v1_migration() {
        let directory = std::env::temp_dir().join(format!(
            "tennoledger-assistant-vault-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let file = secret_path(&directory);
        std::fs::create_dir_all(&directory).unwrap();

        // Simulate legacy TLAI1 file on disk and verify seamless migration.
        let legacy_plain = serde_json::to_vec(&SavedKeyRecordV1 {
            key: "sk-legacy-deepseek-2026".into(),
        })
        .unwrap();
        let mut legacy_bytes = SECRET_MAGIC_V1.to_vec();
        legacy_bytes.extend(protect(&legacy_plain, false).unwrap());
        std::fs::write(&file, &legacy_bytes).unwrap();

        assert_eq!(
            list_saved_key_profiles_at_path(&file).unwrap(),
            vec![LEGACY_PROFILE_ID.to_string()]
        );
        assert!(migrate_legacy_key_at_path(&file, "deepseek").unwrap());
        assert!(!migrate_legacy_key_at_path(&file, "deepseek").unwrap());
        assert_eq!(
            load_profile_key_from_path(&file, Some("deepseek"))
                .unwrap()
                .as_deref(),
            Some("sk-legacy-deepseek-2026")
        );
        // Must never cross-leak deepseek key to openai profile.
        assert!(load_profile_key_from_path(&file, Some("openai"))
            .unwrap()
            .is_none());

        // Save second independent profile key.
        save_profile_key_to_path(&file, "openai", "sk-openai-isolated-key").unwrap();
        let disk_bytes = std::fs::read(&file).unwrap();
        assert!(disk_bytes.starts_with(SECRET_MAGIC_V2));
        assert!(!disk_bytes
            .windows("sk-openai-isolated-key".len())
            .any(|w| w == b"sk-openai-isolated-key"));

        assert_eq!(
            list_saved_key_profiles_at_path(&file).unwrap(),
            vec!["deepseek".to_string(), "openai".to_string()]
        );
        assert_eq!(
            load_profile_key_from_path(&file, Some("openai"))
                .unwrap()
                .as_deref(),
            Some("sk-openai-isolated-key")
        );

        // Clearing one profile leaves the other intact.
        clear_profile_key_at_path(&file, "deepseek").unwrap();
        assert!(load_profile_key_from_path(&file, Some("deepseek"))
            .unwrap()
            .is_none());
        assert_eq!(
            load_profile_key_from_path(&file, Some("openai"))
                .unwrap()
                .as_deref(),
            Some("sk-openai-isolated-key")
        );

        clear_profile_key_at_path(&file, "openai").unwrap();
        assert!(!has_key_at_path(&file));
        let _ = std::fs::remove_dir_all(&directory);
    }

    #[test]
    fn async_stream_preserves_split_multibyte_utf8_chunks() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();

        let payload = "data: {\"text\":\"指挥官，奥迪斯流式传输正常！\"}\n\ndata: [DONE]\n\n";
        let payload_bytes = payload.as_bytes().to_vec();
        let split_at = payload.find('指').unwrap() + 1; // intentionally cut inside a 3-byte UTF-8 char

        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut req_buf = [0u8; 1024];
            let _ = stream.read(&mut req_buf);
            let header = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n";
            stream.write_all(header.as_bytes()).unwrap();
            let part1 = &payload_bytes[..split_at];
            let part2 = &payload_bytes[split_at..];
            write!(stream, "{:x}\r\n", part1.len()).unwrap();
            stream.write_all(part1).unwrap();
            stream.write_all(b"\r\n").unwrap();
            stream.flush().unwrap();
            std::thread::sleep(Duration::from_millis(20));
            write!(stream, "{:x}\r\n", part2.len()).unwrap();
            stream.write_all(part2).unwrap();
            stream.write_all(b"\r\n0\r\n\r\n").unwrap();
            stream.flush().unwrap();
        });

        let req = AssistantHttpRequest {
            url: format!("http://{addr}/v1/chat/completions"),
            method: "POST".into(),
            headers: BTreeMap::new(),
            body: Some("{}".into()),
            timeout_ms: Some(10_000),
        };
        let prepared = prepare_request(&req, |_| Ok(None)).unwrap();

        let rt = tauri::async_runtime::handle();
        let events = rt.block_on(async move {
            let client = reqwest::Client::builder()
                .no_proxy()
                .connect_timeout(Duration::from_secs(5))
                .build()
                .unwrap();
            let mut collected = Vec::new();
            execute_prepared_stream(client, prepared, |evt| {
                collected.push(evt);
                true
            })
            .await;
            collected
        });

        server.join().unwrap();

        assert!(matches!(
            events.first(),
            Some(AssistantStreamEvent::Headers { status: 200, .. })
        ));
        assert!(matches!(events.last(), Some(AssistantStreamEvent::End)));

        let mut reconstructed = Vec::new();
        for evt in &events {
            if let AssistantStreamEvent::Chunk { data_base64 } = evt {
                reconstructed.extend(
                    base64::engine::general_purpose::STANDARD
                        .decode(data_base64)
                        .unwrap(),
                );
            }
        }
        assert_eq!(String::from_utf8(reconstructed).unwrap(), payload);
    }
}
