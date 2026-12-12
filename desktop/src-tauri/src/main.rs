#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#[cfg(all(not(debug_assertions), not(feature = "custom-protocol"), not(test)))]
compile_error!("Standalone release requires --features custom-protocol (or npm run package); otherwise the UI depends on the Vite dev server.");
mod world;
mod i18n_error;
mod world_notify;
#[cfg(windows)] mod toolkit_toast;
#[cfg(windows)] mod win_job;
mod collection;
mod favorites;
mod asset_history;
mod acceptance_profile;
mod pre_build;
mod portable;
mod single_instance;
mod app_preferences;
mod launcher_language;
mod menu_scale;
mod stats_share;
mod game_events;
mod overlays;
mod ordis_float;
mod ordis_subtitle_observer;
mod trade_receipts;
mod riven_services;
mod backup;
mod save_dialog;
mod stats_export;
mod domain;
mod store;
mod inventory_changes;
mod updates;
mod update_mirrors;
mod incremental_update;
mod reference_pack;
#[cfg(feature="diagnostics")] mod update_fixture;
mod workshop;
mod market;
mod market_credentials;
mod diagnostics;
mod market_presence;
mod presence_transport;
mod market_aleca;
mod theme_presets;
mod market_analytics;
mod price_engine;
mod price_feed;
mod wm_rate;
mod collector;
mod acquisition;
mod helper_inventory;
mod account_signals;
mod player_identity;
mod account_scope;
mod arbitration_run;
mod arbitration_history;
mod arbitration_capture;
mod arbitration_analyzer;
#[cfg(test)] mod memory_inventory;
mod inventory_data;
mod riven_inventory;
mod account_mastery;
mod assistant_proxy;
mod assistant_log;
mod semantic_embed;
mod assistant_sessions;
mod ordis_tool_store;
mod todo_hud;
mod ducats_hud;
mod audio_session;
mod ordis_voice_sidecar;
mod window_capture;
mod wiki_excerpt;
mod mcp_bridge;
use std::sync::{Arc,Mutex};
use tauri::{Emitter,Manager};
struct AppState(Mutex<store::Store>);
pub(crate) fn active_account_scope(app: &tauri::AppHandle) -> Option<String> {
    let state = app.try_state::<AppState>()?;
    let db = state.0.lock().ok()?;
    db.active_scope().ok()
}
#[tauri::command]
async fn inventory_sync_safety_get(
    app: tauri::AppHandle,
) -> Result<helper_inventory::InventorySyncSafety, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let db = state
            .0
            .lock()
            .map_err(|_| i18n_error::code("DB_LOCK_FAILED"))?;
        let safety = helper_inventory::read_safety(&db.db)?;
        helper_inventory::sync_cached_safety(safety);
        Ok(safety)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn inventory_sync_safety_set(
    safety: helper_inventory::InventorySyncSafety,
    app: tauri::AppHandle,
) -> Result<helper_inventory::InventorySyncSafety, String> {
    tauri::async_runtime::spawn_blocking(move || {
        {
            let state = app.state::<AppState>();
            let db = state
                .0
                .lock()
                .map_err(|_| i18n_error::code("DB_LOCK_FAILED"))?;
            helper_inventory::write_safety(&db.db, safety)?;
        }
        let _ = app.emit("inventory-sync-safety-updated", safety);
        if let Some(collector) = app.try_state::<collector::Collector>() {
            collector.apply_safety_policy(&app, safety);
        }
        Ok(safety)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn world_status(app: tauri::AppHandle) -> Result<world::Status, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = diagnostics::perf_scope("world_status");
        let scope = app
            .state::<AppState>()
            .0
            .lock()
            .map_err(|_| i18n_error::code("DB_LOCK_FAILED"))?
            .active_scope()?;
        let service = Arc::clone(app.state::<Arc<world::WorldService>>().inner());
        Ok(service.status_for_scope(&scope))
    })
    .await
    .map_err(|_| i18n_error::code("WORLD_STATUS_TASK_FAILED"))?
}
#[tauri::command]
async fn world_set_subscriptions(settings:world::Settings,app:tauri::AppHandle)->Result<world::Status,String>{
    tauri::async_runtime::spawn_blocking(move||{
        let _perf=diagnostics::perf_scope("world_set_subscriptions");
        let scope=app.state::<AppState>().0.lock().map_err(|_|i18n_error::code("DB_LOCK_FAILED"))?.active_scope()?;
        let service=app.state::<Arc<world::WorldService>>();
        service.set_subscriptions(settings)?;
        Ok(service.status_for_scope(&scope))
    }).await.map_err(|_|i18n_error::code("WORLD_SUBSCRIPTIONS_TASK_FAILED"))?
}
#[tauri::command]
async fn world_notify_riven(id:String,title:String,body:String,expected_scope:String,enabled:bool,app:tauri::AppHandle)->Result<world::Notice,String>{
 if !enabled||id.is_empty()||id.len()>100||id.chars().any(|c|c.is_control()){return Err(i18n_error::code("RIVEN_MONITOR_NOTIFY_INVALID"));}
 tauri::async_runtime::spawn_blocking(move||{
  {let state=app.state::<AppState>();let db=state.0.lock().map_err(|_|i18n_error::code("DB_LOCK_FAILED"))?;db.require_expected_scope(Some(&expected_scope))?;}
  let service=Arc::clone(app.state::<Arc<world::WorldService>>().inner());
  service.publish_notice(&app,world::Notice{id:format!("riven-monitor:{expected_scope}:{id}"),title,body,created_at:String::new(),kind:"riven-monitor".into(),delivery_error:None,system_state:None})
 }).await.map_err(|_|i18n_error::code("RIVEN_MONITOR_NOTIFY_TASK_FAILED"))?
}
#[tauri::command]
async fn world_test_notification(app:tauri::AppHandle,state:tauri::State<'_,Arc<world::WorldService>>)->Result<world::Notice,String>{
    let service=Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move||{
        std::thread::sleep(std::time::Duration::from_secs(5));
        service.test_notification(&app)
    }).await.map_err(|_|i18n_error::code("WORLD_TEST_NOTIFICATION_TASK_FAILED"))?
}
#[tauri::command]
async fn world_test_bounty_notification(app:tauri::AppHandle,state:tauri::State<'_,Arc<world::WorldService>>)->Result<world::Notice,String>{
    let service=Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move||{
        service.test_bounty_notification(&app)
    }).await.map_err(|_|i18n_error::code("WORLD_TEST_BOUNTY_NOTIFICATION_TASK_FAILED"))?
}
#[tauri::command]
async fn crafting_readiness(
    app: tauri::AppHandle,
) -> Result<std::collections::BTreeMap<String, Option<bool>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = diagnostics::perf_scope("crafting_readiness");
        let state = app.state::<AppState>();
        let s = state
            .0
            .lock()
            .map_err(|_| i18n_error::code("DB_LOCK_FAILED"))?
            .load_collection()?
            .unwrap_or_default();
        let c = collection::catalog_arc()?;
        collection::crafting_readiness_map(&c, &s)
    })
    .await
    .map_err(|_| i18n_error::code("CRAFTING_READINESS_TASK_FAILED"))?
}
#[tauri::command]
async fn load_collection(app: tauri::AppHandle) -> Result<Option<collection::Snapshot>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = diagnostics::perf_scope("load_collection");
        let state = app.state::<AppState>();
        let result = state
            .0
            .lock()
            .map_err(|_| i18n_error::code("DB_LOCK_FAILED"))?
            .load_collection();
        result
    })
    .await
    .map_err(|_| i18n_error::code("COLLECTION_LOAD_TASK_FAILED"))?
}
#[tauri::command]
async fn inventory_changes(
    expected_scope: String,
    app: tauri::AppHandle,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let db = state
            .0
            .lock()
            .map_err(|_| i18n_error::code("DB_LOCK_FAILED"))?;
        db.require_expected_scope(Some(&expected_scope))?;
        let c = db.inventory_changes_for(&expected_scope)?;
        Ok(serde_json::json!({"revision": c.revision, "pending": c.pending}))
    })
    .await
    .map_err(|_| i18n_error::code("INVENTORY_CHANGES_TASK_FAILED"))?
}
#[tauri::command]
async fn acknowledge_inventory_changes(revision:u64,expected_scope:String,app:tauri::AppHandle)->Result<(),String>{
    tauri::async_runtime::spawn_blocking(move||{
        let _perf=diagnostics::perf_scope("acknowledge_inventory_changes");
        app.state::<AppState>().0.lock().map_err(|_|i18n_error::code("DB_LOCK_FAILED"))?.acknowledge_inventory_changes(revision,&expected_scope)?;
        let _=app.emit("collection-updated",());
        Ok(())
    }).await.map_err(|_|i18n_error::code("INVENTORY_CHANGES_ACK_TASK_FAILED"))?
}
#[tauri::command]
async fn account_profiles(
    app: tauri::AppHandle,
) -> Result<Vec<account_scope::Profile>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = diagnostics::perf_scope("account_profiles");
        app.state::<AppState>()
            .0
            .lock()
            .map_err(|_| i18n_error::code("DB_LOCK_FAILED"))?
            .account_profiles()
    })
    .await
    .map_err(|_| i18n_error::code("ACCOUNT_PROFILES_TASK_FAILED"))?
}
#[tauri::command]
async fn select_account(scope:String,expected_scope:Option<String>,app:tauri::AppHandle)->Result<Option<collection::Snapshot>,String>{
    tauri::async_runtime::spawn_blocking(move||{
        let _perf=diagnostics::perf_scope("select_account");
        app.state::<collector::Collector>().select_account(&app,&scope,expected_scope.as_deref())
    }).await.map_err(|_|i18n_error::code("ACCOUNT_SELECT_TASK_FAILED"))?
}
#[tauri::command]
async fn set_collection_favorite(id:String,enabled:bool,expected_scope:Option<String>,app:tauri::AppHandle)->Result<collection::Snapshot,String>{
    tauri::async_runtime::spawn_blocking(move||{
        let _perf=diagnostics::perf_scope("set_collection_favorite");
        if !collection::catalog_arc()?.items.iter().any(|item| item.id==id) {return Err(i18n_error::code("CATALOG_ITEM_NOT_FOUND"));}
        let state=app.state::<AppState>();
        let db=state.0.lock().map_err(|_| i18n_error::code("DB_LOCK_FAILED"))?;
        db.with_expected_scope(expected_scope.as_deref(),|db|favorites::set(db,&id,enabled))
    }).await.map_err(|_|i18n_error::code("FAVORITE_UPDATE_TASK_FAILED"))?
}
#[tauri::command]
async fn import_collection(input:String,expected_scope:Option<String>,app:tauri::AppHandle)->Result<collection::Snapshot,String>{
    tauri::async_runtime::spawn_blocking(move||{
        let _perf=diagnostics::perf_scope("import_collection");
        let s=collection::parse(&input)?;
        app.state::<collector::Collector>().mutate_account_storage(&app,expected_scope.as_deref(),|db|db.save_collection(&s))?;
        let _=app.emit("collection-updated",());let _=app.emit("ledger-updated",());Ok(s)
    }).await.map_err(|_|i18n_error::code("COLLECTION_IMPORT_TASK_FAILED"))?
}
#[tauri::command]
async fn crafting_plan(
    id: String,
    quantity: u64,
    app: tauri::AppHandle,
) -> Result<collection::Plan, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = diagnostics::perf_scope("crafting_plan");
        let state = app.state::<AppState>();
        let s = state
            .0
            .lock()
            .map_err(|_| i18n_error::code("DB_LOCK_FAILED"))?
            .load_collection()?
            .unwrap_or_default();
        let c = collection::catalog_arc()?;
        collection::plan(&c, &s, &id, quantity)
    })
    .await
    .map_err(|_| i18n_error::code("CRAFTING_PLAN_TASK_FAILED"))?
}
#[tauri::command]
async fn crafting_tree(
    id: String,
    quantity: u64,
    app: tauri::AppHandle,
) -> Result<workshop::TreePlan, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = diagnostics::perf_scope("crafting_tree");
        let state = app.state::<AppState>();
        let s = state
            .0
            .lock()
            .map_err(|_| i18n_error::code("DB_LOCK_FAILED"))?
            .load_collection()?
            .unwrap_or_default();
        let c = collection::catalog_arc()?;
        workshop::build(&c, &s, &id, quantity)
    })
    .await
    .map_err(|_| i18n_error::code("CRAFTING_TREE_TASK_FAILED"))?
}
#[tauri::command]
async fn load_data(app: tauri::AppHandle) -> Result<domain::Dataset, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = diagnostics::perf_scope("load_data");
        let state = app.state::<AppState>();
        let result = state
            .0
            .lock()
            .map_err(|_| i18n_error::code("DB_LOCK_FAILED"))?
            .load();
        result
    })
    .await
    .map_err(|_| i18n_error::code("LEDGER_LOAD_TASK_FAILED"))?
}
#[tauri::command]
async fn import_data(input: String, expected_scope:Option<String>, app:tauri::AppHandle) -> Result<domain::Dataset, String> {
    tauri::async_runtime::spawn_blocking(move||{
        let _perf=diagnostics::perf_scope("import_data");
        let collector=app.state::<collector::Collector>();
        if serde_json::from_str::<serde_json::Value>(&input).ok().is_some_and(|v|v["kind"]=="myframe-backup") {
            let b=backup::decode(&input)?;
            let app_dir = app.path().app_data_dir().ok();
            if let Some(dir) = app_dir.as_deref() {
                backup::preflight_unified_extras(&b, dir)?;
            }
            collector.mutate_account_storage(&app,expected_scope.as_deref(),|db|db.restore_backup(&b))?;
            let _=app.emit("collection-updated",());let _=app.emit("ledger-updated",());
            if let Some(dir) = app_dir.as_deref() {
                let assistant_store = app.try_state::<assistant_sessions::AssistantSessionStore>();
                let restored_todos = backup::restore_unified_extras_with_store(&b, dir, assistant_store.as_deref())?;
                for (safe_scope, payload) in restored_todos {
                    let _ = app.emit(
                        "todo-updated",
                        serde_json::json!({ "scope": safe_scope, "payload": payload }),
                    );
                }
                if b.assistant_sessions_snapshot_b64.is_some() {
                    let _ = app.emit(assistant_sessions::ASSISTANT_SESSIONS_UPDATED_EVENT, ());
                }
            }
            return Ok(b.data);
        }
        let d = domain::parse(&input)?;
        collector.mutate_account_storage(&app,expected_scope.as_deref(),|db|db.save(&d))?;
        Ok(d)
    }).await.map_err(|_|i18n_error::code("LEDGER_IMPORT_TASK_FAILED"))?
}
#[tauri::command]
async fn confirm_trade(input:String,expected_scope:Option<String>,app:tauri::AppHandle)->Result<(),String>{
    tauri::async_runtime::spawn_blocking(move||{
        let _perf=diagnostics::perf_scope("confirm_trade");
        let incoming=domain::parse(&input)?;
        if incoming.trades.len()!=1||!incoming.exchanges.is_empty()||!incoming.general_data_points.is_empty(){return Err(i18n_error::code("CONFIRM_TRADE_SINGLE_ONLY"));}
        let state=app.state::<AppState>();
        let db=state.0.lock().map_err(|_|i18n_error::code("DB_LOCK_FAILED"))?;
        db.require_expected_scope(expected_scope.as_deref())?;
        let mut data=db.load()?;
        let trade=incoming.trades.into_iter().next().unwrap();
        if data.trades.iter().any(|t|t.id==trade.id){return Ok(());}
        if data.exchanges.iter().any(|e|game_events::matches_manual(e,&trade)){return Err(i18n_error::code("CONFIRM_TRADE_ALREADY_RECORDED"));}
        data.trades.push(trade);db.save(&data)
    }).await.map_err(|_|i18n_error::code("CONFIRM_TRADE_TASK_FAILED"))?
}
fn delete_ledger_entry_in_store(
    db: &store::Store,
    id: &str,
    expected_scope: Option<&str>,
) -> Result<serde_json::Value, String> {
    let trimmed = id.trim();
    if trimmed.is_empty() {
        return Err(i18n_error::code("LEDGER_ENTRY_NOT_FOUND"));
    }
    db.require_expected_scope(expected_scope)?;
    let mut data = db.load()?;
    let trades_before = data.trades.len();
    data.trades.retain(|t| t.id != trimmed);
    let exchanges_before = data.exchanges.len();
    data.exchanges.retain(|e| e.id != trimmed);
    let removed = (trades_before - data.trades.len()) + (exchanges_before - data.exchanges.len());
    if removed == 0 {
        return Err(i18n_error::code("LEDGER_ENTRY_NOT_FOUND"));
    }
    db.save(&data)?;
    Ok(serde_json::json!({ "deleted": true, "id": trimmed }))
}

#[tauri::command]
async fn ledger_delete_entry(
    app: tauri::AppHandle,
    id: String,
    expected_scope: Option<String>,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = diagnostics::perf_scope("ledger_delete_entry");
        let result = {
            let state = app.state::<AppState>();
            let db = state
                .0
                .lock()
                .map_err(|_| i18n_error::code("DB_LOCK_FAILED"))?;
            delete_ledger_entry_in_store(&db, &id, expected_scope.as_deref())?
        };
        let _ = app.emit("ledger-updated", ());
        Ok(result)
    })
    .await
    .map_err(|_| i18n_error::code("LEDGER_DELETE_TASK_FAILED"))?
}

#[tauri::command]
async fn load_ledger(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = diagnostics::perf_scope("load_ledger");
        let state = app.state::<AppState>();
        let data = state
            .0
            .lock()
            .map_err(|_| i18n_error::code("DB_LOCK_FAILED"))?
            .load()?;
        let stats = domain::analyze(&data);
        Ok(serde_json::json!({"data": data, "stats": stats}))
    })
    .await
    .map_err(|_| i18n_error::code("LEDGER_STATS_TASK_FAILED"))?
}
#[tauri::command]
async fn analytics(app: tauri::AppHandle) -> Result<domain::Analytics, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = diagnostics::perf_scope("analytics");
        let state = app.state::<AppState>();
        let data = state
            .0
            .lock()
            .map_err(|_| i18n_error::code("DB_LOCK_FAILED"))?
            .load()?;
        Ok(domain::analyze(&data))
    })
    .await
    .map_err(|_| i18n_error::code("ANALYTICS_TASK_FAILED"))?
}
#[tauri::command]
fn set_window_zoom(window: tauri::WebviewWindow, scale: f64) -> Result<(), String> {
    if !scale.is_finite() {
        return Err(i18n_error::code("WINDOW_ZOOM_INVALID"));
    }
    let clamped = scale.clamp(0.70, 1.50);
    window.set_zoom(clamped).map_err(|e| e.to_string())
}
#[tauri::command]
async fn export_data(kind:String,expected_scope:Option<String>,window:tauri::WebviewWindow,app:tauri::AppHandle)->Result<Option<String>,String>{
    #[cfg(windows)]let owner=window.hwnd().map_err(|_|i18n_error::code("WINDOW_HANDLE_UNAVAILABLE"))?.0 as usize;
    #[cfg(not(windows))]let owner=0usize;
    tauri::async_runtime::spawn_blocking(move||{
        let _perf=diagnostics::perf_scope("export_data");
        let (json,name)={
            let state=app.state::<AppState>();
            let db=state.0.lock().map_err(|_|i18n_error::code("DB_LOCK_FAILED"))?;
            db.require_expected_scope(expected_scope.as_deref())?;
            match kind.as_str(){
                "backup"=>{
                    let dir=app.path().app_data_dir().map_err(|e|e.to_string())?;
                    (db.export_unified_backup(&dir)?,"myframe-backup.json")
                }
                "inventory"=>(serde_json::to_string_pretty(&db.load_collection()?.ok_or_else(||i18n_error::code("EXPORT_NO_COLLECTION_DATA"))?).map_err(|e|e.to_string())?,"myframe-inventory.json"),
                "arbitration-json"=>(serde_json::to_string_pretty(&arbitration_history::all(&db,&db.active_scope()?)?).map_err(|e|e.to_string())?,"myframe-arbitrations.json"),
                "stats-csv"=>(stats_export::stats(&db.load()?),"myframe-stats.csv"),
                "trades-csv"=>(stats_export::trades(&db.load()?)?,"myframe-trades.csv"),
                _=>return Err(i18n_error::code("EXPORT_KIND_INVALID"))
            }
        };
        let Some(path)=save_dialog::choose(owner,name)? else{return Ok(None)};
        backup::write(&path,&json)?;
        Ok(Some(path.to_string_lossy().into_owned()))
    }).await.map_err(|_|i18n_error::code("EXPORT_TASK_FAILED"))?
}
#[tauri::command]
fn open_wiki(url: String) -> Result<(), String> {
    let parsed = reqwest::Url::parse(&url).map_err(|e| e.to_string())?;
    if parsed.scheme() != "https" || !matches!(parsed.host_str(), Some("warframe.huijiwiki.com" | "wiki.warframe.com")) || !parsed.username().is_empty() || parsed.password().is_some() || parsed.port().is_some() {
        return Err("Unsupported Wiki URL".into());
    }
    open_browser_url(&parsed)
}
fn reference_url(url: &str) -> Result<reqwest::Url, String> {
    if url.len() > 2048 {
        return Err("Reference URL too long".into());
    }
    let parsed = reqwest::Url::parse(url).map_err(|e| e.to_string())?;
    let host_ok = matches!(
        parsed.host_str(),
        Some(
            "overframe.gg"
                | "www.overframe.gg"
                | "bilibili.com"
                | "www.bilibili.com"
                | "b23.tv"
                | "youtube.com"
                | "www.youtube.com"
                | "youtu.be"
                | "reddit.com"
                | "www.reddit.com"
                | "old.reddit.com"
                | "warframe.huijiwiki.com"
                | "wiki.warframe.com"
                | "warframe.fandom.com"
                | "warframe.market"
                | "riven.market"
                | "forums.warframe.com"
                | "www.warframe.com"
        )
    );
    if parsed.scheme() != "https"
        || !host_ok
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.port().is_some()
    {
        return Err("Unsupported reference URL".into());
    }
    Ok(parsed)
}
#[tauri::command]
fn open_reference_url(url: String) -> Result<(), String> {
    open_browser_url(&reference_url(&url)?)
}
#[cfg(test)]
mod reference_url_tests {
    use super::reference_url;
    #[test]
    fn allows_known_warframe_community_and_wiki_hosts() {
        for url in [
            "https://overframe.gg/build/123456/",
            "https://www.bilibili.com/video/BV1xx411c7mD",
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://www.reddit.com/r/Warframe/comments/abc/build/",
            "https://warframe.huijiwiki.com/wiki/Torid",
            "https://wiki.warframe.com/w/Torid",
        ] {
            assert!(reference_url(url).is_ok(), "expected allow: {url}");
        }
        for bad in [
            "http://overframe.gg/build/1",
            "https://evil.example.com/phish",
            "https://user:pass@overframe.gg/build/1",
            "https://overframe.gg:8443/build/1",
            "javascript:alert(1)",
        ] {
            assert!(reference_url(bad).is_err(), "expected reject: {bad}");
        }
    }
}
#[tauri::command]
fn open_riven_source(url:String)->Result<(),String>{open_browser_url(&riven_source_url(&url)?)}
fn riven_source_url(url:&str)->Result<reqwest::Url,String>{
 let parsed=reqwest::Url::parse(url).map_err(|_|i18n_error::code("RIVEN_SOURCE_URL_INVALID"))?;
 let path_ok=match parsed.host_str(){Some("warframe.market")=>parsed.path().starts_with("/auction/"),Some("riven.market")=>parsed.path().starts_with("/profile/")||parsed.path().starts_with("/list/"),_=>false};
 let queries_ok=parsed.query_pairs().all(|(key,value)|matches!(key.as_ref(),"riven"|"platform")&&!value.is_empty()&&value.len()<=100&&value.bytes().all(|c|c.is_ascii_alphanumeric()||b"_-.".contains(&c)));
 let fragment_ok=parsed.fragment().is_none_or(|value|value.strip_prefix("riven_").is_some_and(|id|!id.is_empty()&&id.len()<=100&&id.bytes().all(|c|c.is_ascii_digit())));
 if url.len()>2048||parsed.scheme()!="https"||!path_ok||!parsed.username().is_empty()||parsed.password().is_some()||parsed.port().is_some()||!queries_ok||!fragment_ok{return Err(i18n_error::code("RIVEN_SOURCE_URL_UNVERIFIED"));}Ok(parsed)
}
#[tauri::command]
fn open_riven_market(url:String)->Result<(),String>{
    open_browser_url(&riven_market_url(&url)?)
}
fn riven_market_url(url:&str)->Result<reqwest::Url,String>{
    let parsed=reqwest::Url::parse(&url).map_err(|e|e.to_string())?;
    if parsed.scheme()!="https" || parsed.host_str()!=Some("riven.market") || parsed.path()!="/sell" || !parsed.username().is_empty() || parsed.password().is_some() || parsed.port().is_some() || parsed.fragment().is_some() || parsed.query_pairs().count()!=1 || !parsed.query_pairs().all(|(k,v)|k=="import"&&!v.is_empty()&&v.len()<16000&&v.chars().all(|c|c.is_ascii_alphanumeric()||"+/=".contains(c))){return Err("Unsupported Riven.market import URL".into());}
    Ok(parsed)
}
#[cfg(test)]
mod riven_export_url_tests {
    use super::{riven_market_url,riven_source_url};
    #[test]fn actual_public_merged_links_are_openable_in_native_bridge(){let value:serde_json::Value=serde_json::from_str(include_str!("../../tests/fixtures/riven-merged-public.json")).unwrap();let rows=value["similarRivens"].as_array().unwrap();assert_eq!(rows.len(),100);for row in rows{assert!(riven_source_url(row["link"].as_str().unwrap()).is_ok(),"public source link rejected");}}
    #[test]fn public_riven_links_use_verified_routes(){for url in ["https://warframe.market/auction/public-id","https://riven.market/profile/Fixture","https://riven.market/list/PC/Torid#riven_123"]{assert!(riven_source_url(url).is_ok());}for url in ["https://warframe.market.evil.test/auction/id","https://user@riven.market/profile/Test","https://riven.market/sell?import=private","https://riven.market/profile/Test?next=https://example.com","file:///C:/test"]{assert!(riven_source_url(url).is_err());}}
    #[test]
    fn only_accepts_riven_market_import_destination(){
        assert!(riven_market_url("https://riven.market/sell?import=e30%3D").is_ok());
        for url in ["http://riven.market/sell?import=e30=","https://riven.market.evil.test/sell?import=e30=","https://riven.market/sell?import=e30=&next=other","https://riven.market/sell?import=","https://user@riven.market/sell?import=e30=","https://riven.market/login?import=e30=","https://riven.market/sell?import=e30=#other"] {assert!(riven_market_url(url).is_err(),"{url}");}
    }
}
#[tauri::command]
fn open_market_account_link(url:String)->Result<(),String>{
    if !["https://warframe.market/auth/signin","https://warframe.market/auth/registration","https://warframe.market/settings/account"].contains(&url.as_str()){return Err("Unsupported market account URL".into());}
    open_browser_url(&reqwest::Url::parse(&url).map_err(|e|e.to_string())?)
}
fn voice_engine_url(url:&str)->Result<reqwest::Url,String>{
    if !["https://aistudio.google.com/docs/speech-generation","https://github.com/fishaudio/fish-speech/releases","https://github.com/ggml-org/whisper.cpp/releases","https://github.com/k2-fsa/sherpa-onnx/releases","https://docs.siliconflow.cn/cn/api-reference/audio/create-speech"].contains(&url){return Err("Unsupported voice engine URL".into());}
    reqwest::Url::parse(url).map_err(|e|e.to_string())
}
#[tauri::command]
fn open_voice_engine_link(url:String)->Result<(),String>{
    open_browser_url(&voice_engine_url(&url)?)
}
#[cfg(test)]
mod voice_engine_url_tests {
    use super::voice_engine_url;
    #[test]
    fn voice_engine_allowlist_includes_sherpa_onnx_and_rejects_unknown_urls() {
        for url in [
            "https://aistudio.google.com/docs/speech-generation",
            "https://github.com/fishaudio/fish-speech/releases",
            "https://github.com/ggml-org/whisper.cpp/releases",
            "https://github.com/k2-fsa/sherpa-onnx/releases",
            "https://docs.siliconflow.cn/cn/api-reference/audio/create-speech",
        ] {
            assert!(voice_engine_url(url).is_ok(), "{url}");
        }
        for bad in [
            "https://example.com/releases",
            "http://github.com/k2-fsa/sherpa-onnx/releases",
            "https://github.com/k2-fsa/sherpa-onnx/releases?next=evil",
        ] {
            assert!(voice_engine_url(bad).is_err(), "{bad}");
        }
    }
}

fn open_browser_url(parsed:&reqwest::Url)->Result<(),String>{
    #[cfg(windows)]
    {
        use windows::core::HSTRING;
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let target = HSTRING::from(parsed.as_str());
        let result = unsafe { ShellExecuteW(None, windows::core::w!("open"), &target, None, None, SW_SHOWNORMAL) };
        if result.0 as isize <= 32 { return Err("Failed to open default browser".into()); }
    }
    Ok(())
}
fn humanize_backend_error(raw: &str, is_zh: bool) -> String {
    i18n_error::human_fallback_for_lang(raw, is_zh)
}

fn format_recovery_error_dialog(message: &str, is_zh: bool) -> (String, String) {
    let readable = humanize_backend_error(message, is_zh);
    if is_zh {
        (
            "TennoLedger · 更新恢复失败".to_owned(),
            format!(
                "更新恢复失败：{readable}\n\n如持续无法启动，请检查安装目录下的 .tennoledger-update 文件夹或重新安装。"
            ),
        )
    } else {
        (
            "TennoLedger - Update Recovery Failed".to_owned(),
            format!(
                "Update recovery failed: {readable}\n\nIf the app still fails to start, inspect the .tennoledger-update folder in the installation directory or reinstall."
            ),
        )
    }
}

#[cfg(windows)]
fn show_recovery_error(message: &str) {
    use windows::{
        core::HSTRING,
        Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK},
    };
    let (title_text, body_text) =
        format_recovery_error_dialog(message, pre_build::is_chinese_os_ui_language());
    let title = HSTRING::from(title_text);
    let body = HSTRING::from(body_text);
    unsafe {
        let _ = MessageBoxW(None, &body, &title, MB_OK | MB_ICONERROR);
    }
}
#[cfg(not(windows))]
fn show_recovery_error(message: &str) {
    let (_, body) = format_recovery_error_dialog(message, false);
    eprintln!("{body}");
}
fn main() {
    diagnostics::install_panic_hook();
    if !pre_build::should_skip_incremental_recovery(pre_build::is_pre_build()) {
        match incremental_update::recover_if_needed() {
            Ok(true) => return,
            Ok(false) => {}
            Err(error) => {
                show_recovery_error(&error);
                eprintln!("Update recovery failed: {error}");
                return;
            }
        }
    }
    let _instance=match single_instance::acquire(){Ok(Some(guard))=>guard,Ok(None)=>return,Err(error)=>{eprintln!("{error}");std::process::exit(1);}};
    #[cfg(windows)]
    toolkit_toast::ensure_process_aumid();
    let args:Vec<String>=std::env::args().collect();
    let acceptance=match acceptance_profile::parse(&args){Ok(value)=>value,Err(error)=>{eprintln!("{error}");std::process::exit(2);}};
    let isolated=acceptance.is_some();
    let mut context=tauri::generate_context!();
    if let Some(ref identifier) = acceptance {
        context.config_mut().identifier = identifier.clone();
        context.config_mut().plugins.0.insert("updater".into(),pre_build::disabled_updater_config());
        for window in &mut context.config_mut().app.windows {
            if pre_build::is_pre_build() {
                window.title = pre_build::window_title(&window.title, true);
            }
            window.title.push_str(pre_build::WINDOW_TITLE_ACCEPTANCE_SUFFIX);
        }
    } else if pre_build::is_pre_build() {
        let pre_identifier = pre_build::resolved_identifier(&context.config().identifier, true);
        context.config_mut().identifier = pre_identifier;
        context.config_mut().plugins.0.insert("updater".into(), pre_build::disabled_updater_config());
        for window in &mut context.config_mut().app.windows {
            window.title = pre_build::window_title(&window.title, true);
        }
    }
    match portable::apply(&mut context,isolated,&args){
        Ok(true)=>{
            if let Some(cache_dir)=portable::catalog_cache_dir(){
                collection::catalog_cache::set_override_dir(cache_dir);
            }
            #[cfg(windows)]
            if let Some(notifications_dir)=portable::notifications_dir(){
                toolkit_toast::set_notifications_dir(notifications_dir);
            }
        }
        Ok(false)=>{
            if let Some(ref acceptance_id) = acceptance {
                if let Some(local_root) = pre_build::default_local_data_root() {
                    let acc_cache_dir = pre_build::catalog_cache_dir(&local_root, acceptance_id, false);
                    collection::catalog_cache::set_override_dir(acc_cache_dir);
                    #[cfg(windows)]
                    {
                        let acc_notify_dir = pre_build::notifications_dir(&local_root, acceptance_id, false);
                        toolkit_toast::set_notifications_dir(acc_notify_dir);
                    }
                }
            } else if pre_build::is_pre_build() {
                if let Some(local_root) = pre_build::default_local_data_root() {
                    let pre_cache_dir = pre_build::catalog_cache_dir(
                        &local_root,
                        pre_build::BASE_IDENTIFIER,
                        true,
                    );
                    collection::catalog_cache::set_override_dir(pre_cache_dir);
                    #[cfg(windows)]
                    {
                        let pre_notify_dir = pre_build::notifications_dir(
                            &local_root,
                            pre_build::BASE_IDENTIFIER,
                            true,
                        );
                        toolkit_toast::set_notifications_dir(pre_notify_dir);
                    }
                }
            }
        }
        Err(error)=>{
            portable::show_startup_error(&error);
            eprintln!("{error}");
            std::process::exit(3);
        }
    }
    #[cfg(feature="diagnostics")] update_fixture::apply(&mut context).expect("invalid updater acceptance fixture");
    reference_pack::attach(&mut context);
    tauri::Builder::default()
        .manage(incremental_update::Service::default())
        .manage(assistant_proxy::AssistantProxyState::new().expect("assistant proxy client init failed"))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .on_window_event(|window, event| {
            // A confirmed main-window close ends synchronization and auxiliary
            // windows too. Closing an arbitration/overlay window stays local.
            if window.label() == "main" {
                match event {
                    tauri::WindowEvent::CloseRequested { .. } => {
                        if app_preferences::cached_close_action()
                            == app_preferences::CloseAction::Ask
                        {
                            if let Some(main) = window.app_handle().get_webview_window("main") {
                                app_preferences::reveal_main_window(&main);
                            }
                        }
                    }
                    tauri::WindowEvent::Destroyed => {
                        window.app_handle().exit(0);
                    }
                    _ => {}
                }
            } else if window.label() == "arbitration-live" {
                match event {
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        let _ = window.hide();
                        let _ = window.app_handle().emit("arbitration-updated", ());
                    }
                    tauri::WindowEvent::Destroyed => {
                        let _ = window.app_handle().emit("arbitration-updated", ());
                    }
                    tauri::WindowEvent::Resized(size) if size.width == 0 && size.height == 0 => {
                        let _ = window.app_handle().emit("arbitration-updated", ());
                    }
                    _ => {}
                }
            } else if window.label() == todo_hud::HUD_WINDOW_LABEL {
                match event {
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        let _ = window.hide();
                        let _ = window
                            .app_handle()
                            .emit("todo-hud-state", serde_json::json!({ "open": false }));
                    }
                    tauri::WindowEvent::Destroyed => {
                        let _ = window
                            .app_handle()
                            .emit("todo-hud-state", serde_json::json!({ "open": false }));
                    }
                    _ => {}
                }
            } else if window.label() == ducats_hud::DUCATS_HUD_WINDOW_LABEL {
                match event {
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        let _ = window.hide();
                        let _ = window
                            .app_handle()
                            .emit("ducats-hud-state", serde_json::json!({ "open": false }));
                    }
                    tauri::WindowEvent::Destroyed => {
                        let _ = window
                            .app_handle()
                            .emit("ducats-hud-state", serde_json::json!({ "open": false }));
                    }
                    _ => {}
                }
            } else if window.label() == ordis_float::ORDIS_WINDOW_LABEL {
                match event {
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        ordis_float::clear_float_hwnd();
                        let _ = window.hide();
                        let _ = window
                            .app_handle()
                            .emit("ordis-float-state", serde_json::json!({ "hidden": true }));
                    }
                    tauri::WindowEvent::Destroyed => {
                        ordis_float::clear_float_hwnd();
                        let _ = window
                            .app_handle()
                            .emit("ordis-float-state", serde_json::json!({ "hidden": true }));
                    }
                    _ => {}
                }
            }
        })
        .setup(move |app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            menu_scale::ensure_initialized(app.handle());
            diagnostics::initialize(&dir);
            assistant_log::initialize(&dir);
            let prices=price_engine::PriceEngine::open(&dir.join("market-prices.sqlite3")).map_err(std::io::Error::other)?;
            let price_notify_app=app.handle().clone();
            prices.set_notifier(move || { let _ = price_notify_app.emit("market-prices-updated", ()); });
            prices.start();app.manage(prices);
            semantic_embed::init_model_storage(&dir);
            let assistant_sessions = assistant_sessions::AssistantSessionStore::open_in_dir(&dir).map_err(std::io::Error::other)?;
            app.manage(assistant_sessions);
            app.manage(ordis_subtitle_observer::SubtitleObserverState::default());
            let ordis_tools = ordis_tool_store::OrdisToolStore::open_in_dir(&dir).map_err(std::io::Error::other)?;
            app.manage(ordis_tools);
            let db_path = dir.join("myframe.sqlite3");
            let db =
                store::Store::open(&db_path).map_err(std::io::Error::other)?;
            if isolated {db.set_auto_collect(false).map_err(std::io::Error::other)?;}
            let safety = helper_inventory::read_safety(&db.db).unwrap_or_default();
            helper_inventory::sync_cached_safety(safety);
            let prefs=app_preferences::read(&db.db).unwrap_or_default();
            app_preferences::sync_cached(&prefs);
            app_preferences::place_window(app.handle(),&prefs);
            let enabled=db.auto_collect().map_err(std::io::Error::other)?;
            let collector=collector::Collector::default();
            if let Ok(Some(snapshot))=db.load_collection(){collector.restore(&snapshot);}
            app.manage(world_notify::ClientDiagnostics::new(&dir));
            {
                let notify_handle = app.handle().clone();
                std::thread::spawn(move || {
                    world_notify::initialize(&notify_handle);
                });
            }
            todo_hud::initialize(app.handle());
            ordis_float::initialize(app.handle());
            let overlays=Arc::new(overlays::Service::new(&db.db).map_err(std::io::Error::other)?);
            app.manage(AppState(Mutex::new(db)));
            if safety.inventory_safe_mode {
                collector.apply_safety_policy(app.handle(), safety);
            }
            {
                let bak_app = app.handle().clone();
                let bak_db_path = db_path.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(3));
                    if let Ok(guard) = bak_app.state::<AppState>().0.lock() {
                        let _ = guard.refresh_bak(&bak_db_path);
                    }
                });
            }
            app.manage(Arc::clone(&overlays));overlays.start(app.handle().clone());
            app.manage(collector.clone());
            {let state=app.state::<AppState>();let db=state.0.lock().map_err(|_|std::io::Error::other(i18n_error::code("DB_LOCK_FAILED")))?;arbitration_history::recover(&db).map_err(std::io::Error::other)?;}
            let arbitration_capture=Arc::new(arbitration_capture::Capture::new());
            app.manage(Arc::clone(&arbitration_capture));
            arbitration_capture.start(app.handle().clone());
            // Isolated profiles start disabled, but the user can still enable live capture.
            if std::env::var_os("TENNOLEDGER_UPDATE_ACK").is_none(){collector.watch_account(app.handle());}
            let game_events=game_events::Watcher::new();game_events.start(app.handle().clone());app.manage(game_events);
            let world=Arc::new(world::WorldService::new(dir.join("myframe.sqlite3")).map_err(std::io::Error::other)?);
            app.manage(Arc::clone(&world));
            world.start(app.handle().clone());
            market::start_background_session_service(app.handle().clone());
            let args:Vec<String>=std::env::args().collect();
            if let Some(output)=args.iter().position(|a|a=="--notification-smoke-report").and_then(|i|args.get(i+1)).cloned(){
                let app_handle=app.handle().clone();let service=Arc::clone(&world);
                std::thread::spawn(move||{
                    for _ in 0..300 {
                        if app_handle.state::<world_notify::ClientDiagnostics>().ready.load(std::sync::atomic::Ordering::SeqCst) { break; }
                        std::thread::sleep(std::time::Duration::from_millis(100));
                    }
                    if !app_handle.state::<world_notify::ClientDiagnostics>().ready.load(std::sync::atomic::Ordering::SeqCst) {
                        let _=std::fs::write(&output,b"{\"error\":\"frontend-listener-not-ready\"}");return;
                    }
                    std::thread::sleep(std::time::Duration::from_secs(5));
                    let result=service.test_notification(&app_handle);
                    let report=match result{
                        Ok(notice)=>serde_json::json!({"test":"desktop-notification-smoke","nativeAccepted":notice.delivery_error.is_none(),"visualConfirmation":"PENDING_USER","systemState":world_notify::environment(),"notice":notice}),
                        Err(error)=>serde_json::json!({"test":"desktop-notification-smoke","error":error})
                    };
                    let _=std::fs::write(output,serde_json::to_vec_pretty(&report).unwrap_or_default());
                });
            }

            if enabled && std::env::var_os("TENNOLEDGER_UPDATE_ACK").is_none() {
                let collector_handle = app.handle().clone();
                let collector_bg = collector.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(1500));
                    let still_enabled = collector_handle
                        .state::<AppState>()
                        .0
                        .lock()
                        .ok()
                        .and_then(|db| db.auto_collect().ok())
                        .unwrap_or(false);
                    if still_enabled && !collector_bg.status().running {
                        let _ = collector_bg.start(&collector_handle);
                        let status = collector_bg.status();
                        let _ = collector_handle.emit("collector-updated", &status);
                    }
                });
            }
            diagnostics::ready();
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            launcher_language::warframe_launcher_language,
            menu_scale::warframe_menu_scale,
            menu_scale::warframe_set_menu_scale,
            menu_scale::warframe_detect_menu_scale,
            arbitration_capture::arbitration_open_live,
            arbitration_capture::arbitration_hide_live,
            arbitration_capture::arbitration_open_report,
            arbitration_capture::arbitration_capture_status,
            arbitration_capture::arbitration_set_auto_live,
            arbitration_capture::arbitration_history,
            arbitration_capture::arbitration_run,
            arbitration_capture::arbitration_export_run,
            arbitration_capture::arbitration_metadata,
            arbitration_capture::arbitration_delete,
            arbitration_capture::arbitration_node_notes,
            arbitration_capture::arbitration_save_node_note,
            arbitration_capture::arbitration_import_begin,
            arbitration_capture::arbitration_import_chunk,
            arbitration_capture::arbitration_import_finish,
            arbitration_capture::arbitration_import_cancel,
            incremental_update::incremental_peek_status,
            incremental_update::incremental_check,
            incremental_update::incremental_download,
            incremental_update::incremental_install,
            incremental_update::incremental_ready,
            updates::update_configuration,
            updates::update_network_check,
            updates::update_prepare,
            updates::update_resume,
            world_status,
            world_set_subscriptions,
            world_test_notification,
            world_test_bounty_notification,
            world_notify_riven,
            world_notify::world_notification_trace,
            world_notify::ordis_desktop_interruptibility,
            open_wiki,
            open_reference_url,
            open_market_account_link,
            open_voice_engine_link,
            open_riven_market,
            open_riven_source,
            load_data,
            load_ledger,
            ledger_delete_entry,
            import_data,
            confirm_trade,
            export_data,
            analytics,
            load_collection,
            inventory_changes,
            acknowledge_inventory_changes,
            account_profiles,
            select_account,
            import_collection,
            set_collection_favorite,
            crafting_plan,
            crafting_readiness,
            crafting_tree,
            market::market_request,
            market_presence::market_presence,
            market::market_request_scoped,
            market_aleca::market_aleca_prices,
            theme_presets::theme_presets_list,
            theme_presets::theme_presets_save,
            theme_presets::theme_presets_delete,
            theme_presets::theme_presets_open,
            riven_services::riven_similar,
            app_preferences::app_preferences,
            app_preferences::app_set_preferences,
            app_preferences::app_focus_main_window,
            app_preferences::app_diagnostics,
            diagnostics::diagnostics_log_status,
            diagnostics::diagnostics_perf_snapshot,
            diagnostics::diagnostics_client_event,
            diagnostics::diagnostics_export_report,
            diagnostics::diagnostics_open_logs,
            portable::app_open_data_dir,
            set_window_zoom,
            window_capture::capture_warframe_window_image,
            window_capture::capture_authorized_window_image,
            window_capture::get_vision_consent,
            window_capture::set_vision_consent,
            wiki_excerpt::fetch_wiki_article_summary,
            ordis_voice_sidecar::ordis_voice_sidecar_status,
            ordis_voice_sidecar::ordis_voice_sidecar_start,
            ordis_voice_sidecar::ordis_voice_sidecar_stop,
            ordis_voice_sidecar::ordis_voice_sidecar_auth_header,
            ordis_voice_sidecar::ordis_voice_pack_status,
            ordis_voice_sidecar::ordis_voice_pack_download,
            ordis_voice_sidecar::ordis_voice_pack_remove,
            ordis_voice_sidecar::ordis_sapi_tts_synthesize,
            ordis_voice_sidecar::ordis_sherpa_tts_synthesize,
            ordis_voice_sidecar::ordis_sherpa_stt_transcribe,
            audio_session::audio_session_duck,
            audio_session::audio_session_vc_active,
            audio_session::audio_session_output_level,
            audio_session::audio_session_beat_pulse,
            inventory_sync_safety_get,
            inventory_sync_safety_set,
            stats_share::stats_share,
            stats_share::stats_share_save_token,
            stats_share::stats_share_has_token,
            stats_share::stats_share_clear_token,
            game_events::game_recent_trade_finishes,
            overlays::overlay_preferences,
            overlays::overlay_set_preferences,
            overlays::overlay_content,
            overlays::overlay_touch,
            overlays::overlay_close,overlays::overlay_dismiss_notifications,
            overlays::overlay_open_market,
            overlays::overlay_status,
            overlays::overlay_preview,
            trade_receipts::trade_completion_status,
            trade_receipts::trade_completion_intent,
            trade_receipts::trade_completion_result,
            trade_receipts::trade_completion_reset,
            riven_services::riven_history,
            riven_services::riven_market_list,
            market_analytics::market_analytics,
            market_analytics::market_price_quote,
            market_analytics::market_price_warm,
            market_analytics::market_price_feed_status,
            market_analytics::market_price_feed_configure,
            market_analytics::market_price_feed_save_key,
            market_analytics::market_price_feed_clear_key,
            market_analytics::market_price_feed_generate_key,
            market_analytics::market_price_feed_apply_pairing,
            market_analytics::market_price_feed_test,
            market_analytics::market_price_feed_sync_now,
            market::market_login,
            market::market_session,
            market::market_refresh_session,
            market::market_logout,
            collector::collector_status,
            collector::collector_request_refresh,
            collector::collector_set_enabled,
            collector::collector_stderr_tail,
            assistant_proxy::assistant_save_api_key,
            assistant_proxy::assistant_has_api_key,
            assistant_proxy::assistant_clear_api_key,
            assistant_proxy::assistant_save_profile_key,
            assistant_proxy::assistant_clear_profile_key,
            assistant_proxy::assistant_list_saved_key_profiles,
            assistant_proxy::assistant_list_env_key_profiles,
            assistant_proxy::assistant_migrate_legacy_key,
            assistant_proxy::assistant_http_request,
            assistant_proxy::assistant_http_stream,
            assistant_proxy::assistant_http_cancel,
            assistant_log::assistant_log_append,
            assistant_log::assistant_log_tail,
            assistant_log::assistant_log_info,
            assistant_sessions::assistant_session_list,
            assistant_sessions::assistant_session_load,
            assistant_sessions::assistant_session_upsert_turn,
            assistant_sessions::assistant_session_update_cards,
            assistant_sessions::assistant_session_rename,
            assistant_sessions::assistant_session_pin,
            assistant_sessions::assistant_session_delete,
            assistant_sessions::assistant_session_truncate_from,
            assistant_sessions::assistant_loadout_list,
            assistant_sessions::assistant_loadout_save,
            assistant_sessions::assistant_loadout_delete,
            assistant_sessions::assistant_memory_list,
            assistant_sessions::assistant_memory_upsert,
            assistant_sessions::assistant_memory_delete,
            assistant_sessions::assistant_memory_clear,
            assistant_sessions::assistant_memory_search_hybrid,
            assistant_sessions::assistant_memory_touch,
            assistant_sessions::assistant_memory_store_vector,
            assistant_sessions::assistant_memory_supersede,
            assistant_sessions::assistant_session_search_hybrid,
            assistant_sessions::assistant_episode_record,
            assistant_sessions::assistant_episode_list,
            assistant_sessions::assistant_episode_search,
            assistant_sessions::assistant_episode_clear,
            assistant_sessions::ordis_emotion_get,
            assistant_sessions::ordis_emotion_save,
            assistant_sessions::assistant_goal_list,
            assistant_sessions::assistant_goal_upsert,
            assistant_sessions::assistant_goal_update_status,
            assistant_sessions::assistant_goal_delete,
            assistant_sessions::style_store::ordis_style_profile_get,
            assistant_sessions::style_store::ordis_style_profile_upsert,
            assistant_sessions::style_store::ordis_style_seed_quotes,
            assistant_sessions::style_store::ordis_style_upsert_quote,
            assistant_sessions::style_store::ordis_style_search_quotes,
            assistant_sessions::style_store::ordis_style_list_quotes,
            assistant_sessions::style_store::ordis_style_update_quote,
            assistant_sessions::style_store::ordis_style_delete_quote,
            assistant_sessions::style_store::ordis_style_reflection_save,
            assistant_sessions::style_store::ordis_style_reflection_list,
            ordis_subtitle_observer::ordis_style_observer_get_status,
            ordis_subtitle_observer::ordis_style_observer_configure,
            ordis_subtitle_observer::ordis_style_observer_probe_now,
            ordis_tool_store::ordis_custom_tool_list,
            ordis_tool_store::ordis_custom_tool_upsert,
            ordis_tool_store::ordis_custom_tool_delete,
            ordis_tool_store::ordis_custom_tool_set_flags,
            ordis_tool_store::ordis_standing_watcher_list,
            ordis_tool_store::ordis_standing_watcher_upsert,
            ordis_tool_store::ordis_standing_watcher_delete,
            ordis_tool_store::ordis_standing_watcher_record_eval,
            todo_hud::todo_load,
            todo_hud::todo_save,
            todo_hud::todo_emit_notice,
            todo_hud::todo_hud_toggle,
            todo_hud::todo_hud_open,
            todo_hud::todo_hud_hide,
            todo_hud::todo_hud_is_open,
            todo_hud::todo_hud_hotkey_status,
            todo_hud::todo_hud_set_hotkey,
            ducats_hud::ducats_hud_open,
            ducats_hud::ducats_hud_hide,
            ducats_hud::ducats_hud_is_open,
            ordis_float::ordis_float_show,
            ordis_float::ordis_float_hide,
            ordis_float::ordis_float_geometry,
            ordis_float::ordis_float_set_bounds,
            ordis_float::ordis_float_set_hit_regions,
            ordis_float::ordis_float_cursor_pos,
            ordis_float::ordis_float_focus,
            ordis_float::ordis_float_set_shortcut,
            ordis_float::ordis_float_set_ptt_shortcut,
            ordis_float::ordis_float_get_shortcuts,
            ordis_float::ordis_float_list_window_edges,
            ordis_float::ordis_float_set_perched_target,
            ordis_float::ordis_environment_snapshot,
            ordis_float::ordis_open_assistant,
            ordis_float::ordis_set_notification_takeover,
            ordis_float::ordis_open_notice_target,
            semantic_embed::ordis_multilingual_model_status,
            semantic_embed::ordis_multilingual_model_download,
            semantic_embed::ordis_multilingual_model_remove,
            mcp_bridge::mcp_server_start,
            mcp_bridge::mcp_server_get_client_config,
            mcp_bridge::mcp_server_stop,
            mcp_bridge::mcp_server_status,
            mcp_bridge::mcp_server_sync_manifest,
            mcp_bridge::mcp_server_deliver_tool_result,
            mcp_bridge::mcp_client_discover_tools,
            mcp_bridge::mcp_client_call_tool,
            mcp_bridge::mcp_client_cancel
        ])
        .build(context)
        .expect("MyFrame desktop startup failed")
        .run(|app,event|{if matches!(event,tauri::RunEvent::ExitRequested{..}|tauri::RunEvent::Exit){audio_session::restore_on_exit();ordis_voice_sidecar::shutdown();ordis_voice_sidecar::shutdown_sapi_worker();mcp_bridge::shutdown();todo_hud::shutdown();ordis_float::shutdown();market::stop_background_session_service();market_presence::shutdown();if let Some(prices)=app.try_state::<Arc<price_engine::PriceEngine>>(){prices.stop();}if let Some(observer)=app.try_state::<ordis_subtitle_observer::SubtitleObserverState>(){observer.stop();}app.state::<Arc<overlays::Service>>().stop();app.state::<game_events::Watcher>().stop();app.state::<collector::Collector>().stop();app.state::<Arc<world::WorldService>>().stop();world_notify::cleanup(app);}});
}

#[cfg(test)]
mod main_atomic_and_dialog_tests {
    use super::*;

    #[test]
    fn ledger_delete_entry_is_atomic_scope_checked_and_fails_closed() {
        let db = store::Store::open(std::path::Path::new(":memory:")).unwrap();
        let initial = domain::Dataset {
            general_data_points: vec![],
            trades: vec![
                domain::Trade {
                    id: "trade-keep".into(),
                    ts: "2026-12-01T00:00:00.000Z".into(),
                    item_id: "/Lotus/Types/Items/Keep".into(),
                    name: "Keep Item".into(),
                    side: "sale".into(),
                    quantity: 1,
                    platinum: 50,
                    partner: "TennoA".into(),
                    category: String::new(),
                },
                domain::Trade {
                    id: "trade-drop".into(),
                    ts: "2026-12-01T01:00:00.000Z".into(),
                    item_id: "/Lotus/Types/Items/Drop".into(),
                    name: "Drop Item".into(),
                    side: "purchase".into(),
                    quantity: 1,
                    platinum: 25,
                    partner: "TennoB".into(),
                    category: String::new(),
                },
            ],
            exchanges: vec![domain::Exchange {
                id: "ex-drop".into(),
                ts: "2026-12-01T02:00:00.000Z".into(),
                partner: "TennoC".into(),
                kind: "exchange".into(),
                sent: vec![domain::ExchangeItem {
                    item_id: "/Lotus/Types/Items/SentA".into(),
                    quantity: 1,
                }],
                received: vec![domain::ExchangeItem {
                    item_id: "/Lotus/Types/Items/RecvB".into(),
                    quantity: 1,
                }],
                reference_item: None,
            }],
        };
        db.save(&initial).unwrap();

        // Unknown / blank IDs fail closed with LEDGER_ENTRY_NOT_FOUND.
        assert_eq!(
            delete_ledger_entry_in_store(&db, "missing-id", None).unwrap_err(),
            i18n_error::code("LEDGER_ENTRY_NOT_FOUND")
        );
        assert_eq!(
            delete_ledger_entry_in_store(&db, "   ", None).unwrap_err(),
            i18n_error::code("LEDGER_ENTRY_NOT_FOUND")
        );

        // Wrong expected_scope fails closed with ACCOUNT_SWITCHED without deleting.
        let other_scope = format!("acct-v1-{}", "0".repeat(64));
        assert_eq!(
            delete_ledger_entry_in_store(&db, "trade-drop", Some(&other_scope))
                .unwrap_err(),
            i18n_error::code("ACCOUNT_SWITCHED")
        );
        assert_eq!(db.load().unwrap().trades.len(), 2);

        // Valid trade delete removes exact ID and preserves others.
        let res = delete_ledger_entry_in_store(&db, "trade-drop", Some(account_scope::LEGACY)).unwrap();
        assert_eq!(res["deleted"], true);
        assert_eq!(res["id"], "trade-drop");
        let after_trade = db.load().unwrap();
        assert_eq!(after_trade.trades.len(), 1);
        assert_eq!(after_trade.trades[0].id, "trade-keep");

        // Deleting the same ID again fails closed.
        assert_eq!(
            delete_ledger_entry_in_store(&db, "trade-drop", None).unwrap_err(),
            i18n_error::code("LEDGER_ENTRY_NOT_FOUND")
        );

        // Valid exchange delete also works atomically.
        let ex_res = delete_ledger_entry_in_store(&db, "ex-drop", None).unwrap();
        assert_eq!(ex_res["deleted"], true);
        assert_eq!(ex_res["id"], "ex-drop");
        assert!(db.load().unwrap().exchanges.is_empty());
    }

    #[test]
    fn recovery_error_dialog_humanizes_err_codes_and_strips_cjk_in_english() {
        let encoded = i18n_error::code("INC_UPDATE_INSTALL_DIR_INVALID");
        let (en_title, en_body) = format_recovery_error_dialog(&encoded, false);
        assert!(!en_body.contains("ERR::"), "raw ERR:: leaked: {en_body}");
        assert!(en_body.contains("Invalid installation directory"));
        assert!(
            !en_title
                .chars()
                .chain(en_body.chars())
                .any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c)),
            "English recovery dialog leaked CJK"
        );

        let detailed = i18n_error::with_detail("INC_UPDATE_ACK_LOCK_BUSY", "lock held");
        let (zh_title, zh_body) = format_recovery_error_dialog(&detailed, true);
        assert!(zh_title.contains("更新恢复失败"));
        assert!(!zh_body.contains("ERR::"), "raw ERR:: leaked: {zh_body}");
        assert!(zh_body.contains("更新确认锁繁忙"));
        assert!(zh_body.contains("lock held"));

        let unknown = i18n_error::code("INC_UPDATE_SOME_FUTURE_CODE");
        let (_, fallback_en) = format_recovery_error_dialog(&unknown, false);
        assert!(!fallback_en.contains("ERR::"));
        assert!(fallback_en.contains("inc update some future code"));
    }
}
