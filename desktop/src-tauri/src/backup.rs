use crate::{collection, domain};
use base64::Engine;
use flate2::{read::GzDecoder, write::GzEncoder, Compression};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::path::Path;

const MAX_ASSISTANT_SNAPSHOT_BYTES: usize = 64 * 1024 * 1024;
const MAX_TODO_SCOPES: usize = 128;
const MAX_THEME_PRESETS: usize = 50;
const SQLITE_HEADER_MAGIC: &[u8; 16] = b"SQLite format 3\0";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradeReceiptBackup {
    pub event: String,
    pub order_id: String,
    pub account: String,
    pub platform: String,
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub updated_at: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfirmedGameEventBackup {
    pub id: String,
    pub kind: String,
    pub payload: String,
    pub captured_at: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountBackup {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inventory_changes: Option<crate::inventory_changes::Changes>,
    pub account_scope: String,
    pub data: domain::Dataset,
    pub collection: Option<collection::Snapshot>,
    #[serde(default)]
    pub arbitration_runs: Vec<crate::arbitration_run::Run>,
    #[serde(default)]
    pub arbitration_node_notes: BTreeMap<String, String>,
    #[serde(default)]
    pub trade_receipts: Vec<TradeReceiptBackup>,
    #[serde(default)]
    pub confirmed_game_events: Vec<ConfirmedGameEventBackup>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Backup {
    pub kind: String,
    pub schema_version: u32,
    pub exported_at: String,
    #[serde(flatten)]
    pub data: domain::Dataset,
    pub collection: Option<collection::Snapshot>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_account_scope: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub accounts: Option<Vec<AccountBackup>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub todos: Option<BTreeMap<String, serde_json::Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub themes: Option<Vec<crate::theme_presets::ThemePreset>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub assistant_sessions_snapshot_b64: Option<String>,
}

pub fn encode(
    data: domain::Dataset,
    collection: Option<collection::Snapshot>,
) -> Result<String, String> {
    serde_json::to_string_pretty(&Backup {
        kind: "myframe-backup".into(),
        schema_version: 1,
        exported_at: chrono::Utc::now().to_rfc3339(),
        data,
        collection,
        active_account_scope: None,
        accounts: None,
        todos: None,
        themes: None,
        assistant_sessions_snapshot_b64: None,
    })
    .map_err(|e| e.to_string())
}

pub fn encode_accounts(
    data: domain::Dataset,
    collection: Option<collection::Snapshot>,
    active: String,
    accounts: Vec<AccountBackup>,
) -> Result<String, String> {
    serde_json::to_string_pretty(&Backup {
        kind: "myframe-backup".into(),
        schema_version: 2,
        exported_at: chrono::Utc::now().to_rfc3339(),
        data,
        collection,
        active_account_scope: Some(active),
        accounts: Some(accounts),
        todos: None,
        themes: None,
        assistant_sessions_snapshot_b64: None,
    })
    .map_err(|e| e.to_string())
}

fn collect_todos_from_dir(dir: &Path) -> BTreeMap<String, serde_json::Value> {
    let mut out = BTreeMap::new();
    let Ok(entries) = std::fs::read_dir(dir) else {
        return out;
    };
    for entry in entries.flatten() {
        if out.len() >= MAX_TODO_SCOPES {
            break;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(rest) = name.strip_prefix("todos-") else {
            continue;
        };
        let Some(raw_scope) = rest.strip_suffix(".json") else {
            continue;
        };
        let scope = crate::todo_hud::sanitize_scope(Some(raw_scope));
        if let Ok(text) = crate::todo_hud::load_from_dir(dir, Some(&scope)) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&text) {
                if val.is_array() {
                    out.insert(scope, val);
                }
            }
        }
    }
    out
}

fn collect_themes_from_dir(dir: &Path) -> Vec<crate::theme_presets::ThemePreset> {
    let Ok(lib) = crate::theme_presets::list_at(dir) else {
        return Vec::new();
    };
    lib.files
        .into_iter()
        .take(MAX_THEME_PRESETS)
        .filter_map(|file| serde_json::from_str::<crate::theme_presets::ThemePreset>(&file.content).ok())
        .collect()
}

fn snapshot_assistant_sessions(dir: &Path) -> Option<String> {
    let db_path = dir.join("assistant-sessions.sqlite3");
    if !db_path.is_file() {
        return None;
    }
    let conn = rusqlite::Connection::open(&db_path).ok()?;
    let _ = conn.execute_batch("PRAGMA busy_timeout=3000;");
    let tmp = dir.join(format!(
        ".assistant-sessions-snap-{}-{}.tmp",
        std::process::id(),
        chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
    ));
    let _ = std::fs::remove_file(&tmp);
    let vacuum_ok = conn
        .execute("VACUUM INTO ?1", [tmp.to_string_lossy().as_ref()])
        .is_ok();
    drop(conn);
    if !vacuum_ok {
        let _ = std::fs::remove_file(&tmp);
        return None;
    }
    let bytes = (|| -> Option<Vec<u8>> {
        let mut raw = Vec::new();
        std::fs::File::open(&tmp)
            .ok()?
            .take((MAX_ASSISTANT_SNAPSHOT_BYTES + 1) as u64)
            .read_to_end(&mut raw)
            .ok()?;
        if raw.len() > MAX_ASSISTANT_SNAPSHOT_BYTES || !raw.starts_with(SQLITE_HEADER_MAGIC) {
            return None;
        }
        Some(raw)
    })();
    let _ = std::fs::remove_file(&tmp);
    let raw = bytes?;
    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(&raw).ok()?;
    let compressed = encoder.finish().ok()?;
    Some(base64::engine::general_purpose::STANDARD.encode(compressed))
}

fn decode_assistant_snapshot(b64: &str) -> Result<Vec<u8>, String> {
    let compressed = base64::engine::general_purpose::STANDARD
        .decode(b64.trim())
        .map_err(|_| crate::i18n_error::code("BACKUP_FORMAT_INVALID"))?;
    let decoder = GzDecoder::new(compressed.as_slice());
    let mut raw = Vec::new();
    decoder
        .take((MAX_ASSISTANT_SNAPSHOT_BYTES + 1) as u64)
        .read_to_end(&mut raw)
        .map_err(|_| crate::i18n_error::code("BACKUP_FORMAT_INVALID"))?;
    if raw.len() > MAX_ASSISTANT_SNAPSHOT_BYTES || !raw.starts_with(SQLITE_HEADER_MAGIC) {
        return Err(crate::i18n_error::code("BACKUP_FORMAT_INVALID"));
    }
    Ok(raw)
}

pub fn encode_unified(
    data: domain::Dataset,
    collection: Option<collection::Snapshot>,
    active: String,
    accounts: Vec<AccountBackup>,
    app_data_dir: &Path,
) -> Result<String, String> {
    let todos = collect_todos_from_dir(app_data_dir);
    let themes = collect_themes_from_dir(app_data_dir);
    let assistant_sessions_snapshot_b64 = snapshot_assistant_sessions(app_data_dir);
    serde_json::to_string_pretty(&Backup {
        kind: "myframe-backup".into(),
        schema_version: 3,
        exported_at: chrono::Utc::now().to_rfc3339(),
        data,
        collection,
        active_account_scope: Some(active),
        accounts: Some(accounts),
        todos: Some(todos),
        themes: Some(themes),
        assistant_sessions_snapshot_b64,
    })
    .map_err(|e| e.to_string())
}

pub fn preflight_unified_extras(b: &Backup, app_data_dir: &Path) -> Result<(), String> {
    if let Some(todos) = &b.todos {
        for (scope, list) in todos {
            let payload = serde_json::to_string(list).map_err(|e| e.to_string())?;
            crate::todo_hud::validate_payload(&payload)?;
            crate::todo_hud::check_save_target(app_data_dir, Some(scope))?;
        }
    }
    if let Some(themes) = &b.themes {
        crate::theme_presets::check_save_capacity(app_data_dir, themes)?;
    }
    if let Some(snapshot_b64) = &b.assistant_sessions_snapshot_b64 {
        let raw = decode_assistant_snapshot(snapshot_b64)?;
        std::fs::create_dir_all(app_data_dir).map_err(|e| e.to_string())?;
        let tmp = app_data_dir.join(format!(
            ".assistant-sessions-preflight-{}-{}.tmp",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        write_bytes(&tmp, &raw)?;
        let ok = rusqlite::Connection::open(&tmp)
            .ok()
            .and_then(|conn| {
                conn.query_row("PRAGMA integrity_check(1)", [], |r| r.get::<_, String>(0))
                    .ok()
            })
            .is_some_and(|res| res.eq_ignore_ascii_case("ok"));
        let _ = std::fs::remove_file(&tmp);
        if !ok {
            return Err(crate::i18n_error::code("BACKUP_FORMAT_INVALID"));
        }
    }
    Ok(())
}

pub fn restore_unified_extras(b: &Backup, app_data_dir: &Path) -> Result<(), String> {
    restore_unified_extras_with_store(b, app_data_dir, None).map(|_| ())
}

pub fn restore_unified_extras_with_store(
    b: &Backup,
    app_data_dir: &Path,
    assistant_store: Option<&crate::assistant_sessions::AssistantSessionStore>,
) -> Result<Vec<(String, String)>, String> {
    std::fs::create_dir_all(app_data_dir).map_err(|e| e.to_string())?;
    preflight_unified_extras(b, app_data_dir)?;
    let mut restored_todos = Vec::new();
    if let Some(todos) = &b.todos {
        for (scope, list) in todos {
            let payload = serde_json::to_string(list).map_err(|e| e.to_string())?;
            let safe_scope =
                crate::todo_hud::save_to_dir_locked(app_data_dir, Some(scope), &payload)?;
            restored_todos.push((safe_scope, payload));
        }
    }
    if let Some(themes) = &b.themes {
        for preset in themes {
            crate::theme_presets::save_at(app_data_dir, preset.clone())?;
        }
    }
    if let Some(snapshot_b64) = &b.assistant_sessions_snapshot_b64 {
        let raw = decode_assistant_snapshot(snapshot_b64)?;
        let tmp = app_data_dir.join(format!(
            ".assistant-sessions-restore-{}-{}.tmp",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        write_bytes(&tmp, &raw)?;
        let ok = rusqlite::Connection::open(&tmp)
            .ok()
            .and_then(|conn| {
                conn.query_row("PRAGMA integrity_check(1)", [], |r| r.get::<_, String>(0))
                    .ok()
            })
            .is_some_and(|res| res.eq_ignore_ascii_case("ok"));
        if !ok {
            let _ = std::fs::remove_file(&tmp);
            return Err(crate::i18n_error::code("BACKUP_FORMAT_INVALID"));
        }
        let replace_db = || -> Result<(), String> {
            let target = app_data_dir.join("assistant-sessions.sqlite3");
            if target.is_file() {
                let _ = std::fs::copy(&target, app_data_dir.join("assistant-sessions.sqlite3.bak"));
            }
            for sidecar in [
                app_data_dir.join("assistant-sessions.sqlite3-wal"),
                app_data_dir.join("assistant-sessions.sqlite3-shm"),
            ] {
                if let Err(err) = std::fs::remove_file(&sidecar) {
                    if err.kind() != std::io::ErrorKind::NotFound {
                        return Err(err.to_string());
                    }
                }
            }
            std::fs::rename(&tmp, &target).map_err(|e| e.to_string())
        };
        let res = if let Some(store) = assistant_store {
            store.with_paused_connection(replace_db)
        } else {
            replace_db()
        };
        if res.is_err() {
            let _ = std::fs::remove_file(&tmp);
        }
        res?;
    }
    Ok(restored_todos)
}

pub fn decode(input: &str) -> Result<Backup, String> {
    if input.len() > 200 * 1024 * 1024 {
        return Err(crate::i18n_error::code("BACKUP_TOO_LARGE"));
    }
    let mut b: Backup =
        serde_json::from_str(input).map_err(|_| crate::i18n_error::code("BACKUP_FORMAT_INVALID"))?;
    if b.kind != "myframe-backup" || !matches!(b.schema_version, 1 | 2 | 3) {
        return Err(crate::i18n_error::code("BACKUP_VERSION_UNSUPPORTED"));
    }
    b.data = domain::parse(&serde_json::to_string(&b.data).map_err(|e| e.to_string())?)?;
    if let Some(s) = &b.collection {
        let catalog = collection::catalog_arc()?;
        collection::validate(s, &catalog)?;
    }
    if b.schema_version >= 2 {
        let active = b
            .active_account_scope
            .as_deref()
            .ok_or_else(|| crate::i18n_error::code("BACKUP_ACTIVE_ACCOUNT_MISSING"))?;
        let accounts = b
            .accounts
            .as_mut()
            .ok_or_else(|| crate::i18n_error::code("BACKUP_ACCOUNTS_MISSING"))?;
        if accounts.is_empty() || accounts.len() > 128 {
            return Err(crate::i18n_error::code("BACKUP_ACCOUNT_COUNT_INVALID"));
        }
        let mut seen = std::collections::BTreeSet::new();
        let catalog = collection::catalog_arc()?;
        for account in accounts.iter_mut() {
            if account.arbitration_runs.len() > 100000
                || account.arbitration_node_notes.len() > 10000
                || account.trade_receipts.len() > 100000
                || account.confirmed_game_events.len() > 200000
            {
                return Err(crate::i18n_error::code("BACKUP_ARB_LIMIT_EXCEEDED"));
            }
            for receipt in &account.trade_receipts {
                if receipt.event.is_empty()
                    || receipt.event.len() > 180
                    || receipt.order_id.is_empty()
                    || receipt.order_id.len() > 100
                    || receipt.account.is_empty()
                    || receipt.account.len() > 150
                    || [
                        receipt.event.as_str(),
                        receipt.order_id.as_str(),
                        receipt.account.as_str(),
                    ]
                    .iter()
                    .any(|s| s.chars().any(char::is_control))
                    || !matches!(
                        receipt.platform.as_str(),
                        "pc" | "ps4" | "xbox" | "switch" | "mobile"
                    )
                    || receipt.updated_at.is_empty()
                    || receipt.updated_at.len() > 64
                    || receipt.updated_at.chars().any(char::is_control)
                    || receipt
                        .error
                        .as_deref()
                        .is_some_and(|e| e.chars().count() > 500 || e.chars().any(char::is_control))
                {
                    return Err(crate::i18n_error::code("TRADE_RECEIPT_ID_INVALID"));
                }
                if !matches!(
                    receipt.status.as_str(),
                    "inflight" | "accepted" | "uncertain" | "rejected"
                ) {
                    return Err(crate::i18n_error::code("TRADE_RECEIPT_STATUS_INVALID"));
                }
            }
            for ev in &account.confirmed_game_events {
                if ev.id.is_empty()
                    || ev.id.len() > 256
                    || ev.kind.is_empty()
                    || ev.kind.len() > 64
                    || ev.captured_at.is_empty()
                    || ev.captured_at.len() > 64
                    || ev.payload.len() > 64 * 1024
                {
                    return Err(crate::i18n_error::code("BACKUP_FORMAT_INVALID"));
                }
            }
            for run in &account.arbitration_runs {
                crate::arbitration_history::validate(run)?;
            }
            for (node, note) in &account.arbitration_node_notes {
                if node.len() > 128 || note.chars().count() > 4000 {
                    return Err(crate::i18n_error::code("BACKUP_ARB_NOTE_INVALID"));
                }
            }
            let scope = &account.account_scope;
            if let Some(changes) = &account.inventory_changes {
                changes.validate()?;
            }
            if scope != crate::account_scope::LEGACY && !crate::account_scope::valid(scope)
                || !seen.insert(scope.clone())
            {
                return Err(crate::i18n_error::code("BACKUP_SCOPE_INVALID_OR_DUP"));
            }
            account.data =
                domain::parse(&serde_json::to_string(&account.data).map_err(|e| e.to_string())?)?;
            if let Some(snapshot) = &account.collection {
                collection::validate(snapshot, &catalog)?;
                if snapshot
                    .account_scope
                    .as_deref()
                    .unwrap_or(crate::account_scope::LEGACY)
                    != scope
                {
                    return Err(crate::i18n_error::code("BACKUP_INVENTORY_SCOPE_MISMATCH"));
                }
            }
        }
        let selected = accounts
            .iter()
            .find(|a| a.account_scope == active)
            .ok_or_else(|| crate::i18n_error::code("BACKUP_ACTIVE_ACCOUNT_NOT_FOUND"))?;
        // Compatibility fields always describe the selected account, never a second source of truth.
        b.data = selected.data.clone();
        b.collection = selected.collection.clone();
    } else if b.accounts.is_some() || b.active_account_scope.is_some() {
        return Err(crate::i18n_error::code("BACKUP_LEGACY_MULTI_ACCOUNT_INVALID"));
    }

    if let Some(todos) = &b.todos {
        if todos.len() > MAX_TODO_SCOPES {
            return Err(crate::i18n_error::code("BACKUP_FORMAT_INVALID"));
        }
        for val in todos.values() {
            let text = serde_json::to_string(val).map_err(|e| e.to_string())?;
            crate::todo_hud::validate_payload(&text)?;
        }
    }
    if let Some(themes) = &mut b.themes {
        if themes.len() > MAX_THEME_PRESETS {
            return Err(crate::i18n_error::code("BACKUP_FORMAT_INVALID"));
        }
        for preset in themes.iter_mut() {
            *preset = crate::theme_presets::validated(preset.clone())?;
        }
    }
    if let Some(snap) = &b.assistant_sessions_snapshot_b64 {
        let _ = decode_assistant_snapshot(snap)?;
    }

    Ok(b)
}
pub fn write(path:&std::path::Path,input:&str)->Result<(),String>{
    write_bytes(path,input.as_bytes())
}
pub fn write_bytes(path:&std::path::Path,input:&[u8])->Result<(),String>{
    use std::io::Write;
    let parent=path.parent().ok_or_else(|| crate::i18n_error::code("SAVE_PATH_INVALID"))?;
    let temp=parent.join(format!(".myframe-export-{}-{}.tmp",std::process::id(),chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()));
    let result=(||{let mut f=std::fs::OpenOptions::new().write(true).create_new(true).open(&temp).map_err(|_|crate::i18n_error::code("BACKUP_EXPORT_CREATE_FAILED"))?;f.write_all(input).map_err(|_|crate::i18n_error::code("BACKUP_EXPORT_WRITE_FAILED"))?;f.sync_all().map_err(|_|crate::i18n_error::code("BACKUP_EXPORT_SYNC_FAILED"))?;drop(f);std::fs::rename(&temp,path).map_err(|_|crate::i18n_error::code("BACKUP_EXPORT_RENAME_FAILED"))?;Ok(())})();
    if result.is_err(){let _=std::fs::remove_file(&temp);}result
}
#[cfg(test)] mod tests {
    use super::*;
    #[test]fn inventory_only_backup_round_trip(){let mut s=collection::Snapshot{schema_version:1,captured_at:chrono::Utc::now().to_rfc3339(),source:"test".into(),complete:true,..Default::default()};s.counts.insert("/Lotus/Test/Item".into(),7);s.ranks.insert("/Lotus/Test/Item".into(),30);s.favorites.insert("/Lotus/Test/Item".into());let json=encode(domain::Dataset::default(),Some(s)).unwrap();let b=decode(&json).unwrap();let s=b.collection.unwrap();assert_eq!(s.counts["/Lotus/Test/Item"],7);assert_eq!(s.ranks["/Lotus/Test/Item"],30);assert!(s.favorites.contains("/Lotus/Test/Item"));assert!(b.data.trades.is_empty());}
    #[test]fn writes_and_replaces_valid_json(){let p=std::env::temp_dir().join(format!("myframe-export-test-{}.json",std::process::id()));write(&p,"{}").unwrap();let json=encode(Default::default(),None).unwrap();write(&p,&json).unwrap();decode(&std::fs::read_to_string(&p).unwrap()).unwrap();std::fs::remove_file(p).unwrap();}
    #[test]
    fn unified_backup_round_trips_todos_themes_and_assistant_sessions_snapshot() {
        let nanos = chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default();
        let src_dir = std::env::temp_dir().join(format!("tennoledger-unified-src-{}-{nanos}", std::process::id()));
        let dst_dir = std::env::temp_dir().join(format!("tennoledger-unified-dst-{}-{nanos}", std::process::id()));
        std::fs::create_dir_all(&src_dir).unwrap();
        std::fs::create_dir_all(&dst_dir).unwrap();

        // Seed todos, theme preset, and assistant-sessions.sqlite3
        crate::todo_hud::save_to_dir(&src_dir, Some("default"), r#"[{"id":"t1","title":"Sortie"}]"#).unwrap();
        let preset = crate::theme_presets::ThemePreset {
            name: "Backup Test".into(),
            author: "Tenno".into(),
            icon_base64: String::new(),
            color_data: "--color-bg-1: #112233;".into(),
            creation_date: None,
            apply_to_overlays: None,
            motion: None,
        };
        crate::theme_presets::save_at(&src_dir, preset).unwrap();
        {
            let conn = rusqlite::Connection::open(src_dir.join("assistant-sessions.sqlite3")).unwrap();
            conn.execute_batch("CREATE TABLE sessions(id TEXT PRIMARY KEY, title TEXT); INSERT INTO sessions VALUES('s1','Hello Ordis');").unwrap();
        }

        let account = AccountBackup {
            inventory_changes: None,
            account_scope: crate::account_scope::LEGACY.into(),
            data: domain::Dataset::default(),
            collection: None,
            arbitration_runs: vec![],
            arbitration_node_notes: BTreeMap::new(),
            trade_receipts: vec![],
            confirmed_game_events: vec![],
        };
        let encoded = encode_unified(
            domain::Dataset::default(),
            None,
            crate::account_scope::LEGACY.into(),
            vec![account],
            &src_dir,
        )
        .unwrap();
        let decoded = decode(&encoded).unwrap();
        assert_eq!(decoded.schema_version, 3);
        assert!(decoded.todos.as_ref().unwrap().contains_key("default"));
        assert_eq!(decoded.themes.as_ref().unwrap().len(), 1);
        assert!(decoded.assistant_sessions_snapshot_b64.is_some());
        assert!(std::fs::read_dir(&src_dir)
            .unwrap()
            .flatten()
            .all(|e| !e.file_name().to_string_lossy().starts_with(".assistant-sessions-snap-")));

        restore_unified_extras(&decoded, &dst_dir).unwrap();
        assert!(crate::todo_hud::load_from_dir(&dst_dir, Some("default")).unwrap().contains("Sortie"));
        assert_eq!(crate::theme_presets::list_at(&dst_dir).unwrap().files.len(), 1);
        let restored_conn = rusqlite::Connection::open(dst_dir.join("assistant-sessions.sqlite3")).unwrap();
        let title: String = restored_conn
            .query_row("SELECT title FROM sessions WHERE id='s1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(title, "Hello Ordis");
        drop(restored_conn);
        let _ = std::fs::remove_dir_all(&src_dir);
        let _ = std::fs::remove_dir_all(&dst_dir);
    }

    #[test]
    fn unified_restore_pauses_and_reopens_live_assistant_session_store() {
        let nanos = chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default();
        let src_dir = std::env::temp_dir().join(format!(
            "tennoledger-live-restore-src-{}-{nanos}",
            std::process::id()
        ));
        let dst_dir = std::env::temp_dir().join(format!(
            "tennoledger-live-restore-dst-{}-{nanos}",
            std::process::id()
        ));
        std::fs::create_dir_all(&src_dir).unwrap();
        std::fs::create_dir_all(&dst_dir).unwrap();

        let src_store = crate::assistant_sessions::AssistantSessionStore::open_in_dir(&src_dir).unwrap();
        src_store
            .upsert_turn(
                Some("default"),
                &crate::assistant_sessions::SessionUpsertInput {
                    id: "restored-sess".into(),
                    title: "Restored From Backup".into(),
                    pinned: Some(true),
                    rolling_summary: None,
                    summary_upto_seq: None,
                    created_at_ms: 1000,
                    updated_at_ms: 2000,
                },
                &[],
            )
            .unwrap();
        drop(src_store);

        let account = AccountBackup {
            inventory_changes: None,
            account_scope: crate::account_scope::LEGACY.into(),
            data: domain::Dataset::default(),
            collection: None,
            arbitration_runs: vec![],
            arbitration_node_notes: BTreeMap::new(),
            trade_receipts: vec![],
            confirmed_game_events: vec![],
        };
        let encoded = encode_unified(
            domain::Dataset::default(),
            None,
            crate::account_scope::LEGACY.into(),
            vec![account],
            &src_dir,
        )
        .unwrap();
        let decoded = decode(&encoded).unwrap();

        let live_store = crate::assistant_sessions::AssistantSessionStore::open_in_dir(&dst_dir).unwrap();
        live_store
            .upsert_turn(
                Some("default"),
                &crate::assistant_sessions::SessionUpsertInput {
                    id: "live-old".into(),
                    title: "Live Pre-Restore".into(),
                    pinned: None,
                    rolling_summary: None,
                    summary_upto_seq: None,
                    created_at_ms: 500,
                    updated_at_ms: 500,
                },
                &[],
            )
            .unwrap();

        restore_unified_extras_with_store(&decoded, &dst_dir, Some(&live_store)).unwrap();

        let sessions = live_store.list(Some("default"), 10, None).unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].id, "restored-sess");
        assert_eq!(sessions[0].title, "Restored From Backup");

        drop(live_store);
        let _ = std::fs::remove_dir_all(&src_dir);
        let _ = std::fs::remove_dir_all(&dst_dir);
    }

    #[test]
    fn decode_rejects_invalid_themes_before_any_restore_writes_occur() {
        let raw = serde_json::json!({
            "kind": "myframe-backup",
            "schemaVersion": 3,
            "exportedAt": "2026-11-01T00:00:00Z",
            "data": {"trades": [], "exchanges": [], "generalDataPoints": []},
            "collection": null,
            "activeAccountScope": "legacy-unassigned",
            "accounts": [{
                "accountScope": "legacy-unassigned",
                "data": {"trades": [], "exchanges": [], "generalDataPoints": []},
                "collection": null
            }],
            "todos": {"default": [{"id": "new-todo", "title": "Restored"}]},
            "themes": [{"name": "", "author": "Bad", "colorData": ""}]
        })
        .to_string();
        assert!(decode(&raw).is_err());
    }
}
