//! Always-on-top transparent desktop floating companion window (`ordis-float`).
//! Allows Cephalon Ordis to float freely across the entire virtual desktop (all monitors),
//! independent of the main TennoLedger window bounds or minimized state.

use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU8, Ordering};
use tauri::{Emitter, Manager};

pub const ORDIS_WINDOW_LABEL: &str = "ordis-float";
const DEFAULT_COMPACT_LOGICAL_SIZE: f64 = 116.0;
const MIN_WINDOW_PHYS_SIZE: u32 = 64;
const MAX_WINDOW_PHYS_SIZE: u32 = 1600;
const DEFAULT_EDGE_MARGIN_LOGICAL: f64 = 16.0;

const SHORTCUT_OFF: u8 = 0;
const SHORTCUT_DOUBLE_SHIFT: u8 = 1;
const SHORTCUT_ALT_SPACE: u8 = 2;
const SHORTCUT_CTRL_SHIFT_SPACE: u8 = 3;

static QUICK_ASK_SHORTCUT: AtomicU8 = AtomicU8::new(SHORTCUT_DOUBLE_SHIFT);
static NOTIFICATION_TAKEOVER_ENABLED: AtomicBool = AtomicBool::new(true);
static HOOK_INITIALIZED: AtomicBool = AtomicBool::new(false);
static HOOK_SHUTDOWN: AtomicBool = AtomicBool::new(false);
static HOOK_THREAD_ID: AtomicU32 = AtomicU32::new(0);
static WINDOW_OP_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[derive(Default, Debug)]
struct DoubleShiftDetector {
    shift_down_at: Option<u64>,
    interrupted: bool,
    last_clean_tap_at: Option<u64>,
    last_fired_at: Option<u64>,
}

impl DoubleShiftDetector {
    const MAX_SINGLE_TAP_MS: u64 = 260;
    const MAX_DOUBLE_TAP_GAP_MS: u64 = 380;
    const MIN_RETRIGGER_COOLDOWN_MS: u64 = 450;

    fn reset(&mut self) {
        self.shift_down_at = None;
        self.interrupted = false;
        self.last_clean_tap_at = None;
    }

    fn on_shift_down(&mut self, now_ms: u64) {
        if self.shift_down_at.is_some() {
            // Ignore OS key auto-repeat while Shift is held down.
            return;
        }
        self.shift_down_at = Some(now_ms);
        self.interrupted = false;
    }

    fn on_other_key_down(&mut self) {
        self.interrupted = true;
        self.last_clean_tap_at = None;
    }

    fn on_shift_up(&mut self, now_ms: u64) -> bool {
        let Some(down_at) = self.shift_down_at.take() else {
            return false;
        };
        let was_interrupted = self.interrupted;
        self.interrupted = false;

        let hold_ms = now_ms.saturating_sub(down_at);
        if was_interrupted || hold_ms > Self::MAX_SINGLE_TAP_MS {
            self.last_clean_tap_at = None;
            return false;
        }

        if let Some(prev_tap) = self.last_clean_tap_at {
            if now_ms.saturating_sub(prev_tap) <= Self::MAX_DOUBLE_TAP_GAP_MS {
                self.last_clean_tap_at = None;
                let cooled_down = self
                    .last_fired_at
                    .map_or(true, |last| now_ms.saturating_sub(last) >= Self::MIN_RETRIGGER_COOLDOWN_MS);
                if cooled_down {
                    self.last_fired_at = Some(now_ms);
                    return true;
                }
                return false;
            }
        }

        self.last_clean_tap_at = Some(now_ms);
        false
    }
}

fn parse_shortcut_mode(mode: &str) -> u8 {
    match mode.trim().to_ascii_lowercase().as_str() {
        "off" | "none" | "disabled" => SHORTCUT_OFF,
        "alt_space" => SHORTCUT_ALT_SPACE,
        "ctrl_shift_space" => SHORTCUT_CTRL_SHIFT_SPACE,
        _ => SHORTCUT_DOUBLE_SHIFT,
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OrdisMonitorInfo {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
    pub primary: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OrdisWindowGeometry {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
    pub monitors: Vec<OrdisMonitorInfo>,
}

fn collect_monitors(app: &tauri::AppHandle) -> Vec<OrdisMonitorInfo> {
    let primary_pos = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| (m.position().x, m.position().y));

    let Ok(list) = app.available_monitors() else {
        return Vec::new();
    };

    list.into_iter()
        .filter_map(|m| {
            let work = m.work_area();
            if work.size.width == 0 || work.size.height == 0 {
                return None;
            }
            let pos = m.position();
            let scale = m.scale_factor();
            Some(OrdisMonitorInfo {
                x: work.position.x,
                y: work.position.y,
                width: work.size.width,
                height: work.size.height,
                scale_factor: if scale.is_finite() && scale > 0.0 {
                    scale
                } else {
                    1.0
                },
                primary: primary_pos == Some((pos.x, pos.y)),
            })
        })
        .collect()
}

/// Clamps a physical window origin `(x, y)` of size `(width, height)` to the monitor
/// containing its center (or nearest monitor if outside all monitors).
pub fn clamp_bounds_to_monitors(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    monitors: &[OrdisMonitorInfo],
) -> (i32, i32) {
    if monitors.is_empty() {
        return (x, y);
    }

    let w_i = width.min(i32::MAX as u32) as i32;
    let h_i = height.min(i32::MAX as u32) as i32;
    let cx = x.saturating_add(w_i / 2);
    let cy = y.saturating_add(h_i / 2);

    let mut best = &monitors[0];
    let mut best_dist = i64::MAX;
    for m in monitors {
        let right = m.x.saturating_add(m.width.min(i32::MAX as u32) as i32);
        let bottom = m.y.saturating_add(m.height.min(i32::MAX as u32) as i32);
        if cx >= m.x && cx <= right && cy >= m.y && cy <= bottom {
            best = m;
            break;
        }
        let clamped_x = cx.clamp(m.x, right);
        let clamped_y = cy.clamp(m.y, bottom);
        let dx = (cx as i64) - (clamped_x as i64);
        let dy = (cy as i64) - (clamped_y as i64);
        let dist = dx.saturating_mul(dx).saturating_add(dy.saturating_mul(dy));
        if dist < best_dist {
            best_dist = dist;
            best = m;
        }
    }

    let mw = best.width.min(i32::MAX as u32) as i32;
    let mh = best.height.min(i32::MAX as u32) as i32;
    let max_x = best.x.saturating_add((mw - w_i).max(0));
    let max_y = best.y.saturating_add((mh - h_i).max(0));
    (x.clamp(best.x, max_x), y.clamp(best.y, max_y))
}

fn default_initial_bounds(monitors: &[OrdisMonitorInfo]) -> (i32, i32, f64) {
    let target = monitors
        .iter()
        .find(|m| m.primary)
        .or_else(|| monitors.first());
    let Some(m) = target else {
        return (1100, 720, 1.0);
    };
    let scale = m.scale_factor;
    let win_phys = (DEFAULT_COMPACT_LOGICAL_SIZE * scale).round() as i32;
    let margin = (DEFAULT_EDGE_MARGIN_LOGICAL * scale).round() as i32;
    let mw = m.width.min(i32::MAX as u32) as i32;
    let mh = m.height.min(i32::MAX as u32) as i32;
    let x = m.x.saturating_add((mw - win_phys - margin).max(0));
    let y = m.y.saturating_add((mh - win_phys - margin * 2).max(0));
    (x, y, scale)
}

#[cfg(windows)]
fn apply_bounds_atomic(
    window: &tauri::WebviewWindow,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
) -> Result<(), String> {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOOWNERZORDER,
    };

    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    unsafe {
        SetWindowPos(
            HWND(hwnd.0),
            Some(HWND_TOPMOST),
            x,
            y,
            width as i32,
            height as i32,
            SWP_NOACTIVATE | SWP_NOOWNERZORDER,
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(not(windows))]
fn apply_bounds_atomic(
    window: &tauri::WebviewWindow,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
) -> Result<(), String> {
    window
        .set_position(tauri::PhysicalPosition::new(x, y))
        .map_err(|e| e.to_string())?;
    window
        .set_size(tauri::PhysicalSize::new(width, height))
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(windows)]
fn read_cursor_pos() -> Result<(i32, i32), String> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;

    let mut pt = POINT::default();
    unsafe {
        GetCursorPos(&mut pt).map_err(|e| e.to_string())?;
    }
    Ok((pt.x, pt.y))
}

#[cfg(not(windows))]
fn read_cursor_pos() -> Result<(i32, i32), String> {
    Err("当前平台不支持全局鼠标坐标读取".into())
}

fn emit_state(app: &tauri::AppHandle, hidden: bool) {
    let _ = app.emit("ordis-float-state", serde_json::json!({ "hidden": hidden }));
}

pub fn show_window(app: &tauri::AppHandle) -> Result<(), String> {
    let _guard = WINDOW_OP_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(w) = app.get_webview_window(ORDIS_WINDOW_LABEL) {
        if w.is_minimized().unwrap_or(false) {
            let _ = w.unminimize();
        }
        w.show().map_err(|e| e.to_string())?;
        let _ = w.set_always_on_top(true);
        emit_state(app, false);
        return Ok(());
    }

    let monitors = collect_monitors(app);
    let (init_x, init_y, scale) = default_initial_bounds(&monitors);
    let init_phys = (DEFAULT_COMPACT_LOGICAL_SIZE * scale).round().max(64.0) as u32;

    let window = tauri::WebviewWindowBuilder::new(
        app,
        ORDIS_WINDOW_LABEL,
        tauri::WebviewUrl::App("index.html?ordisFloat=1".into()),
    )
    .title("TennoLedger · Ordis")
    .inner_size(DEFAULT_COMPACT_LOGICAL_SIZE, DEFAULT_COMPACT_LOGICAL_SIZE)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .focused(false)
    .visible(false)
    .build()
    .map_err(|e| e.to_string())?;

    let _ = apply_bounds_atomic(&window, init_x, init_y, init_phys, init_phys);
    window.show().map_err(|e| e.to_string())?;
    emit_state(app, false);
    Ok(())
}

pub fn hide_window(app: &tauri::AppHandle) -> Result<(), String> {
    let _guard = WINDOW_OP_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(w) = app.get_webview_window(ORDIS_WINDOW_LABEL) {
        w.hide().map_err(|e| e.to_string())?;
    }
    emit_state(app, true);
    Ok(())
}

// On Windows WebView2 (Tauri 2), WebviewWindowBuilder::build() MUST NOT execute on
// the main UI thread (synchronous #[tauri::command]) or CreateCoreWebView2Controller
// deadlocks waiting for the blocked UI message pump. Keep all window commands async
// on spawn_blocking, matching todo_hud.rs and arbitration_capture.rs.
#[tauri::command]
pub async fn ordis_float_show(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || show_window(&app))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ordis_float_hide(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || hide_window(&app))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ordis_float_geometry(app: tauri::AppHandle) -> Result<OrdisWindowGeometry, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let monitors = collect_monitors(&app);
        let Some(w) = app.get_webview_window(ORDIS_WINDOW_LABEL) else {
            let (x, y, scale_factor) = default_initial_bounds(&monitors);
            let size = (DEFAULT_COMPACT_LOGICAL_SIZE * scale_factor).round().max(64.0) as u32;
            return Ok(OrdisWindowGeometry {
                x,
                y,
                width: size,
                height: size,
                scale_factor,
                monitors,
            });
        };

        let pos = w.outer_position().map_err(|e| e.to_string())?;
        let size = w.outer_size().map_err(|e| e.to_string())?;
        let scale = w.scale_factor().unwrap_or(1.0);
        Ok(OrdisWindowGeometry {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
            scale_factor: if scale.is_finite() && scale > 0.0 {
                scale
            } else {
                1.0
            },
            monitors,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ordis_float_set_bounds(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    app: tauri::AppHandle,
) -> Result<(i32, i32), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let w_clamped = width.clamp(MIN_WINDOW_PHYS_SIZE, MAX_WINDOW_PHYS_SIZE);
        let h_clamped = height.clamp(MIN_WINDOW_PHYS_SIZE, MAX_WINDOW_PHYS_SIZE);
        let Some(window) = app.get_webview_window(ORDIS_WINDOW_LABEL) else {
            return Err("悬浮 Ordis 窗口尚未初始化".into());
        };
        let monitors = collect_monitors(&app);
        let (cx, cy) = clamp_bounds_to_monitors(x, y, w_clamped, h_clamped, &monitors);
        apply_bounds_atomic(&window, cx, cy, w_clamped, h_clamped)?;
        Ok((cx, cy))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn ordis_float_cursor_pos() -> Result<(i32, i32), String> {
    read_cursor_pos()
}

#[tauri::command]
pub async fn ordis_float_focus(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(window) = app.get_webview_window(ORDIS_WINDOW_LABEL) {
            let _ = window.set_focus();
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ordis_open_assistant(
    tab: Option<String>,
    prompt: Option<String>,
    auto_send: Option<bool>,
    session_id: Option<String>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(main) = app.get_webview_window("main") {
            crate::app_preferences::reveal_main_window(&main);
        }
        if tab.as_deref() == Some("reveal") {
            return Ok(());
        }
        let normalized_tab = match tab.as_deref() {
            Some("todo") => "todo",
            Some("routine") => "routine",
            _ => "copilot",
        };
        let clean_prompt = prompt
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let clean_session_id = session_id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let _ = app.emit_to(
            "main",
            "ordis-open-assistant",
            serde_json::json!({
                "tab": normalized_tab,
                "prompt": clean_prompt,
                "autoSend": auto_send.unwrap_or(true),
                "sessionId": clean_session_id,
            }),
        );
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ordis_open_notice_target(kind: String, app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let clean_kind = kind.trim().to_string();
        if let Some(main) = app.get_webview_window("main") {
            crate::app_preferences::reveal_main_window(&main);
        }
        let _ = app.emit_to(
            "main",
            "ordis-open-notice",
            serde_json::json!({ "kind": clean_kind }),
        );
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn is_notification_takeover_active(app: &tauri::AppHandle) -> bool {
    NOTIFICATION_TAKEOVER_ENABLED.load(Ordering::Relaxed)
        && app
            .get_webview_window(ORDIS_WINDOW_LABEL)
            .is_some_and(|w| w.is_visible().unwrap_or(false))
}

#[tauri::command]
pub fn ordis_set_notification_takeover(enabled: bool) {
    NOTIFICATION_TAKEOVER_ENABLED.store(enabled, Ordering::Relaxed);
}

#[tauri::command]
pub fn ordis_float_set_shortcut(mode: String) -> Result<(), String> {
    QUICK_ASK_SHORTCUT.store(parse_shortcut_mode(&mode), Ordering::SeqCst);
    Ok(())
}

/// Starts a lightweight Windows low-level keyboard hook thread to detect the global
/// Ordis Quick-Ask shortcut (default: Double Shift) while the floating Ordis is visible.
pub fn initialize(app: &tauri::AppHandle) {
    #[cfg(windows)]
    {
        if HOOK_INITIALIZED.swap(true, Ordering::SeqCst) {
            return;
        }
        let handle = app.clone();
        let _ = std::thread::Builder::new()
            .name("ordis-quick-ask-hotkey".into())
            .spawn(move || run_windows_quick_ask_hook(handle));
    }
    #[cfg(not(windows))]
    {
        let _ = app;
    }
}

pub fn shutdown() {
    #[cfg(windows)]
    {
        HOOK_SHUTDOWN.store(true, Ordering::SeqCst);
        let tid = HOOK_THREAD_ID.swap(0, Ordering::SeqCst);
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
const WM_ORDIS_QUICK_ASK_TRIGGER: u32 = 0x8001; // WM_APP + 1

#[cfg(windows)]
std::thread_local! {
    static DOUBLE_SHIFT_STATE: std::cell::RefCell<DoubleShiftDetector> =
        std::cell::RefCell::new(DoubleShiftDetector::default());
    static LAST_COMBO_FIRE_MS: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
}

#[cfg(windows)]
unsafe extern "system" fn low_level_keyboard_proc(
    code: i32,
    wparam: windows::Win32::Foundation::WPARAM,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::Win32::Foundation::LRESULT {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, VK_CONTROL, VK_LCONTROL, VK_LMENU, VK_LSHIFT, VK_LWIN, VK_MENU,
        VK_RCONTROL, VK_RMENU, VK_RSHIFT, VK_RWIN, VK_SHIFT, VK_SPACE,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, PostThreadMessageW, KBDLLHOOKSTRUCT, LLKHF_INJECTED, WM_KEYDOWN,
        WM_KEYUP, WM_SYSKEYDOWN, WM_SYSKEYUP,
    };

    if code >= 0 && lparam.0 != 0 {
        let mode = QUICK_ASK_SHORTCUT.load(Ordering::Relaxed);
        if mode != SHORTCUT_OFF {
            let kb = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
            let injected = (kb.flags.0 & LLKHF_INJECTED.0) != 0;
            if !injected {
                let msg = wparam.0 as u32;
                let vk = kb.vkCode as u16;
                let now_ms = u64::from(kb.time);
                let is_down = msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN;
                let is_up = msg == WM_KEYUP || msg == WM_SYSKEYUP;

                let mut should_fire = false;
                if mode == SHORTCUT_DOUBLE_SHIFT {
                    let is_shift =
                        vk == VK_LSHIFT.0 || vk == VK_RSHIFT.0 || vk == VK_SHIFT.0;
                    DOUBLE_SHIFT_STATE.with(|cell| {
                        let mut det = cell.borrow_mut();
                        if is_shift {
                            if is_down {
                                det.on_shift_down(now_ms);
                            } else if is_up && det.on_shift_up(now_ms) {
                                should_fire = true;
                            }
                        } else if is_down {
                            det.on_other_key_down();
                        }
                    });
                } else if is_down && vk == VK_SPACE.0 {
                    let alt_down = GetAsyncKeyState(i32::from(VK_MENU.0)) < 0
                        || GetAsyncKeyState(i32::from(VK_LMENU.0)) < 0
                        || GetAsyncKeyState(i32::from(VK_RMENU.0)) < 0;
                    let ctrl_down = GetAsyncKeyState(i32::from(VK_CONTROL.0)) < 0
                        || GetAsyncKeyState(i32::from(VK_LCONTROL.0)) < 0
                        || GetAsyncKeyState(i32::from(VK_RCONTROL.0)) < 0;
                    let shift_down = GetAsyncKeyState(i32::from(VK_SHIFT.0)) < 0
                        || GetAsyncKeyState(i32::from(VK_LSHIFT.0)) < 0
                        || GetAsyncKeyState(i32::from(VK_RSHIFT.0)) < 0;
                    let win_down = GetAsyncKeyState(i32::from(VK_LWIN.0)) < 0
                        || GetAsyncKeyState(i32::from(VK_RWIN.0)) < 0;

                    let matched = match mode {
                        SHORTCUT_ALT_SPACE => alt_down && !ctrl_down && !shift_down && !win_down,
                        SHORTCUT_CTRL_SHIFT_SPACE => {
                            ctrl_down && shift_down && !alt_down && !win_down
                        }
                        _ => false,
                    };
                    if matched {
                        let prev = LAST_COMBO_FIRE_MS.with(|c| c.get());
                        if now_ms.saturating_sub(prev) >= 350 {
                            LAST_COMBO_FIRE_MS.with(|c| c.set(now_ms));
                            should_fire = true;
                        }
                    }
                } else if is_down {
                    DOUBLE_SHIFT_STATE.with(|cell| cell.borrow_mut().reset());
                }

                if should_fire {
                    let tid = HOOK_THREAD_ID.load(Ordering::Relaxed);
                    if tid != 0 {
                        let _ = PostThreadMessageW(
                            tid,
                            WM_ORDIS_QUICK_ASK_TRIGGER,
                            windows::Win32::Foundation::WPARAM(0),
                            windows::Win32::Foundation::LPARAM(0),
                        );
                    }
                }
            }
        }
    }

    CallNextHookEx(None, code, wparam, lparam)
}

#[cfg(windows)]
fn run_windows_quick_ask_hook(app: tauri::AppHandle) {
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetMessageW, PeekMessageW, SetWindowsHookExW, UnhookWindowsHookEx, MSG, PM_NOREMOVE,
        WH_KEYBOARD_LL,
    };

    let mut msg = MSG::default();
    unsafe {
        let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
    }

    let tid = unsafe { GetCurrentThreadId() };
    HOOK_THREAD_ID.store(tid, Ordering::SeqCst);
    if HOOK_SHUTDOWN.load(Ordering::SeqCst) {
        HOOK_THREAD_ID.store(0, Ordering::SeqCst);
        return;
    }

    let hook = unsafe { SetWindowsHookExW(WH_KEYBOARD_LL, Some(low_level_keyboard_proc), None, 0) };
    let Ok(hook_handle) = hook else {
        HOOK_THREAD_ID.store(0, Ordering::SeqCst);
        return;
    };

    if !HOOK_SHUTDOWN.load(Ordering::SeqCst) {
        loop {
            let status = unsafe { GetMessageW(&mut msg, None, 0, 0) };
            if status.0 <= 0 {
                break;
            }
            if msg.message == WM_ORDIS_QUICK_ASK_TRIGGER {
                if crate::world_notify::notification_game_foreground() {
                    continue;
                }
                if let Some(window) = app.get_webview_window(ORDIS_WINDOW_LABEL) {
                    if window.is_visible().unwrap_or(false) {
                        let _ = app.emit_to(
                            ORDIS_WINDOW_LABEL,
                            "ordis-float-quick-ask",
                            serde_json::json!({ "source": "shortcut" }),
                        );
                        let _ = window.set_focus();
                    }
                }
            }
        }
    }

    unsafe {
        let _ = UnhookWindowsHookEx(hook_handle);
    }
    HOOK_THREAD_ID.store(0, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dual_monitors() -> Vec<OrdisMonitorInfo> {
        vec![
            OrdisMonitorInfo {
                x: -1920,
                y: 0,
                width: 1920,
                height: 1040,
                scale_factor: 1.0,
                primary: false,
            },
            OrdisMonitorInfo {
                x: 0,
                y: 0,
                width: 2560,
                height: 1400,
                scale_factor: 1.25,
                primary: true,
            },
        ]
    }

    #[test]
    fn clamp_bounds_supports_negative_secondary_monitor() {
        let monitors = dual_monitors();
        assert_eq!(
            clamp_bounds_to_monitors(-1500, 300, 116, 116, &monitors),
            (-1500, 300)
        );
        // Far past left edge of left monitor clamps to -1920.
        assert_eq!(
            clamp_bounds_to_monitors(-2400, 300, 116, 116, &monitors),
            (-1920, 300)
        );
    }

    #[test]
    fn clamp_bounds_recovers_window_off_disconnected_monitor() {
        let single = vec![OrdisMonitorInfo {
            x: 0,
            y: 0,
            width: 1920,
            height: 1040,
            scale_factor: 1.0,
            primary: true,
        }];
        assert_eq!(
            clamp_bounds_to_monitors(3100, 1300, 116, 116, &single),
            (1920 - 116, 1040 - 116)
        );
    }

    #[test]
    fn default_initial_bounds_uses_primary_monitor_bottom_right() {
        let monitors = dual_monitors();
        let (x, y, scale) = default_initial_bounds(&monitors);
        assert_eq!(scale, 1.25);
        assert!(x > 2000 && x < 2560);
        assert!(y > 1000 && y < 1400);
    }

    #[test]
    fn double_shift_detector_triggers_only_on_clean_fast_double_tap() {
        let mut det = DoubleShiftDetector::default();

        // Clean double tap (with simulated key auto-repeat on first hold ignored)
        det.on_shift_down(1000);
        det.on_shift_down(1040); // auto-repeat ignored
        assert!(!det.on_shift_up(1090));
        det.on_shift_down(1210);
        assert!(det.on_shift_up(1280));

        // Immediate third tap within cooldown must NOT fire twice
        det.on_shift_down(1350);
        assert!(!det.on_shift_up(1410));

        // Long Shift hold (e.g. Warframe sprinting) must NOT count as a tap
        det.on_shift_down(3000);
        assert!(!det.on_shift_up(3400));
        det.on_shift_down(3480);
        assert!(!det.on_shift_up(3550));

        // Shift + other key (e.g. Shift+W or capital letter) must NOT trigger
        det.on_shift_down(5000);
        assert!(!det.on_shift_up(5080));
        det.on_other_key_down();
        det.on_shift_down(5150);
        assert!(!det.on_shift_up(5220));

        // Too slow (>380ms gap) must NOT trigger
        det.on_shift_down(7000);
        assert!(!det.on_shift_up(7080));
        det.on_shift_down(7520);
        assert!(!det.on_shift_up(7590));
    }

    #[test]
    fn parse_shortcut_mode_defaults_to_double_shift() {
        assert_eq!(parse_shortcut_mode("double_shift"), SHORTCUT_DOUBLE_SHIFT);
        assert_eq!(parse_shortcut_mode(""), SHORTCUT_DOUBLE_SHIFT);
        assert_eq!(parse_shortcut_mode("alt_space"), SHORTCUT_ALT_SPACE);
        assert_eq!(parse_shortcut_mode("ctrl_shift_space"), SHORTCUT_CTRL_SHIFT_SPACE);
        assert_eq!(parse_shortcut_mode("off"), SHORTCUT_OFF);
    }

    #[test]
    fn notification_takeover_defaults_enabled_and_toggles_atomically() {
        assert!(NOTIFICATION_TAKEOVER_ENABLED.load(Ordering::Relaxed));
        ordis_set_notification_takeover(false);
        assert!(!NOTIFICATION_TAKEOVER_ENABLED.load(Ordering::Relaxed));
        ordis_set_notification_takeover(true);
        assert!(NOTIFICATION_TAKEOVER_ENABLED.load(Ordering::Relaxed));
    }
}
