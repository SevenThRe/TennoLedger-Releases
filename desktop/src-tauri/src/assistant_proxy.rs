//! CORS-free outbound HTTP proxy and current-user DPAPI API-key store for the built-in AI assistant.
//! Decrypted API keys never return to the webview; JS references them via `SAVED_KEY_SENTINEL`.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tauri::Manager;

pub const SAVED_KEY_SENTINEL: &str = "__TENNO_SAVED_KEY__";

const SECRET_MAGIC: &[u8; 5] = b"TLAI1";
const SECRET_FILE_NAME: &str = "assistant-secret.dpapi";
const MAX_KEY_BYTES: usize = 8192;
const MAX_URL_BYTES: usize = 8192;
const MAX_BODY_BYTES: usize = 8 * 1024 * 1024;
const MAX_RESPONSE_BYTES: usize = 12 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS: u64 = 90_000;
const MIN_TIMEOUT_MS: u64 = 5_000;
const MAX_TIMEOUT_MS: u64 = 180_000;

static TEMP_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct SavedKeyRecord {
    key: String,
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

struct PreparedRequest {
    url: reqwest::Url,
    method: reqwest::Method,
    headers: Vec<(String, String)>,
    body: Option<String>,
    timeout_ms: u64,
    secret_for_redaction: Option<String>,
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

pub fn save_key_to_path(path: &Path, raw_key: &str) -> Result<(), String> {
    let key = raw_key.trim();
    if !valid_api_key(key) {
        return Err("API 密钥无效（为空、过长或包含非法控制字符）".into());
    }
    let plain = serde_json::to_vec(&SavedKeyRecord {
        key: key.to_string(),
    })
    .map_err(|_| "无法序列化 API 密钥")?;
    let cipher = protect(&plain, false)?;
    let mut bytes = SECRET_MAGIC.to_vec();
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

pub fn load_key_from_path(path: &Path) -> Result<Option<String>, String> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("无法读取已保存的 API 密钥".into()),
    };
    if bytes.len() > 65536 || !bytes.starts_with(SECRET_MAGIC) {
        return Err("已保存的 API 密钥已损坏，请重新保存".into());
    }
    let plain = protect(&bytes[SECRET_MAGIC.len()..], true)?;
    let record: SavedKeyRecord =
        serde_json::from_slice(&plain).map_err(|_| "已保存的 API 密钥无效，请重新保存")?;
    if !valid_api_key(&record.key) {
        return Err("已保存的 API 密钥无效，请重新保存".into());
    }
    Ok(Some(record.key))
}

pub fn has_key_at_path(path: &Path) -> bool {
    load_key_from_path(path).ok().flatten().is_some()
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
        "http" => Err("安全限制：仅本地回环地址（127.0.0.1 / localhost / ::1）允许使用明文 HTTP，远程服务必须使用 HTTPS".into()),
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

fn sanitize_error(message: &str, secret: Option<&str>) -> String {
    let Some(secret) = secret else {
        return message.to_string();
    };
    if secret.is_empty() {
        return message.to_string();
    }
    let mut scrubbed = message.replace(secret, "[REDACTED]");
    // Also scrub percent-encoded representations that reqwest URL errors may contain.
    let mut encoded = String::with_capacity(secret.len());
    for byte in secret.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            encoded.push(byte as char);
        } else {
            use std::fmt::Write as _;
            let _ = write!(encoded, "%{byte:02X}");
        }
    }
    if !encoded.is_empty() && encoded != secret {
        scrubbed = scrubbed.replace(&encoded, "[REDACTED]");
    }
    scrubbed
}

fn prepare_request(
    request: &AssistantHttpRequest,
    load_key: impl FnOnce() -> Result<Option<String>, String>,
) -> Result<PreparedRequest, String> {
    let method = validate_method(&request.method)?;
    let mut url = validate_assistant_url(&request.url)?;

    if let Some(body) = &request.body {
        if body.len() > MAX_BODY_BYTES {
            return Err("请求体超过大小限制".into());
        }
    }

    // Disallow sentinel in non-query parts of the URL (host, path, fragment).
    if url.path().contains(SAVED_KEY_SENTINEL)
        || url.host_str().is_some_and(|h| h.contains(SAVED_KEY_SENTINEL))
        || url.fragment().is_some_and(|f| f.contains(SAVED_KEY_SENTINEL))
    {
        return Err("API 密钥占位符仅允许出现在请求头或查询参数中".into());
    }

    let query_uses_sentinel = url
        .query_pairs()
        .any(|(k, v)| k.contains(SAVED_KEY_SENTINEL) || v.contains(SAVED_KEY_SENTINEL));
    let header_uses_sentinel = request
        .headers
        .values()
        .any(|v| v.contains(SAVED_KEY_SENTINEL));

    let loaded_secret = if query_uses_sentinel || header_uses_sentinel {
        let Some(secret) = load_key()? else {
            return Err("尚未保存 API 密钥，请在 AI 助手设置中输入并保存 API 密钥".into());
        };
        Some(secret)
    } else {
        None
    };

    if query_uses_sentinel {
        let secret = loaded_secret.as_deref().unwrap_or_default();
        let pairs: Vec<(String, String)> = url
            .query_pairs()
            .map(|(k, v)| {
                (
                    k.replace(SAVED_KEY_SENTINEL, secret),
                    v.replace(SAVED_KEY_SENTINEL, secret),
                )
            })
            .collect();
        url.query_pairs_mut().clear().extend_pairs(pairs);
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
        let resolved_value = if let Some(secret) = loaded_secret.as_deref() {
            value.replace(SAVED_KEY_SENTINEL, secret)
        } else {
            value.clone()
        };
        // Validate header syntax without echoing the secret on error.
        reqwest::header::HeaderName::from_bytes(trimmed_name.as_bytes())
            .map_err(|_| format!("无效请求头名称：{trimmed_name}"))?;
        reqwest::header::HeaderValue::from_str(&resolved_value)
            .map_err(|_| format!("请求头 {trimmed_name} 包含无效字符"))?;
        headers.push((trimmed_name.to_string(), resolved_value));
    }

    let timeout_ms = request
        .timeout_ms
        .unwrap_or(DEFAULT_TIMEOUT_MS)
        .clamp(MIN_TIMEOUT_MS, MAX_TIMEOUT_MS);

    Ok(PreparedRequest {
        url,
        method,
        headers,
        body: request.body.clone(),
        timeout_ms,
        secret_for_redaction: loaded_secret,
    })
}

fn execute_prepared(prepared: PreparedRequest) -> Result<AssistantHttpResponse, String> {
    let secret = prepared.secret_for_redaction.as_deref();
    // Intentionally respects Windows system proxy settings.
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_millis(prepared.timeout_ms))
        .build()
        .map_err(|e| sanitize_error(&format!("无法初始化 HTTP 客户端：{e}"), secret))?;

    let mut builder = client.request(prepared.method, prepared.url);
    for (name, value) in &prepared.headers {
        builder = builder.header(name.as_str(), value.as_str());
    }
    if let Some(body) = prepared.body {
        builder = builder.body(body);
    }

    let response = builder
        .send()
        .map_err(|e| sanitize_error(&format!("AI 服务请求失败：{e}"), secret))?;

    let status = response.status().as_u16();
    let mut headers = BTreeMap::new();
    for (name, value) in response.headers() {
        let key = name.as_str().to_ascii_lowercase();
        if let Ok(val_str) = value.to_str() {
            headers
                .entry(key)
                .and_modify(|existing: &mut String| {
                    existing.push_str(", ");
                    existing.push_str(val_str);
                })
                .or_insert_with(|| val_str.to_string());
        }
    }

    let mut limited = response.take((MAX_RESPONSE_BYTES + 1) as u64);
    let mut buf = Vec::new();
    limited
        .read_to_end(&mut buf)
        .map_err(|e| sanitize_error(&format!("读取 AI 服务响应失败：{e}"), secret))?;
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
pub async fn assistant_http_request(
    request: AssistantHttpRequest,
    app: tauri::AppHandle,
) -> Result<AssistantHttpResponse, String> {
    let path = app_secret_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let prepared = prepare_request(&request, || load_key_from_path(&path))?;
        execute_prepared(prepared)
    })
    .await
    .map_err(|_| "AI 请求任务意外终止".to_string())?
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
            assert!(validate_method(bad).is_err(), "expected rejected method: {bad}");
        }
    }

    #[test]
    fn sentinel_substitution_injects_in_headers_and_query_and_redacts_errors() {
        const SECRET: &str = "sk-test-super-secret-value-9988";
        let mut headers = BTreeMap::new();
        headers.insert(
            "Authorization".to_string(),
            format!("Bearer {SAVED_KEY_SENTINEL}"),
        );
        headers.insert("x-api-key".to_string(), SAVED_KEY_SENTINEL.to_string());
        headers.insert("Host".to_string(), "evil.example".to_string());

        let req = AssistantHttpRequest {
            url: format!(
                "https://generativelanguage.googleapis.com/v1beta/models/gemini:generateContent?key={SAVED_KEY_SENTINEL}&alt=json"
            ),
            method: "POST".to_string(),
            headers,
            body: Some("{\"hello\":\"world\"}".to_string()),
            timeout_ms: Some(15_000),
        };

        let prepared = prepare_request(&req, || Ok(Some(SECRET.to_string()))).unwrap();
        assert_eq!(prepared.timeout_ms, 15_000);
        assert!(prepared.url.as_str().contains(SECRET));
        assert!(prepared.url.as_str().contains("alt=json"));
        assert!(!prepared.headers.iter().any(|(k, _)| k.eq_ignore_ascii_case("host")));
        assert_eq!(
            prepared
                .headers
                .iter()
                .find(|(k, _)| k == "Authorization")
                .map(|(_, v)| v.as_str()),
            Some("Bearer sk-test-super-secret-value-9988")
        );
        assert_eq!(
            prepared
                .headers
                .iter()
                .find(|(k, _)| k == "x-api-key")
                .map(|(_, v)| v.as_str()),
            Some(SECRET)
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
        headers.insert("Authorization".into(), format!("Bearer {SAVED_KEY_SENTINEL}"));
        let req = AssistantHttpRequest {
            url: "https://api.deepseek.com/v1/chat/completions".into(),
            method: "POST".into(),
            headers,
            body: None,
            timeout_ms: None,
        };
        let err = prepare_request(&req, || Ok(None)).err().unwrap();
        assert!(err.contains("API 密钥"));

        let path_req = AssistantHttpRequest {
            url: format!("https://api.deepseek.com/{SAVED_KEY_SENTINEL}/v1"),
            method: "GET".into(),
            headers: BTreeMap::new(),
            body: None,
            timeout_ms: None,
        };
        assert!(prepare_request(&path_req, || Ok(Some("sk-abc".into()))).is_err());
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
        let prepared = prepare_request(&req, || {
            panic!("should not load saved key when sentinel is absent")
        })
        .unwrap();
        assert_eq!(prepared.timeout_ms, DEFAULT_TIMEOUT_MS);
        assert!(prepared.secret_for_redaction.is_none());
    }

    #[cfg(windows)]
    #[test]
    fn dpapi_round_trip_save_load_and_clear() {
        const KEY: &str = "sk-tenno-dpapi-roundtrip-key-2026";
        let directory = std::env::temp_dir().join(format!(
            "tennoledger-assistant-key-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let file = secret_path(&directory);
        assert!(!has_key_at_path(&file));
        assert!(load_key_from_path(&file).unwrap().is_none());

        save_key_to_path(&file, KEY).unwrap();
        assert!(has_key_at_path(&file));

        // Verify ciphertext on disk does not contain plaintext key.
        let disk_bytes = std::fs::read(&file).unwrap();
        assert!(disk_bytes.starts_with(SECRET_MAGIC));
        assert!(!disk_bytes.windows(KEY.len()).any(|w| w == KEY.as_bytes()));

        assert_eq!(load_key_from_path(&file).unwrap().as_deref(), Some(KEY));

        clear_key_at_path(&file).unwrap();
        assert!(!has_key_at_path(&file));
        assert!(load_key_from_path(&file).unwrap().is_none());
        let _ = std::fs::remove_dir_all(&directory);
    }
}
