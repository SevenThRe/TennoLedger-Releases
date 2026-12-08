//! Scoped persistent TodoList storage, cross-window sync, notification delivery,
//! always-on-top Tactical HUD window (`todo-hud`), and Windows `Alt+Shift+T` global hotkey.

use serde::Serialize;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::Duration;
use tauri::{Emitter, Manager};

pub const HUD_WINDOW_LABEL: &str = "todo-hud";
pub const DEFAULT_HOTKEY_SPEC: &str = "Alt+Shift+T";
const MAX_PAYLOAD_BYTES: usize = 512 * 1024;
const LEGACY_MAX_SCOPE_LEN: usize = 64;
const MAX_SCOPE_LEN: usize = 96;
const MAX_NOTICE_ID_LEN: usize = 160;
const MAX_NOTICE_TITLE_CHARS: usize = 200;
const MAX_NOTICE_BODY_CHARS: usize = 1000;

static HOTKEY_INITIALIZED: AtomicBool = AtomicBool::new(false);
static HOTKEY_SHUTDOWN: AtomicBool = AtomicBool::new(false);
static HOTKEY_THREAD_ID: AtomicU32 = AtomicU32::new(0);
static TODO_STORE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyStatus {
    pub shortcut: String,
    pub registered: bool,
    pub conflict: bool,
    pub error: Option<String>,
}

impl Default for HotkeyStatus {
    fn default() -> Self {
        Self {
            shortcut: DEFAULT_HOTKEY_SPEC.into(),
            registered: false,
            conflict: false,
            error: None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ParsedHotkey {
    pub normalized: String,
    pub alt: bool,
    pub ctrl: bool,
    pub shift: bool,
    pub vk: u32,
}

#[derive(Default)]
struct HotkeyRuntime {
    status: HotkeyStatus,
    desired: Option<ParsedHotkey>,
    pending_reload: Option<(Option<ParsedHotkey>, mpsc::SyncSender<HotkeyStatus>)>,
}

static HOTKEY_RUNTIME: OnceLock<Mutex<HotkeyRuntime>> = OnceLock::new();

fn hotkey_runtime() -> &'static Mutex<HotkeyRuntime> {
    HOTKEY_RUNTIME.get_or_init(|| {
        Mutex::new(HotkeyRuntime {
            status: HotkeyStatus::default(),
            desired: parse_hotkey_spec(DEFAULT_HOTKEY_SPEC).ok().flatten(),
            pending_reload: None,
        })
    })
}

pub fn parse_hotkey_spec(raw: &str) -> Result<Option<ParsedHotkey>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("off")
        || trimmed.eq_ignore_ascii_case("none")
        || trimmed.eq_ignore_ascii_case("disabled")
    {
        return Ok(None);
    }

    let mut alt = false;
    let mut ctrl = false;
    let mut shift = false;
    let mut key_token: Option<(String, u32)> = None;

    for part in trimmed.split('+').map(str::trim).filter(|p| !p.is_empty()) {
        let lower = part.to_ascii_lowercase();
        match lower.as_str() {
            "alt" => alt = true,
            "ctrl" | "control" => ctrl = true,
            "shift" => shift = true,
            _ => {
                if key_token.is_some() {
                    return Err(crate::i18n_error::with_params(
                        "TODO_HOTKEY_INVALID",
                        serde_json::json!({ "shortcut": trimmed }),
                    ));
                }
                let parsed = parse_virtual_key(&lower).ok_or_else(|| {
                    crate::i18n_error::with_params(
                        "TODO_HOTKEY_INVALID",
                        serde_json::json!({ "shortcut": trimmed }),
                    )
                })?;
                key_token = Some(parsed);
            }
        }
    }

    let Some((key_label, vk)) = key_token else {
        return Err(crate::i18n_error::with_params(
            "TODO_HOTKEY_INVALID",
            serde_json::json!({ "shortcut": trimmed }),
        ));
    };

    // Require at least one modifier unless it is a function key (F1-F12)
    let is_function_key = (0x70..=0x7B).contains(&vk);
    if !alt && !ctrl && !shift && !is_function_key {
        return Err(crate::i18n_error::with_params(
            "TODO_HOTKEY_MODIFIER_REQUIRED",
            serde_json::json!({ "shortcut": trimmed }),
        ));
    }

    let mut parts = Vec::with_capacity(4);
    if ctrl {
        parts.push("Ctrl".to_string());
    }
    if alt {
        parts.push("Alt".to_string());
    }
    if shift {
        parts.push("Shift".to_string());
    }
    parts.push(key_label);

    Ok(Some(ParsedHotkey {
        normalized: parts.join("+"),
        alt,
        ctrl,
        shift,
        vk,
    }))
}

fn parse_virtual_key(token: &str) -> Option<(String, u32)> {
    if token.len() == 1 {
        let b = token.as_bytes()[0];
        if b.is_ascii_alphabetic() {
            let upper = b.to_ascii_uppercase();
            return Some(((upper as char).to_string(), u32::from(upper)));
        }
        if b.is_ascii_digit() {
            return Some(((b as char).to_string(), u32::from(b)));
        }
    }
    match token {
        "space" => Some(("Space".into(), 0x20)),
        "tab" => Some(("Tab".into(), 0x09)),
        "f1" => Some(("F1".into(), 0x70)),
        "f2" => Some(("F2".into(), 0x71)),
        "f3" => Some(("F3".into(), 0x72)),
        "f4" => Some(("F4".into(), 0x73)),
        "f5" => Some(("F5".into(), 0x74)),
        "f6" => Some(("F6".into(), 0x75)),
        "f7" => Some(("F7".into(), 0x76)),
        "f8" => Some(("F8".into(), 0x77)),
        "f9" => Some(("F9".into(), 0x78)),
        "f10" => Some(("F10".into(), 0x79)),
        "f11" => Some(("F11".into(), 0x7A)),
        "f12" => Some(("F12".into(), 0x7B)),
        _ => None,
    }
}

fn is_link(meta: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_type().is_symlink() || meta.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        meta.file_type().is_symlink()
    }
}

fn check_target_not_link(path: &Path) -> Result<(), String> {
    if let Ok(meta) = std::fs::symlink_metadata(path) {
        if is_link(&meta) {
            return Err(crate::i18n_error::code("TODO_FILE_SYMLINK"));
        }
    }
    Ok(())
}

/// Sanitizes an optional account scope into a safe filename token (`[A-Za-z0-9_-]`).
/// Falls back to `"default"` if empty or containing no safe characters.
pub fn sanitize_scope(scope: Option<&str>) -> String {
    let Some(raw) = scope else {
        return "default".into();
    };
    let cleaned: String = raw
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(MAX_SCOPE_LEN)
        .collect();
    if cleaned.is_empty() {
        "default".into()
    } else {
        cleaned
    }
}

pub fn store_path(dir: &Path, scope: Option<&str>) -> PathBuf {
    let safe = sanitize_scope(scope);
    dir.join(format!("todos-{safe}.json"))
}

fn legacy_store_path(dir: &Path, safe_scope: &str) -> Option<PathBuf> {
    if safe_scope.len() > LEGACY_MAX_SCOPE_LEN {
        Some(dir.join(format!(
            "todos-{}.json",
            &safe_scope[..LEGACY_MAX_SCOPE_LEN]
        )))
    } else {
        None
    }
}

fn read_validated_todo_file(path: &Path) -> Result<Option<String>, String> {
    check_target_not_link(path)?;
    let file = match std::fs::File::open(path) {
        Ok(file) => file,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(crate::i18n_error::with_detail("TODO_READ_FAILED", err)),
    };
    let mut bytes = Vec::new();
    file.take((MAX_PAYLOAD_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|err| crate::i18n_error::with_detail("TODO_READ_FAILED", err))?;
    if bytes.len() > MAX_PAYLOAD_BYTES {
        return Ok(Some("[]".into()));
    }
    match String::from_utf8(bytes) {
        Ok(content) if validate_payload(&content).is_ok() => Ok(Some(content)),
        _ => Ok(Some("[]".into())),
    }
}

pub fn validate_payload(payload: &str) -> Result<(), String> {
    if payload.len() > MAX_PAYLOAD_BYTES {
        return Err(crate::i18n_error::with_params("TODO_PAYLOAD_TOO_LARGE", serde_json::json!({"maxKb": MAX_PAYLOAD_BYTES / 1024})));
    }
    let parsed: serde_json::Value =
        serde_json::from_str(payload).map_err(|_| crate::i18n_error::code("TODO_JSON_INVALID"))?;
    if !parsed.is_array() {
        return Err(crate::i18n_error::code("TODO_JSON_NOT_ARRAY"));
    }
    Ok(())
}

pub fn load_from_dir(dir: &Path, scope: Option<&str>) -> Result<String, String> {
    let safe = sanitize_scope(scope);
    let path = dir.join(format!("todos-{safe}.json"));
    if let Some(content) = read_validated_todo_file(&path)? {
        return Ok(content);
    }
    if let Some(legacy_path) = legacy_store_path(dir, &safe) {
        if let Some(legacy_content) = read_validated_todo_file(&legacy_path)? {
            // Best-effort transparent migration from legacy 64-char truncated filename to full scope.
            if !path.exists() {
                let _ = std::fs::rename(&legacy_path, &path);
            }
            return Ok(legacy_content);
        }
    }
    Ok("[]".into())
}

pub fn save_to_dir_locked(dir: &Path, scope: Option<&str>, payload: &str) -> Result<String, String> {
    let _guard = TODO_STORE_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    save_to_dir(dir, scope, payload)
}

pub fn check_save_target(dir: &Path, scope: Option<&str>) -> Result<(), String> {
    let safe = sanitize_scope(scope);
    let target = dir.join(format!("todos-{safe}.json"));
    check_target_not_link(&target)
}

pub fn save_to_dir(dir: &Path, scope: Option<&str>, payload: &str) -> Result<String, String> {
    validate_payload(payload)?;
    std::fs::create_dir_all(dir).map_err(|e| crate::i18n_error::with_detail("TODO_DIR_CREATE_FAILED", e))?;
    let safe = sanitize_scope(scope);
    let target = dir.join(format!("todos-{safe}.json"));
    check_target_not_link(&target)?;
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = dir.join(format!(
        ".todos-{safe}.{}.{nanos}.tmp",
        std::process::id()
    ));

    let write_res = (|| -> std::io::Result<()> {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)?;
        file.write_all(payload.as_bytes())?;
        file.sync_all()?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = std::fs::remove_file(&tmp);
        return Err(crate::i18n_error::with_detail("TODO_WRITE_FAILED", err));
    }

    let mut last_err = None;
    for attempt in 0..6 {
        match std::fs::rename(&tmp, &target) {
            Ok(()) => {
                if let Some(legacy_path) = legacy_store_path(dir, &safe) {
                    if legacy_path != target && check_target_not_link(&legacy_path).is_ok() {
                        let _ = std::fs::remove_file(&legacy_path);
                    }
                }
                return Ok(safe);
            }
            Err(err) => {
                last_err = Some(err);
                if attempt < 5 {
                    std::thread::sleep(Duration::from_millis(30));
                }
            }
        }
    }
    let _ = std::fs::remove_file(&tmp);
    Err(crate::i18n_error::with_detail(
        "TODO_WRITE_FAILED",
        last_err
            .map(|e| e.to_string())
            .unwrap_or_else(|| "rename_failed".into()),
    ))
}

fn validate_notice_fields(id: &str, title: &str, body: &str) -> Result<(), String> {
    if id.is_empty() || id.len() > MAX_NOTICE_ID_LEN || id.chars().any(|c| c.is_control()) {
        return Err(crate::i18n_error::code("TODO_NOTICE_ID_INVALID"));
    }
    let title_trimmed = title.trim();
    if title_trimmed.is_empty()
        || title_trimmed.chars().count() > MAX_NOTICE_TITLE_CHARS
        || title_trimmed.chars().any(|c| c.is_control())
    {
        return Err(crate::i18n_error::code("TODO_NOTICE_TITLE_INVALID"));
    }
    let body_trimmed = body.trim();
    if body_trimmed.is_empty()
        || body_trimmed.chars().count() > MAX_NOTICE_BODY_CHARS
        || body_trimmed
            .chars()
            .any(|c| c.is_control() && c != '\n' && c != '\t')
    {
        return Err(crate::i18n_error::code("TODO_NOTICE_BODY_INVALID"));
    }
    Ok(())
}

pub fn is_hud_open(app: &tauri::AppHandle) -> bool {
    app.get_webview_window(HUD_WINDOW_LABEL)
        .is_some_and(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false))
}

fn emit_hud_state(app: &tauri::AppHandle, open: bool) {
    let _ = app.emit("todo-hud-state", serde_json::json!({ "open": open }));
}

pub fn open_hud(app: &tauri::AppHandle, focus: bool) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(HUD_WINDOW_LABEL) {
        if w.is_minimized().unwrap_or(false) {
            let _ = w.unminimize();
        }
        w.show().map_err(|e| e.to_string())?;
        if focus {
            let _ = w.set_focus();
        }
        emit_hud_state(app, true);
        return Ok(());
    }

    tauri::WebviewWindowBuilder::new(
        app,
        HUD_WINDOW_LABEL,
        tauri::WebviewUrl::App("index.html?todoHud=1".into()),
    )
    .title("TennoLedger · Tactical Todo HUD")
    .inner_size(360.0, 460.0)
    .min_inner_size(300.0, 44.0)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(true)
    .focused(focus)
    .build()
    .map_err(|e| e.to_string())?;

    emit_hud_state(app, true);
    Ok(())
}

pub fn hide_hud(app: &tauri::AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(HUD_WINDOW_LABEL) {
        w.hide().map_err(|e| e.to_string())?;
    }
    emit_hud_state(app, false);
    Ok(())
}

pub fn toggle_hud(app: &tauri::AppHandle, focus: bool) -> Result<bool, String> {
    if is_hud_open(app) {
        hide_hud(app)?;
        Ok(false)
    } else {
        open_hud(app, focus)?;
        Ok(true)
    }
}

#[tauri::command]
pub async fn todo_load(scope: Option<String>, app: tauri::AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("todo_load");
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        let _guard = TODO_STORE_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        load_from_dir(&dir, scope.as_deref())
    })
    .await
    .map_err(|_| crate::i18n_error::code("TODO_TASK_FAILED"))?
}

#[tauri::command]
pub async fn todo_save(
    scope: Option<String>,
    payload: String,
    app: tauri::AppHandle,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("todo_save");
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        let _guard = TODO_STORE_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let safe_scope = save_to_dir(&dir, scope.as_deref(), &payload)?;
        let _ = app.emit(
            "todo-updated",
            serde_json::json!({
                "scope": safe_scope,
                "payload": payload,
            }),
        );
        Ok(())
    })
    .await
    .map_err(|_| crate::i18n_error::code("TODO_TASK_FAILED"))?
}

#[tauri::command]
pub async fn todo_emit_notice(
    id: String,
    title: String,
    body: String,
    app: tauri::AppHandle,
) -> Result<(), String> {
    validate_notice_fields(&id, &title, &body)?;
    let notice = crate::world::Notice {
        id,
        title: title.trim().to_string(),
        body: body.trim().to_string(),
        created_at: chrono::Utc::now().to_rfc3339(),
        kind: "todo".into(),
        delivery_error: None,
        system_state: None,
    };
    tauri::async_runtime::spawn_blocking(move || crate::world_notify::deliver(&app, &notice))
        .await
        .map_err(|_| crate::i18n_error::code("TODO_TASK_FAILED"))?
}

#[tauri::command]
pub async fn todo_hud_toggle(app: tauri::AppHandle) -> Result<bool, String> {
    let focus = !crate::world_notify::notification_game_foreground();
    tauri::async_runtime::spawn_blocking(move || toggle_hud(&app, focus))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn todo_hud_open(app: tauri::AppHandle) -> Result<(), String> {
    let focus = !crate::world_notify::notification_game_foreground();
    tauri::async_runtime::spawn_blocking(move || open_hud(&app, focus))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn todo_hud_hide(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || hide_hud(&app))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn todo_hud_is_open(app: tauri::AppHandle) -> bool {
    is_hud_open(&app)
}

#[tauri::command]
pub fn todo_hud_hotkey_status() -> HotkeyStatus {
    hotkey_runtime()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .status
        .clone()
}

#[tauri::command]
pub async fn todo_hud_set_hotkey(
    shortcut: String,
    app: tauri::AppHandle,
) -> Result<HotkeyStatus, String> {
    let parsed = parse_hotkey_spec(&shortcut)?;
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(windows)]
        {
            if !HOTKEY_INITIALIZED.load(Ordering::SeqCst) {
                {
                    let mut rt = hotkey_runtime().lock().unwrap_or_else(|e| e.into_inner());
                    rt.desired = parsed.clone();
                }
                initialize(&app);
                // Wait briefly for the hotkey thread to publish its thread id.
                for _ in 0..30 {
                    if HOTKEY_THREAD_ID.load(Ordering::SeqCst) != 0 {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(20));
                }
            }
            let tid = HOTKEY_THREAD_ID.load(Ordering::SeqCst);
            if tid == 0 {
                let status = HotkeyStatus {
                    shortcut: parsed
                        .as_ref()
                        .map(|p| p.normalized.clone())
                        .unwrap_or_else(|| "off".into()),
                    registered: false,
                    conflict: false,
                    error: Some(crate::i18n_error::code("TODO_HOTKEY_THREAD_UNAVAILABLE")),
                };
                return Err(status.error.unwrap_or_default());
            }
            let (tx, rx) = mpsc::sync_channel(1);
            {
                let mut rt = hotkey_runtime().lock().unwrap_or_else(|e| e.into_inner());
                rt.pending_reload = Some((parsed, tx));
            }
            unsafe {
                let _ = ::windows::Win32::UI::WindowsAndMessaging::PostThreadMessageW(
                    tid,
                    WM_TODO_HOTKEY_RELOAD,
                    ::windows::Win32::Foundation::WPARAM(0),
                    ::windows::Win32::Foundation::LPARAM(0),
                );
            }
            let status = rx
                .recv_timeout(Duration::from_secs(2))
                .map_err(|_| crate::i18n_error::code("TODO_HOTKEY_TIMEOUT"))?;
            if status.conflict {
                return Err(status.error.clone().unwrap_or_else(|| {
                    crate::i18n_error::with_params(
                        "TODO_HOTKEY_CONFLICT",
                        serde_json::json!({ "shortcut": status.shortcut }),
                    )
                }));
            }
            Ok(status)
        }
        #[cfg(not(windows))]
        {
            let status = HotkeyStatus {
                shortcut: parsed
                    .as_ref()
                    .map(|p| p.normalized.clone())
                    .unwrap_or_else(|| "off".into()),
                registered: false,
                conflict: false,
                error: None,
            };
            {
                let mut rt = hotkey_runtime().lock().unwrap_or_else(|e| e.into_inner());
                rt.desired = parsed;
                rt.status = status.clone();
            }
            let _ = app.emit("todo-hud-hotkey-status", &status);
            Ok(status)
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Registers the configurable global Windows hotkey (default `Alt+Shift+T`) on a lightweight
/// message-loop thread so players can toggle the Tactical Todo HUD even while Warframe is in the foreground.
/// Reports registration conflicts explicitly via `todo-hud-hotkey-status` and `todo_hud_hotkey_status`.
pub fn initialize(app: &tauri::AppHandle) {
    #[cfg(windows)]
    {
        if HOTKEY_INITIALIZED.swap(true, Ordering::SeqCst) {
            return;
        }
        let handle = app.clone();
        let _ = std::thread::Builder::new()
            .name("todo-hud-hotkey".into())
            .spawn(move || run_windows_hotkey_loop(handle));
    }
    #[cfg(not(windows))]
    {
        let _ = app;
    }
}

pub fn shutdown() {
    #[cfg(windows)]
    {
        HOTKEY_SHUTDOWN.store(true, Ordering::SeqCst);
        let tid = HOTKEY_THREAD_ID.swap(0, Ordering::SeqCst);
        if tid != 0 {
            unsafe {
                let _ = ::windows::Win32::UI::WindowsAndMessaging::PostThreadMessageW(
                    tid,
                    ::windows::Win32::UI::WindowsAndMessaging::WM_QUIT,
                    ::windows::Win32::Foundation::WPARAM(0),
                    ::windows::Win32::Foundation::LPARAM(0),
                );
            }
        }
    }
}

#[cfg(windows)]
const WM_TODO_HOTKEY_RELOAD: u32 = 0x8002; // WM_APP + 2

#[cfg(windows)]
fn hotkey_modifiers(
    parsed: &ParsedHotkey,
) -> ::windows::Win32::UI::Input::KeyboardAndMouse::HOT_KEY_MODIFIERS {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT,
    };
    let mut modifiers = MOD_NOREPEAT;
    if parsed.alt {
        modifiers |= MOD_ALT;
    }
    if parsed.ctrl {
        modifiers |= MOD_CONTROL;
    }
    if parsed.shift {
        modifiers |= MOD_SHIFT;
    }
    modifiers
}

#[cfg(windows)]
struct HotkeyBinding {
    primary_id: i32,
    secondary_id: i32,
    active_id: Option<i32>,
    active_spec: Option<ParsedHotkey>,
}

#[cfg(windows)]
impl HotkeyBinding {
    fn new(primary_id: i32, secondary_id: i32) -> Self {
        Self {
            primary_id,
            secondary_id,
            active_id: None,
            active_spec: None,
        }
    }

    fn is_registered(&self) -> bool {
        self.active_id.is_some()
    }

    fn matches_hotkey_id(&self, id: i32) -> bool {
        self.active_id == Some(id)
    }

    fn unregister(&mut self) {
        use windows::Win32::UI::Input::KeyboardAndMouse::UnregisterHotKey;
        if let Some(id) = self.active_id.take() {
            unsafe {
                let _ = UnregisterHotKey(None, id);
            }
        }
        self.active_spec = None;
    }

    fn apply(&mut self, spec: Option<&ParsedHotkey>) -> HotkeyStatus {
        use windows::Win32::UI::Input::KeyboardAndMouse::{RegisterHotKey, UnregisterHotKey};

        let Some(parsed) = spec else {
            self.unregister();
            return HotkeyStatus {
                shortcut: "off".into(),
                registered: false,
                conflict: false,
                error: None,
            };
        };

        if self.active_id.is_some() && self.active_spec.as_ref() == Some(parsed) {
            return HotkeyStatus {
                shortcut: parsed.normalized.clone(),
                registered: true,
                conflict: false,
                error: None,
            };
        }

        let next_id = if self.active_id == Some(self.primary_id) {
            self.secondary_id
        } else {
            self.primary_id
        };
        let modifiers = hotkey_modifiers(parsed);

        match unsafe { RegisterHotKey(None, next_id, modifiers, parsed.vk) } {
            Ok(()) => {
                if let Some(old_id) = self.active_id.replace(next_id) {
                    unsafe {
                        let _ = UnregisterHotKey(None, old_id);
                    }
                }
                self.active_spec = Some(parsed.clone());
                HotkeyStatus {
                    shortcut: parsed.normalized.clone(),
                    registered: true,
                    conflict: false,
                    error: None,
                }
            }
            Err(err) => HotkeyStatus {
                shortcut: parsed.normalized.clone(),
                registered: false,
                conflict: true,
                error: Some(crate::i18n_error::with_params(
                    "TODO_HOTKEY_CONFLICT",
                    serde_json::json!({
                        "shortcut": parsed.normalized,
                        "detail": err.to_string(),
                    }),
                )),
            },
        }
    }
}

#[cfg(windows)]
fn apply_hotkey_reload(
    binding: &mut HotkeyBinding,
    rt: &mut HotkeyRuntime,
    next_spec: Option<ParsedHotkey>,
) -> (HotkeyStatus, bool) {
    let next_status = binding.apply(next_spec.as_ref());
    if next_status.conflict {
        if !binding.is_registered() {
            rt.status = next_status.clone();
            return (next_status, true);
        }
        return (next_status, false);
    }
    rt.desired = next_spec;
    rt.status = next_status.clone();
    (next_status, true)
}

#[cfg(windows)]
fn run_windows_hotkey_loop(app: tauri::AppHandle) {
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetMessageW, PeekMessageW, MSG, PM_NOREMOVE, WM_HOTKEY,
    };

    const HOTKEY_ID_PRIMARY: i32 = 0x544C; // "TL"
    const HOTKEY_ID_SECONDARY: i32 = 0x544D;

    // Materialize the Win32 thread message queue before publishing our thread ID
    // so an early shutdown() PostThreadMessageW(WM_QUIT) cannot be dropped.
    let mut msg = MSG::default();
    unsafe {
        let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
    }

    let tid = unsafe { GetCurrentThreadId() };
    HOTKEY_THREAD_ID.store(tid, Ordering::SeqCst);
    if HOTKEY_SHUTDOWN.load(Ordering::SeqCst) {
        HOTKEY_THREAD_ID.store(0, Ordering::SeqCst);
        return;
    }

    let mut binding = HotkeyBinding::new(HOTKEY_ID_PRIMARY, HOTKEY_ID_SECONDARY);
    let initial_spec = {
        let rt = hotkey_runtime().lock().unwrap_or_else(|e| e.into_inner());
        rt.desired.clone()
    };
    let initial_status = binding.apply(initial_spec.as_ref());
    {
        let mut rt = hotkey_runtime().lock().unwrap_or_else(|e| e.into_inner());
        rt.status = initial_status.clone();
    }
    let _ = app.emit("todo-hud-hotkey-status", &initial_status);

    if !HOTKEY_SHUTDOWN.load(Ordering::SeqCst) {
        loop {
            let status = unsafe { GetMessageW(&mut msg, None, 0, 0) };
            if status.0 <= 0 {
                break;
            }
            if msg.message == WM_HOTKEY && binding.matches_hotkey_id(msg.wParam.0 as i32) {
                let focus = !crate::world_notify::notification_game_foreground();
                let _ = toggle_hud(&app, focus);
            } else if msg.message == WM_TODO_HOTKEY_RELOAD {
                let pending = {
                    let mut rt = hotkey_runtime().lock().unwrap_or_else(|e| e.into_inner());
                    rt.pending_reload.take()
                };
                if let Some((next_spec, reply)) = pending {
                    let (next_status, should_emit) = {
                        let mut rt = hotkey_runtime().lock().unwrap_or_else(|e| e.into_inner());
                        apply_hotkey_reload(&mut binding, &mut rt, next_spec)
                    };
                    if should_emit {
                        let _ = app.emit("todo-hud-hotkey-status", &next_status);
                    }
                    let _ = reply.send(next_status);
                }
            }
        }
    }

    binding.unregister();
    HOTKEY_THREAD_ID.store(0, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_test_dir(tag: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "tennoledger-todo-hud-{tag}-{}-{nanos}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn sanitize_scope_prevents_traversal_and_handles_empty() {
        assert_eq!(sanitize_scope(None), "default");
        assert_eq!(sanitize_scope(Some("")), "default");
        assert_eq!(sanitize_scope(Some("   ")), "default");
        assert_eq!(sanitize_scope(Some("../../../etc/passwd")), "etcpasswd");
        assert_eq!(sanitize_scope(Some("acct_123-PC")), "acct_123-PC");
        assert_eq!(sanitize_scope(Some("!!!@@@###")), "default");
        let long = "a".repeat(120);
        assert_eq!(sanitize_scope(Some(&long)).len(), MAX_SCOPE_LEN);
    }

    #[test]
    fn atomic_save_and_load_roundtrip_per_scope() {
        let dir = temp_test_dir("roundtrip");
        assert_eq!(load_from_dir(&dir, Some("tenno-1")).unwrap(), "[]");

        let payload_v1 = r#"[{"id":"todo-1","title":"今日三傻"}]"#;
        let scope = save_to_dir(&dir, Some("tenno-1"), payload_v1).unwrap();
        assert_eq!(scope, "tenno-1");
        assert_eq!(load_from_dir(&dir, Some("tenno-1")).unwrap(), payload_v1);
        assert_eq!(load_from_dir(&dir, Some("tenno-2")).unwrap(), "[]");

        let payload_v2 = r#"[{"id":"todo-1","title":"今日三傻","completed":true}]"#;
        save_to_dir(&dir, Some("tenno-1"), payload_v2).unwrap();
        assert_eq!(load_from_dir(&dir, Some("tenno-1")).unwrap(), payload_v2);

        // No stray temp files should remain
        let entries: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(Result::ok)
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(entries, vec!["todos-tenno-1.json".to_string()]);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn validate_payload_rejects_non_array_invalid_json_and_oversized() {
        assert!(validate_payload("[]").is_ok());
        assert!(validate_payload(r#"[{"id":"1"}]"#).is_ok());
        assert!(validate_payload("{}").is_err());
        assert!(validate_payload("not-json").is_err());

        let huge = format!("[{}]", "\"x\",".repeat(200_000));
        assert!(huge.len() > MAX_PAYLOAD_BYTES);
        assert!(validate_payload(&huge).is_err());

        // Corrupted file on disk gracefully falls back to []
        let dir = temp_test_dir("corrupt");
        std::fs::write(store_path(&dir, Some("broken")), "{not-an-array}").unwrap();
        assert_eq!(load_from_dir(&dir, Some("broken")).unwrap(), "[]");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn validate_notice_fields_enforces_bounds_and_control_chars() {
        assert!(validate_notice_fields("todo:1:cycle", "待办窗口开启", "夜灵平野·夜晚").is_ok());
        assert!(validate_notice_fields("", "Title", "Body").is_err());
        assert!(validate_notice_fields("bad\nid", "Title", "Body").is_err());
        assert!(validate_notice_fields("ok", "   ", "Body").is_err());
        assert!(validate_notice_fields("ok", "Title", "").is_err());
        assert!(validate_notice_fields(&"x".repeat(MAX_NOTICE_ID_LEN + 1), "Title", "Body").is_err());
    }

    #[test]
    fn full_72_char_account_scope_preserved_and_legacy_64_char_file_migrated() {
        let dir = temp_test_dir("scope-72-migrate");
        let full_scope = format!("acct-v1-{}", "deadbeef".repeat(8));
        assert_eq!(full_scope.len(), 72);
        assert_eq!(sanitize_scope(Some(&full_scope)), full_scope);

        // Pre-seed legacy 64-char truncated todo file.
        let legacy_file = dir.join(format!("todos-{}.json", &full_scope[..64]));
        let legacy_payload = r#"[{"id":"legacy-1","title":"旧版待办"}]"#;
        std::fs::write(&legacy_file, legacy_payload).unwrap();

        // Loading with full 72-char scope transparently reads and migrates legacy file.
        let loaded = load_from_dir(&dir, Some(&full_scope)).unwrap();
        assert_eq!(loaded, legacy_payload);
        let full_file = store_path(&dir, Some(&full_scope));
        assert!(full_file.exists());
        assert!(!legacy_file.exists());

        // Saving updates the 72-char file and cleans any legacy file if recreated.
        std::fs::write(&legacy_file, legacy_payload).unwrap();
        let updated_payload = r#"[{"id":"legacy-1","title":"新版待办","done":true}]"#;
        let saved_scope = save_to_dir(&dir, Some(&full_scope), updated_payload).unwrap();
        assert_eq!(saved_scope, full_scope);
        assert_eq!(load_from_dir(&dir, Some(&full_scope)).unwrap(), updated_payload);
        assert!(!legacy_file.exists());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn parse_hotkey_spec_supports_valid_combos_off_and_rejects_invalid() {
        let default = parse_hotkey_spec("Alt+Shift+T").unwrap().unwrap();
        assert_eq!(default.normalized, "Alt+Shift+T");
        assert!(default.alt && default.shift && !default.ctrl);
        assert_eq!(default.vk, u32::from(b'T'));

        let custom = parse_hotkey_spec("ctrl + alt + f9").unwrap().unwrap();
        assert_eq!(custom.normalized, "Ctrl+Alt+F9");
        assert!(custom.ctrl && custom.alt && !custom.shift);
        assert_eq!(custom.vk, 0x78);

        let fn_only = parse_hotkey_spec("F8").unwrap().unwrap();
        assert_eq!(fn_only.normalized, "F8");

        assert!(parse_hotkey_spec("off").unwrap().is_none());
        assert!(parse_hotkey_spec("").unwrap().is_none());
        assert!(parse_hotkey_spec("T").is_err(), "plain letter without modifier must fail");
        assert!(parse_hotkey_spec("Alt+Ctrl").is_err(), "missing key must fail");
        assert!(parse_hotkey_spec("Alt+T+Y").is_err(), "multiple keys must fail");
    }

    #[cfg(windows)]
    #[test]
    fn conflicting_hotkey_rebind_preserves_previously_registered_hotkey() {
        use windows::Win32::UI::Input::KeyboardAndMouse::{RegisterHotKey, UnregisterHotKey};

        struct HotkeyGuard(Vec<i32>);
        impl Drop for HotkeyGuard {
            fn drop(&mut self) {
                for &id in &self.0 {
                    unsafe {
                        let _ = UnregisterHotKey(None, id);
                    }
                }
            }
        }

        const OCCUPIED_ID: i32 = 0x5499;
        const PRIMARY_ID: i32 = 0x5497;
        const SECONDARY_ID: i32 = 0x5498;
        const PROBE_ID: i32 = 0x549A;
        let _guard = HotkeyGuard(vec![OCCUPIED_ID, PRIMARY_ID, SECONDARY_ID, PROBE_ID]);

        let occupied = parse_hotkey_spec("Ctrl+Alt+Shift+F11").unwrap().unwrap();
        let working = parse_hotkey_spec("Ctrl+Alt+Shift+F12").unwrap().unwrap();

        unsafe {
            RegisterHotKey(None, OCCUPIED_ID, hotkey_modifiers(&occupied), occupied.vk)
        }
        .unwrap();

        let mut binding = HotkeyBinding::new(PRIMARY_ID, SECONDARY_ID);
        let mut rt = HotkeyRuntime::default();

        let (first, emitted_first) = apply_hotkey_reload(&mut binding, &mut rt, Some(working.clone()));
        assert!(first.registered && !first.conflict && emitted_first);
        assert!(binding.is_registered());
        assert_eq!(rt.desired.as_ref(), Some(&working));

        let (second, emitted_second) =
            apply_hotkey_reload(&mut binding, &mut rt, Some(occupied.clone()));
        assert!(second.conflict && !second.registered && !emitted_second);
        assert!(binding.is_registered());
        assert_eq!(binding.active_spec.as_ref(), Some(&working));
        assert_eq!(rt.desired.as_ref(), Some(&working));
        assert_eq!(rt.status.shortcut, working.normalized);
        assert!(rt.status.registered);

        // Verify the OS still holds the previous working hotkey registered.
        assert!(unsafe {
            RegisterHotKey(None, PROBE_ID, hotkey_modifiers(&working), working.vk)
        }
        .is_err());

        // Rebinding to the already-active shortcut remains a no-op success.
        let (same, emitted_same) = apply_hotkey_reload(&mut binding, &mut rt, Some(working.clone()));
        assert!(same.registered && !same.conflict && emitted_same);

        // Turning the hotkey off unregisters cleanly.
        let (off, emitted_off) = apply_hotkey_reload(&mut binding, &mut rt, None);
        assert!(!off.registered && !off.conflict && emitted_off);
        assert!(!binding.is_registered());
        assert!(rt.desired.is_none());
    }
}
