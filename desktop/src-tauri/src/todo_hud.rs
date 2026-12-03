//! Scoped persistent TodoList storage, cross-window sync, notification delivery,
//! always-on-top Tactical HUD window (`todo-hud`), and Windows `Alt+Shift+T` global hotkey.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Emitter, Manager};

pub const HUD_WINDOW_LABEL: &str = "todo-hud";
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
            return Err("Todo 数据文件路径不能是链接".into());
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
        Err(err) => return Err(format!("读取 Todo 数据失败：{err}")),
    };
    let mut bytes = Vec::new();
    file.take((MAX_PAYLOAD_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|err| format!("读取 Todo 数据失败：{err}"))?;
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
        return Err(format!(
            "Todo 数据超过最大限制（{} KB）",
            MAX_PAYLOAD_BYTES / 1024
        ));
    }
    let parsed: serde_json::Value =
        serde_json::from_str(payload).map_err(|_| "Todo 数据不是有效的 JSON 格式".to_string())?;
    if !parsed.is_array() {
        return Err("Todo 数据必须是 JSON 数组".into());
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

pub fn save_to_dir(dir: &Path, scope: Option<&str>, payload: &str) -> Result<String, String> {
    validate_payload(payload)?;
    std::fs::create_dir_all(dir).map_err(|e| format!("创建数据目录失败：{e}"))?;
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
        return Err(format!("写入临时 Todo 文件失败：{err}"));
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
    Err(format!(
        "保存 Todo 数据失败：{}",
        last_err
            .map(|e| e.to_string())
            .unwrap_or_else(|| "重命名临时文件失败".into())
    ))
}

fn validate_notice_fields(id: &str, title: &str, body: &str) -> Result<(), String> {
    if id.is_empty() || id.len() > MAX_NOTICE_ID_LEN || id.chars().any(|c| c.is_control()) {
        return Err("Todo 提醒 ID 无效".into());
    }
    let title_trimmed = title.trim();
    if title_trimmed.is_empty()
        || title_trimmed.chars().count() > MAX_NOTICE_TITLE_CHARS
        || title_trimmed.chars().any(|c| c.is_control())
    {
        return Err("Todo 提醒标题无效".into());
    }
    let body_trimmed = body.trim();
    if body_trimmed.is_empty()
        || body_trimmed.chars().count() > MAX_NOTICE_BODY_CHARS
        || body_trimmed
            .chars()
            .any(|c| c.is_control() && c != '\n' && c != '\t')
    {
        return Err("Todo 提醒内容无效".into());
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
    .map_err(|_| "Todo 读取任务失败".to_string())?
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
    .map_err(|_| "Todo 保存任务失败".to_string())?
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
        .map_err(|_| "Todo 提醒任务失败".to_string())?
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

/// Registers the `Alt+Shift+T` global Windows hotkey on a lightweight message-loop thread
/// so players can toggle the Tactical Todo HUD even while Warframe is in the foreground.
/// Gracefully ignores registration failure if another application holds `Alt+Shift+T`.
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
fn run_windows_hotkey_loop(app: tauri::AppHandle) {
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        RegisterHotKey, UnregisterHotKey, MOD_ALT, MOD_NOREPEAT, MOD_SHIFT, VK_T,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetMessageW, PeekMessageW, MSG, PM_NOREMOVE, WM_HOTKEY,
    };

    const HOTKEY_ID: i32 = 0x544C; // "TL"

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

    let modifiers = MOD_ALT | MOD_SHIFT | MOD_NOREPEAT;
    let registered = unsafe { RegisterHotKey(None, HOTKEY_ID, modifiers, u32::from(VK_T.0)) };
    if registered.is_err() {
        // Another app already registered Alt+Shift+T; degrade silently without affecting startup.
        HOTKEY_THREAD_ID.store(0, Ordering::SeqCst);
        return;
    }

    if !HOTKEY_SHUTDOWN.load(Ordering::SeqCst) {
        loop {
            let status = unsafe { GetMessageW(&mut msg, None, 0, 0) };
            if status.0 <= 0 {
                break;
            }
            if msg.message == WM_HOTKEY && msg.wParam.0 as i32 == HOTKEY_ID {
                let focus = !crate::world_notify::notification_game_foreground();
                let _ = toggle_hud(&app, focus);
            }
        }
    }

    unsafe {
        let _ = UnregisterHotKey(None, HOTKEY_ID);
    }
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
}
