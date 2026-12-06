#![allow(dead_code)]
#[allow(dead_code)] #[path = "../i18n_error.rs"] mod i18n_error;
#[path="../pre_build.rs"] mod pre_build;
#[cfg(windows)] #[path="../toolkit_toast.rs"] mod toolkit_toast;
#[path="../world.rs"] mod world;
#[path="../world_notify.rs"] mod world_notify;

mod collection {
    pub mod catalog_cache {
        pub const BUNDLED_CATALOG_JSON: &str = include_str!("../../../public/catalog.json");
    }
}

// CLI probe never invokes Tauri AppHandle notification delivery; minimal shims satisfy crate-root references.
pub struct AppState(pub std::sync::Mutex<ProbeStore>);
pub struct ProbeStore;
impl ProbeStore {
    pub fn active_scope(&self) -> Result<String, String> { Ok(String::new()) }
    pub fn require_expected_scope(&self, _expected: Option<&str>) -> Result<String, String> { Ok(String::new()) }
}
mod helper_inventory {
    pub fn game_pid() -> Option<u32> { None }
}
mod overlays {
    pub struct Service;
    impl Service {
        pub fn show(&self, _app: &tauri::AppHandle, _kind: &str, _payload: serde_json::Value, _preview: bool) -> Result<(), String> {
            Ok(())
        }
    }
}
mod ordis_float {
    pub fn is_notification_takeover_active(_app: &tauri::AppHandle) -> bool { false }
}
fn main()->Result<(),String>{
    let output=std::env::args().nth(1).ok_or("Pass a public-world-status JSON output path")?;
    let path=std::env::temp_dir().join(format!("myframe-world-probe-{}-{}.sqlite3",std::process::id(),chrono::Utc::now().timestamp_millis()));
    let result=(||{
        let service=world::WorldService::new(path.clone())?;
        let status=service.refresh_once()?;
        let result=serde_json::json!({"stale":status.stale,"updatedAt":status.updated_at,"fissures":status.fissures.len(),"alerts":status.alerts.len(),"arbitrations":status.arbitrations.len(),"highValue":status.arbitrations.iter().filter(|e|matches!(e.rating.as_deref(),Some("S"|"A"))).count(),"cycles":status.cycles.len(),"bounties":status.bounties.len(),"sources":status.sources});
        let output=std::path::PathBuf::from(output);
        if let Some(parent)=output.parent(){std::fs::create_dir_all(parent).map_err(|e|e.to_string())?;}
        std::fs::write(output,serde_json::to_vec_pretty(&status).map_err(|e|e.to_string())?).map_err(|e|e.to_string())?;
        println!("{}",result);
        if status.stale{return Err("Official public feed was not validated as fresh".into());}
        Ok(())
    })();
    for suffix in ["","-wal","-shm"]{let _=std::fs::remove_file(format!("{}{suffix}",path.display()));}
    result
}
