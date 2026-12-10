use crate::price_engine::PriceEngine;
use crate::price_feed::{
    clear_saved_auth_key, generate_strong_auth_key, probe_custom_server, store_saved_auth_key,
    GeneratedFeedKeyDto, PriceFeedConfig, PriceFeedProbeResult, PriceFeedStatus,
};
use serde_json::Value;
use std::sync::Arc;
use tauri::Manager;

#[tauri::command]
pub async fn market_analytics(
    platform: Option<String>,
    state: tauri::State<'_, Arc<PriceEngine>>,
) -> Result<Value, String> {
    let service = Arc::clone(state.inner());
    let platform = platform
        .filter(|p| !p.trim().is_empty())
        .unwrap_or_else(|| "pc".into());
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("market_analytics");
        service.snapshot_for_platform(&platform)
    })
    .await
    .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?
}

#[tauri::command]
pub async fn market_price_quote(
    slug: String,
    platform: String,
    state: tauri::State<'_, Arc<PriceEngine>>,
) -> Result<Value, String> {
    let service = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || service.quote(&slug, &platform))
        .await
        .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?
}

#[tauri::command]
pub async fn market_price_warm(
    slugs: Vec<String>,
    platform: String,
    state: tauri::State<'_, Arc<PriceEngine>>,
) -> Result<(), String> {
    if slugs.len() > 1000 {
        return Err(crate::i18n_error::with_detail(
            "PRICE_FEED_TASK_FAILED",
            "Too many price targets",
        ));
    }
    let service = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || service.request_many(&slugs, &platform))
        .await
        .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?
}

#[tauri::command]
pub async fn market_price_feed_status(
    state: tauri::State<'_, Arc<PriceEngine>>,
) -> Result<PriceFeedStatus, String> {
    let service = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || service.feed_status())
        .await
        .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?
}

#[tauri::command]
pub async fn market_price_feed_configure(
    mode: String,
    custom_url: String,
    contribute_enabled: bool,
    state: tauri::State<'_, Arc<PriceEngine>>,
) -> Result<PriceFeedStatus, String> {
    let service = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        service.configure_feed(PriceFeedConfig {
            mode,
            custom_url,
            contribute_enabled,
        })
    })
    .await
    .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?
}

#[tauri::command]
pub async fn market_price_feed_save_key(
    url: String,
    auth_key: String,
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<PriceEngine>>,
) -> Result<PriceFeedStatus, String> {
    let service = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let dir = app
            .path()
            .app_data_dir()
            .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?;
        store_saved_auth_key(&dir, &url, &auth_key)?;
        service.wake_feed_sync();
        service.feed_status()
    })
    .await
    .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?
}

#[tauri::command]
pub async fn market_price_feed_clear_key(
    url: Option<String>,
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<PriceEngine>>,
) -> Result<PriceFeedStatus, String> {
    let service = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let dir = app
            .path()
            .app_data_dir()
            .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?;
        clear_saved_auth_key(&dir, url.as_deref())?;
        service.feed_status()
    })
    .await
    .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?
}

#[tauri::command]
pub async fn market_price_feed_generate_key(
    url: Option<String>,
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<PriceEngine>>,
) -> Result<GeneratedFeedKeyDto, String> {
    let service = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let generated_key = generate_strong_auth_key()?;
        let mut saved_to_vault = false;
        if let Some(raw_url) = url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let dir = app
                .path()
                .app_data_dir()
                .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?;
            store_saved_auth_key(&dir, raw_url, &generated_key)?;
            saved_to_vault = true;
            service.wake_feed_sync();
        }
        let status = service.feed_status()?;
        Ok(GeneratedFeedKeyDto {
            generated_key,
            saved_to_vault,
            status,
        })
    })
    .await
    .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?
}

#[tauri::command]
pub async fn market_price_feed_apply_pairing(
    pairing_code: String,
    contribute_enabled: bool,
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<PriceEngine>>,
) -> Result<PriceFeedStatus, String> {
    let service = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let dir = app
            .path()
            .app_data_dir()
            .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?;
        service.apply_feed_pairing(&pairing_code, contribute_enabled, &dir)
    })
    .await
    .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?
}

#[tauri::command]
pub async fn market_price_feed_test(
    url: String,
    auth_key: Option<String>,
    app: tauri::AppHandle,
) -> Result<PriceFeedProbeResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = app.path().app_data_dir().ok();
        probe_custom_server(&url, auth_key.as_deref(), dir.as_deref())
    })
    .await
    .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?
}

#[tauri::command]
pub async fn market_price_feed_sync_now(
    platform: Option<String>,
    state: tauri::State<'_, Arc<PriceEngine>>,
) -> Result<PriceFeedStatus, String> {
    let service = Arc::clone(state.inner());
    let plat = platform
        .filter(|p| !p.trim().is_empty())
        .unwrap_or_else(|| "pc".into());
    tauri::async_runtime::spawn_blocking(move || service.sync_feed_once(&plat))
        .await
        .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?
}
