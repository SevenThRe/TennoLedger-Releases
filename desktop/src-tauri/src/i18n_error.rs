//! Structured, locale-independent backend error wire format (`ERR::<CODE>` or `ERR::<CODE>::<JSON>`).
//! Rust commands return stable machine-readable error codes rather than hardcoded Chinese prose;
//! the frontend maps codes to localized EN/ZH messages via `backendErrorModel.ts` / `errorModel.ts`.

use serde_json::Value;
use std::fmt::Display;

pub const PREFIX: &str = "ERR::";

/// Encode a parameterless backend error code: `ERR::<CODE>`.
pub fn code(error_code: &str) -> String {
    format!("{PREFIX}{error_code}")
}

/// Encode a backend error code with a single `{ "detail": ... }` parameter.
pub fn with_detail(error_code: &str, detail: impl Display) -> String {
    let payload = serde_json::json!({ "detail": detail.to_string() });
    format!("{PREFIX}{error_code}::{payload}")
}

/// Encode a backend error code with structured JSON parameters.
pub fn with_params(error_code: &str, params: Value) -> String {
    format!("{PREFIX}{error_code}::{params}")
}

/// Detect whether the current OS UI language is Chinese (primary LANGID == 0x04).
#[cfg(windows)]
#[allow(dead_code)]
pub fn is_os_zh() -> bool {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetUserDefaultUILanguage() -> u16;
    }
    let lang_id = unsafe { GetUserDefaultUILanguage() };
    (lang_id & 0x03ff) == 0x04
}

#[cfg(not(windows))]
#[allow(dead_code)]
pub fn is_os_zh() -> bool {
    false
}

fn parse_wire_token(raw: &str) -> Option<(&str, Option<Value>)> {
    let start = raw.find(PREFIX)?;
    let rest = &raw[start + PREFIX.len()..];
    let code_end = rest
        .find(|c: char| !(c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_'))
        .unwrap_or(rest.len());
    if code_end == 0 {
        return None;
    }
    let err_code = &rest[..code_end];
    let tail = &rest[code_end..];
    let params = if let Some(json_tail) = tail.strip_prefix("::") {
        serde_json::from_str::<Value>(json_tail.trim()).ok()
    } else {
        None
    };
    Some((err_code, params))
}

fn pre_webview_template(err_code: &str, zh: bool) -> Option<&'static str> {
    let pair = match err_code {
        "PORTABLE_SYMLINK_BLOCKED" => (
            "便携版路径包含符号链接或挂载点，已拒绝启动。",
            "Portable path contains a symlink or mount point; startup blocked.",
        ),
        "PORTABLE_MARKER_SYMLINK" => (
            "便携标记文件不能是符号链接：{name}",
            "Portable marker file must not be a symlink: {name}",
        ),
        "PORTABLE_MARKER_CHECK_FAILED" => (
            "无法检查便携标记文件 {name}：{detail}",
            "Failed to inspect portable marker file {name}: {detail}",
        ),
        "PORTABLE_DATA_DIR_INVALID" => (
            "便携版数据目录（data）不能是文件或符号链接。",
            "Portable data directory must not be a file or symlink.",
        ),
        "PORTABLE_DATA_DIR_UNWRITABLE" => (
            "便携版数据目录不可写，请将程序解压到具有写入权限的文件夹。",
            "Portable data directory is not writable. Extract the app to a writable folder.",
        ),
        "PORTABLE_EXE_PATH_FAILED" => (
            "无法获取程序路径：{detail}",
            "Failed to locate executable path: {detail}",
        ),
        "PORTABLE_EXE_DIR_MISSING" => (
            "无法定位程序所在目录。",
            "Unable to locate executable directory.",
        ),
        "INC_UPDATE_ROLLED_BACK" => (
            "上次更新失败，已恢复旧版。可以继续使用并导出诊断信息。",
            "The previous update failed and was rolled back. You may continue using the app and export diagnostics.",
        ),
        "INC_UPDATE_STARTUP_TIMEOUT" => (
            "更新启动超时，正在恢复旧版。",
            "Update startup timed out; rolling back to the previous version.",
        ),
        "INC_UPDATE_TOKEN_INVALID" => (
            "更新启动标记无效。",
            "Invalid update launch token.",
        ),
        "INC_UPDATE_INSTALL_DIR_INVALID" => (
            "安装路径无效。",
            "Invalid installation directory.",
        ),
        "INC_UPDATE_PATH_SYMLINK" => (
            "更新路径包含符号链接，已拒绝继续。",
            "Update path contains a symlink; operation blocked.",
        ),
        "INC_UPDATE_STATE_WRITE_FAILED" => (
            "更新状态文件写入失败。",
            "Failed to write update state file.",
        ),
        "INC_UPDATE_ACK_LOCK_BUSY" => (
            "更新确认锁繁忙：{detail}",
            "Update acknowledgement lock is busy: {detail}",
        ),
        "SINGLE_INSTANCE_LOCK_FAILED" => (
            "单实例互斥锁初始化失败。",
            "Failed to initialize single-instance lock.",
        ),
        "APP_DATA_DIR_UNAVAILABLE" => (
            "无法定位应用数据目录。",
            "Unable to locate application data directory.",
        ),
        "APP_DATA_DIR_IS_LINK" => (
            "应用数据目录不能是符号链接。",
            "Application data directory must not be a symlink.",
        ),
        "APP_DATA_DIR_CREATE_FAILED" => (
            "无法创建应用数据目录。",
            "Failed to create application data directory.",
        ),
        "ORDIS_MODEL_DOWNLOAD_IN_PROGRESS" => (
            "多语言语义模型正在下载中，请稍候。",
            "Multilingual embedding model download is already in progress.",
        ),
        "ORDIS_MODEL_URL_INVALID" => (
            "模型下载地址无效（远程地址必须使用 HTTPS）。",
            "Invalid model download URL (remote endpoints must use HTTPS).",
        ),
        "ORDIS_MODEL_MIRROR_INVALID" => (
            "不支持的模型镜像源。",
            "Unsupported model download mirror.",
        ),
        "ORDIS_MODEL_DOWNLOAD_FAILED" => (
            "下载多语言语义模型失败：{detail}",
            "Failed to download multilingual embedding model: {detail}",
        ),
        "ORDIS_MODEL_TOO_LARGE" => (
            "模型文件体积超出安全上限（600 MB）。",
            "Model package exceeds maximum allowed size (600 MB).",
        ),
        "ORDIS_MODEL_CORRUPTED" => (
            "模型文件校验或解析失败：{detail}",
            "Model file validation failed: {detail}",
        ),
        "ORDIS_MODEL_IO_FAILED" => (
            "读写本地模型目录失败：{detail}",
            "Failed to access local model storage: {detail}",
        ),
        "ORDIS_MODEL_TASK_FAILED" => (
            "多语言语义模型后台任务失败。",
            "Multilingual embedding model background task failed.",
        ),
        "ORDIS_ENV_TASK_FAILED" => (
            "读取桌面环境状态失败。",
            "Desktop environment snapshot task failed.",
        ),
        "ORDIS_VOICE_PACK_DOWNLOAD_FAILED" => (
            "下载本地离线语音包失败：{detail}",
            "Failed to download local offline voice pack: {detail}",
        ),
        "ORDIS_VOICE_PACK_BUSY" => (
            "本地离线语音包正在下载中，请稍候。",
            "Local offline voice pack download is currently in progress.",
        ),
        "ORDIS_SHERPA_TTS_NOT_INSTALLED" => (
            "尚未下载 Sherpa-ONNX 离线神经语音包（TTS），请先在语音设置中一键下载。",
            "Sherpa-ONNX offline neural TTS pack is not installed yet; download it in Voice Settings first.",
        ),
        "ORDIS_SHERPA_TTS_FAILED" => (
            "Sherpa-ONNX 本地离线语音合成失败：{detail}",
            "Sherpa-ONNX offline speech synthesis failed: {detail}",
        ),
        "ORDIS_SHERPA_STT_NOT_INSTALLED" => (
            "尚未下载 Sherpa-ONNX 离线语音识别包（SenseVoice），请先在语音设置中一键下载。",
            "Sherpa-ONNX offline STT pack (SenseVoice) is not installed yet; download it in Voice Settings first.",
        ),
        "ORDIS_SHERPA_STT_FAILED" => (
            "Sherpa-ONNX 本地离线语音识别失败：{detail}",
            "Sherpa-ONNX offline speech recognition failed: {detail}",
        ),
        "ORDIS_SHERPA_AUDIO_INVALID" => (
            "待识别的音频格式无效或超过大小上限。",
            "Input audio for offline recognition is invalid or exceeds size limit.",
        ),
        "WINDOW_CAPTURE_REGION_INVALID" => (
            "框选截屏区域尺寸无效。",
            "Selected screen capture region dimensions are invalid.",
        ),
        "WIKI_URL_NOT_ALLOWED" => (
            "Wiki 链接不在受信任的官方或灰机域名列表中。",
            "Wiki URL is not on the verified Warframe Wiki host allowlist.",
        ),
        "WIKI_ARTICLE_NOT_FOUND" => (
            "未找到对应的 Wiki 词条正文。",
            "Requested Wiki article content was not found.",
        ),
        "WIKI_FETCH_FAILED" => (
            "获取 Wiki 词条正文失败：{detail}",
            "Failed to fetch Wiki article summary: {detail}",
        ),
        _ => return None,
    };
    Some(if zh { pair.0 } else { pair.1 })
}

/// Convert a wire-format `ERR::<CODE>` / `ERR::<CODE>::<JSON>` string into human-readable
/// text for native pre-WebView MessageBoxes, never exposing raw `ERR::` tokens.
#[allow(dead_code)]
pub fn human_fallback_for_lang(raw: &str, zh: bool) -> String {
    let trimmed = raw.trim();
    let Some((err_code, params)) = parse_wire_token(trimmed) else {
        return trimmed.to_string();
    };
    let get_param = |key: &str| -> String {
        params
            .as_ref()
            .and_then(|v| v.get(key))
            .map(|v| match v {
                Value::String(s) => s.clone(),
                other => other.to_string(),
            })
            .unwrap_or_default()
    };

    if let Some(template) = pre_webview_template(err_code, zh) {
        let mut out = template.to_string();
        for key in ["detail", "name", "path", "host", "ip", "status"] {
            let placeholder = format!("{{{key}}}");
            if out.contains(&placeholder) {
                out = out.replace(&placeholder, &get_param(key));
            }
        }
        return out;
    }

    let readable_code = err_code.to_ascii_lowercase().replace('_', " ");
    let detail = get_param("detail");
    if zh {
        if detail.is_empty() {
            format!("应用启动或系统错误（{err_code}）")
        } else {
            format!("应用启动或系统错误（{err_code}）：{detail}")
        }
    } else if detail.is_empty() {
        format!("Application error ({readable_code})")
    } else {
        format!("Application error ({readable_code}): {detail}")
    }
}

/// Locale-aware pre-WebView fallback using the current OS UI language.
#[allow(dead_code)]
pub fn human_fallback(raw: &str) -> String {
    human_fallback_for_lang(raw, is_os_zh())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_code_and_params_consistently() {
        assert_eq!(code("AI_REQUEST_ABORTED"), "ERR::AI_REQUEST_ABORTED");
        let detailed = with_detail("AI_CLIENT_INIT_FAILED", "tls failed");
        assert!(detailed.starts_with("ERR::AI_CLIENT_INIT_FAILED::"));
        let json_part = detailed.strip_prefix("ERR::AI_CLIENT_INIT_FAILED::").unwrap();
        let parsed: Value = serde_json::from_str(json_part).unwrap();
        assert_eq!(parsed["detail"], "tls failed");

        let with_obj = with_params("MARKET_INVALID_FIELD", serde_json::json!({ "field": "rank" }));
        let obj_part = with_obj.strip_prefix("ERR::MARKET_INVALID_FIELD::").unwrap();
        let parsed_obj: Value = serde_json::from_str(obj_part).unwrap();
        assert_eq!(parsed_obj["field"], "rank");
    }

    #[test]
    fn human_fallback_renders_readable_en_and_zh_without_raw_err_prefix() {
        let portable = code("PORTABLE_DATA_DIR_UNWRITABLE");
        let en = human_fallback_for_lang(&portable, false);
        let zh = human_fallback_for_lang(&portable, true);
        assert!(!en.contains(PREFIX));
        assert!(!zh.contains(PREFIX));
        assert!(en.contains("not writable"));
        assert!(zh.contains("不可写"));

        let marker = with_params(
            "PORTABLE_MARKER_CHECK_FAILED",
            serde_json::json!({ "name": "portable.txt", "detail": "access denied" }),
        );
        let marker_en = human_fallback_for_lang(&marker, false);
        assert!(marker_en.contains("portable.txt") && marker_en.contains("access denied"));
        assert!(!marker_en.contains(PREFIX));

        let wrapped = format!("更新恢复失败：{}", code("INC_UPDATE_ROLLED_BACK"));
        let wrapped_en = human_fallback_for_lang(&wrapped, false);
        assert!(wrapped_en.contains("rolled back"));
        assert!(!wrapped_en.contains(PREFIX));

        let unknown = with_detail("CUSTOM_BOOT_ERR", "disk full");
        let unknown_en = human_fallback_for_lang(&unknown, false);
        assert!(!unknown_en.contains(PREFIX));
        assert!(unknown_en.contains("disk full"));

        assert_eq!(human_fallback_for_lang("plain text", false), "plain text");
    }
}
