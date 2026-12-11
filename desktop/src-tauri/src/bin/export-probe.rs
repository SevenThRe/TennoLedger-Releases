//! Actual SQLite -> JSON file -> fresh SQLite round trip; never prints account payloads.
#![allow(dead_code)]
#[allow(dead_code)] #[path = "../i18n_error.rs"] mod i18n_error;
#[cfg(test)]
#[path="../acquisition.rs"] mod acquisition;
#[cfg(test)]
#[path="../inventory_data.rs"] mod inventory_data;
#[cfg(test)]
#[path="../favorites.rs"] mod favorites;

#[path="../account_mastery.rs"] mod account_mastery;
#[path="../riven_inventory.rs"] mod riven_inventory;
#[path="../collection.rs"] mod collection;
#[path="../domain.rs"] mod domain;
#[path="../backup.rs"] mod backup;
#[path="../store.rs"] mod store;
#[path="../account_scope.rs"] mod account_scope;
#[path="../account_signals.rs"] mod account_signals;
#[path="../pre_build.rs"] mod pre_build;
#[path="../app_preferences.rs"] mod app_preferences;
#[path="../theme_presets.rs"] mod theme_presets;
#[path="../trade_receipts.rs"] mod trade_receipts;

mod todo_hud {
    use std::path::Path;

    pub fn sanitize_scope(scope: Option<&str>) -> String {
        scope
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("default")
            .to_string()
    }

    pub fn load_from_dir(_dir: &Path, _scope: Option<&str>) -> Result<String, String> {
        Ok("[]".into())
    }

    pub fn save_to_dir(_dir: &Path, _scope: Option<&str>, _payload: &str) -> Result<(), String> {
        Ok(())
    }

    pub fn check_save_target(_dir: &Path, _scope: Option<&str>) -> Result<(), String> {
        Ok(())
    }

    pub fn save_to_dir_locked(
        _dir: &Path,
        scope: Option<&str>,
        _payload: &str,
    ) -> Result<String, String> {
        Ok(sanitize_scope(scope))
    }

    pub fn validate_payload(payload: &str) -> Result<(), String> {
        let parsed: serde_json::Value = serde_json::from_str(payload)
            .map_err(|_| crate::i18n_error::code("TODO_JSON_INVALID"))?;
        if !parsed.is_array() {
            return Err(crate::i18n_error::code("TODO_JSON_NOT_ARRAY"));
        }
        Ok(())
    }
}

mod assistant_sessions {
    #[cfg(not(test))]
    pub struct AssistantSessionStore;
    #[cfg(not(test))]
    impl AssistantSessionStore {
        pub fn with_paused_connection<T>(
            &self,
            f: impl FnOnce() -> Result<T, String>,
        ) -> Result<T, String> {
            f()
        }
    }

    #[cfg(test)]
    pub struct SessionUpsertInput {
        pub id: String,
        pub title: String,
        pub pinned: Option<bool>,
        pub rolling_summary: Option<String>,
        pub summary_upto_seq: Option<i64>,
        pub created_at_ms: i64,
        pub updated_at_ms: i64,
    }

    #[cfg(test)]
    pub struct SessionSummary {
        pub id: String,
        pub title: String,
    }

    #[cfg(test)]
    pub struct AssistantSessionStore {
        path: std::path::PathBuf,
        db: std::sync::Mutex<Option<rusqlite::Connection>>,
    }

    #[cfg(test)]
    impl AssistantSessionStore {
        pub fn open_in_dir(dir: &std::path::Path) -> Result<Self, String> {
            let path = dir.join("assistant-sessions.sqlite3");
            let conn = rusqlite::Connection::open(&path).map_err(|e| e.to_string())?;
            conn.execute_batch(
                "CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, title TEXT NOT NULL);",
            )
            .map_err(|e| e.to_string())?;
            Ok(Self {
                path,
                db: std::sync::Mutex::new(Some(conn)),
            })
        }

        pub fn with_paused_connection<T>(
            &self,
            f: impl FnOnce() -> Result<T, String>,
        ) -> Result<T, String> {
            let mut guard = self.db.lock().map_err(|e| e.to_string())?;
            let _ = guard.take();
            let res = f();
            if let Ok(conn) = rusqlite::Connection::open(&self.path) {
                let _ = conn.execute_batch(
                    "CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, title TEXT NOT NULL);",
                );
                *guard = Some(conn);
            }
            res
        }

        pub fn upsert_turn(
            &self,
            _scope: Option<&str>,
            session: &SessionUpsertInput,
            _messages: &[()],
        ) -> Result<(), String> {
            let guard = self.db.lock().map_err(|e| e.to_string())?;
            let conn = guard.as_ref().ok_or("closed")?;
            conn.execute(
                "INSERT OR REPLACE INTO sessions(id, title) VALUES(?1, ?2)",
                rusqlite::params![&session.id, &session.title],
            )
            .map_err(|e| e.to_string())?;
            Ok(())
        }

        pub fn list(
            &self,
            _scope: Option<&str>,
            _limit: u32,
            _query: Option<&str>,
        ) -> Result<Vec<SessionSummary>, String> {
            let guard = self.db.lock().map_err(|e| e.to_string())?;
            let conn = guard.as_ref().ok_or("closed")?;
            let mut stmt = conn
                .prepare("SELECT id, title FROM sessions")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |r| {
                    Ok(SessionSummary {
                        id: r.get(0)?,
                        title: r.get(1)?,
                    })
                })
                .map_err(|e| e.to_string())?;
            let mut out = Vec::new();
            for row in rows {
                out.push(row.map_err(|e| e.to_string())?);
            }
            Ok(out)
        }
    }
}

pub struct AppState(pub std::sync::Mutex<store::Store>);
mod helper_inventory {
    pub fn game_pid() -> Option<u32> { None }
}
mod collector {
    #[derive(Default)]
    pub struct Status {
        pub enabled: bool,
        pub running: bool,
        pub code: String,
        pub ocr_gate: String,
        pub account_code: String,
        pub scan_code: String,
        pub scan: serde_json::Value,
        pub last_read_at: Option<String>,
    }
    #[derive(Default)]
    pub struct Collector;
    impl Collector {
        pub fn status(&self) -> Status { Status::default() }
    }
}
#[path="../asset_history.rs"] mod asset_history;
#[path="../inventory_changes.rs"] mod inventory_changes;
#[path="../arbitration_run.rs"] mod arbitration_run;
#[path="../arbitration_history.rs"] mod arbitration_history;
mod game_events {
    pub(crate) fn initialize(db: &rusqlite::Connection) -> Result<(), String> {
        db.execute_batch("CREATE TABLE IF NOT EXISTS confirmed_game_events(scope TEXT NOT NULL,id TEXT NOT NULL,kind TEXT NOT NULL,payload TEXT NOT NULL,captured_at TEXT NOT NULL,PRIMARY KEY(scope,id));").map_err(|e|e.to_string())
    }
}
fn main()->Result<(),Box<dyn std::error::Error>>{
    let path=std::path::PathBuf::from(std::env::var_os("APPDATA").ok_or("APPDATA missing")?).join("org.myframe.desktop/myframe.sqlite3");
    let db=rusqlite::Connection::open_with_flags(path,rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.execute_batch("BEGIN")?;
    use rusqlite::OptionalExtension;
    let data:Option<String>=db.query_row("SELECT payload FROM documents WHERE id=1",[],|r|r.get(0)).optional()?;
    let inventory:Option<String>=db.query_row("SELECT payload FROM collection WHERE id=1",[],|r|r.get(0)).optional()?;
    let data=match data{Some(s)=>domain::parse(&s)?,None=>Default::default()};
    let inventory=inventory.map(|s|collection::parse(&s)).transpose()?;
    db.execute_batch("COMMIT")?;
    let expected=serde_json::to_value((&data,&inventory))?;
    let json=backup::encode(data,inventory)?;
    struct Output(std::path::PathBuf);impl Drop for Output{fn drop(&mut self){let _=std::fs::remove_file(&self.0);}}
    let output=Output(std::env::temp_dir().join(format!("myframe-export-roundtrip-{}-{}.json",std::process::id(),chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default())));
    backup::write(&output.0,&json)?;
    let restored=backup::decode(&std::fs::read_to_string(&output.0)?)?;
    let mut target=store::Store::open(std::path::Path::new(":memory:"))?;
    target.restore_backup(&restored)?;
    let actual=serde_json::to_value((target.load()?,target.load_collection()?))?;
    if actual!=expected{return Err("Backup round trip changed data".into());}
    println!("{}",serde_json::json!({"status":"PASS_FILE_AND_SQLITE_ROUNDTRIP","bytes":json.len(),"countEntries":restored.collection.as_ref().map(|s|s.counts.len()),"rankEntries":restored.collection.as_ref().map(|s|s.ranks.len()),"trades":restored.data.trades.len(),"points":restored.data.general_data_points.len()}));
    Ok(())
}
