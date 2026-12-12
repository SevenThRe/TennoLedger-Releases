//! Always-on-top Ducats Kiosk step-by-step helper subwindow (`ducats-hud`).

use tauri::{Emitter, Manager};

pub const DUCATS_HUD_WINDOW_LABEL: &str = "ducats-hud";

fn emit_hud_state(app: &tauri::AppHandle, open: bool) {
    let _ = app.emit("ducats-hud-state", serde_json::json!({ "open": open }));
}

pub fn is_hud_open(app: &tauri::AppHandle) -> bool {
    app.get_webview_window(DUCATS_HUD_WINDOW_LABEL)
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false)
}

pub fn open_hud(app: &tauri::AppHandle, focus: bool) -> Result<bool, String> {
    if let Some(w) = app.get_webview_window(DUCATS_HUD_WINDOW_LABEL) {
        if w.is_minimized().unwrap_or(false) {
            let _ = w.unminimize();
        }
        w.show().map_err(|e| e.to_string())?;
        if focus {
            let _ = w.set_focus();
        }
        emit_hud_state(app, true);
        return Ok(true);
    }

    tauri::WebviewWindowBuilder::new(
        app,
        DUCATS_HUD_WINDOW_LABEL,
        tauri::WebviewUrl::App("index.html?ducatsHud=1".into()),
    )
    .title("TennoLedger · Ducats Kiosk HUD")
    .inner_size(356.0, 312.0)
    .min_inner_size(292.0, 40.0)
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
    Ok(true)
}

pub fn hide_hud(app: &tauri::AppHandle) -> Result<bool, String> {
    if let Some(w) = app.get_webview_window(DUCATS_HUD_WINDOW_LABEL) {
        w.hide().map_err(|e| e.to_string())?;
    }
    emit_hud_state(app, false);
    Ok(false)
}

#[tauri::command]
pub async fn ducats_hud_open(
    focus: Option<bool>,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    let should_focus = focus.unwrap_or_else(|| !crate::world_notify::notification_game_foreground());
    tauri::async_runtime::spawn_blocking(move || open_hud(&app, should_focus))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ducats_hud_hide(app: tauri::AppHandle) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || hide_hud(&app))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn ducats_hud_is_open(app: tauri::AppHandle) -> bool {
    is_hud_open(&app)
}
