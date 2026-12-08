//! Account-scoped SQLite WAL persistence for Ordis custom tools and standing watchers.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Emitter;

pub const ORDIS_CUSTOM_TOOLS_UPDATED_EVENT: &str = "ordis-custom-tools-updated";
pub const ORDIS_STANDING_WATCHERS_UPDATED_EVENT: &str = "ordis-standing-watchers-updated";

const DB_FILE_NAME: &str = "ordis-custom-tools.sqlite3";
const DEFAULT_SDK_VERSION: &str = "1.0";
const MAX_SCOPE_LEN: usize = 96;
const MAX_ID_LEN: usize = 128;
const MAX_NAME_LEN: usize = 128;
const MAX_SDK_VERSION_LEN: usize = 32;
const MAX_MODEL_ID_LEN: usize = 128;
const MAX_TITLE_CHARS: usize = 200;
const MAX_SUMMARY_BYTES: usize = 16 * 1024;
const MAX_PAYLOAD_BYTES: usize = 128 * 1024;
const MAX_TOOLS_PER_SCOPE: i64 = 100;
const MAX_WATCHERS_PER_SCOPE: i64 = 50;

#[derive(Clone)]
pub struct OrdisToolStore {
    db: Arc<Mutex<Connection>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrdisCustomToolRecord {
    pub id: String,
    pub account_scope: String,
    pub tool_name: String,
    pub title_zh: String,
    pub title_en: String,
    pub description: String,
    pub input_schema_json: String,
    pub sandbox_code: String,
    pub verification_cases_json: String,
    pub sdk_version: String,
    pub version: i64,
    pub enabled: bool,
    pub pinned_to_palette: bool,
    pub created_by_model: String,
    pub last_verify_status: String,
    pub last_verify_report_json: String,
    pub last_verified_at_ms: i64,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

#[allow(dead_code)]
pub type CustomOrdisToolRecord = OrdisCustomToolRecord;

fn default_sdk_version() -> String {
    DEFAULT_SDK_VERSION.to_string()
}

fn default_version() -> i64 {
    1
}

fn default_true() -> bool {
    true
}

fn default_verify_status() -> String {
    "unverified".to_string()
}

fn default_json_object() -> String {
    "{}".to_string()
}

fn default_json_array() -> String {
    "[]".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrdisCustomToolUpsertInput {
    #[serde(default)]
    pub id: String,
    pub tool_name: String,
    #[serde(default)]
    pub title_zh: String,
    #[serde(default)]
    pub title_en: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_json_object")]
    pub input_schema_json: String,
    pub sandbox_code: String,
    #[serde(default = "default_json_array")]
    pub verification_cases_json: String,
    #[serde(default = "default_sdk_version")]
    pub sdk_version: String,
    #[serde(default = "default_version")]
    pub version: i64,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub pinned_to_palette: bool,
    #[serde(default)]
    pub created_by_model: String,
    #[serde(default = "default_verify_status")]
    pub last_verify_status: String,
    #[serde(default)]
    pub last_verify_report_json: String,
    #[serde(default)]
    pub last_verified_at_ms: i64,
    #[serde(default)]
    pub created_at_ms: i64,
    #[serde(default)]
    pub updated_at_ms: i64,
}

#[allow(dead_code)]
pub type CustomOrdisToolUpsertInput = OrdisCustomToolUpsertInput;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrdisStandingWatcherRecord {
    pub id: String,
    pub account_scope: String,
    pub watcher_name: String,
    pub title_zh: String,
    pub title_en: String,
    pub description: String,
    pub trigger_events_json: String,
    pub condition_code: String,
    pub verification_cases_json: String,
    pub cooldown_ms: i64,
    pub enabled: bool,
    pub sdk_version: String,
    pub created_by_model: String,
    pub last_verify_status: String,
    pub last_evaluated_at_ms: i64,
    pub last_triggered_at_ms: i64,
    pub last_trigger_summary: String,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrdisStandingWatcherUpsertInput {
    #[serde(default)]
    pub id: String,
    pub watcher_name: String,
    #[serde(default)]
    pub title_zh: String,
    #[serde(default)]
    pub title_en: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_json_array")]
    pub trigger_events_json: String,
    pub condition_code: String,
    #[serde(default = "default_json_array")]
    pub verification_cases_json: String,
    #[serde(default)]
    pub cooldown_ms: i64,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_sdk_version")]
    pub sdk_version: String,
    #[serde(default)]
    pub created_by_model: String,
    #[serde(default = "default_verify_status")]
    pub last_verify_status: String,
    #[serde(default)]
    pub last_evaluated_at_ms: i64,
    #[serde(default)]
    pub last_triggered_at_ms: i64,
    #[serde(default)]
    pub last_trigger_summary: String,
    #[serde(default)]
    pub created_at_ms: i64,
    #[serde(default)]
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, Default)]
pub struct ToolFlagPatch {
    pub enabled: Option<bool>,
    pub pinned_to_palette: Option<bool>,
    pub last_verify_status: Option<String>,
    pub last_verify_report_json: Option<String>,
    pub last_verified_at_ms: Option<i64>,
    pub sdk_version: Option<String>,
}

fn current_unix_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn validate_scope_strict(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > MAX_SCOPE_LEN
        || !trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err(crate::i18n_error::code("ORDIS_TOOL_SCOPE_INVALID"));
    }
    Ok(trimmed.to_string())
}

fn sanitize_scope(scope: Option<&str>) -> Result<String, String> {
    match scope {
        None => Ok("default".into()),
        Some(raw) => validate_scope_strict(raw),
    }
}

fn resolve_scope_checked(
    active_scope: Option<&str>,
    explicit_scope: Option<&str>,
) -> Result<String, String> {
    let active = active_scope
        .ok_or_else(|| crate::i18n_error::code("ORDIS_TOOL_SCOPE_INVALID"))
        .and_then(validate_scope_strict)?;
    if let Some(raw) = explicit_scope {
        let requested = validate_scope_strict(raw)?;
        if requested != active {
            return Err(crate::i18n_error::code("ORDIS_TOOL_SCOPE_MISMATCH"));
        }
    }
    Ok(active)
}

fn resolve_scope(app: &tauri::AppHandle, explicit_scope: Option<&str>) -> Result<String, String> {
    let active = crate::active_account_scope(app);
    resolve_scope_checked(active.as_deref(), explicit_scope)
}

fn validate_identifier(raw: &str, max_len: usize, code_name: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > max_len
        || !trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b':'))
    {
        return Err(crate::i18n_error::code(code_name));
    }
    Ok(trimmed.to_string())
}

fn resolve_or_validate_id(raw_id: &str, prefix: &str, safe_name: &str, now_ms: i64) -> Result<String, String> {
    static AUTO_ID_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let trimmed = raw_id.trim();
    if trimmed.is_empty() {
        let mut h: u64 = 14695981039346656037;
        for b in safe_name.as_bytes() {
            h ^= *b as u64;
            h = h.wrapping_mul(1099511628211);
        }
        let seq = AUTO_ID_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let suffix = format!("-{:08x}-{now_ms}-{seq}", (h & 0xffff_ffff) as u32);
        let max_name = MAX_ID_LEN.saturating_sub(prefix.len() + 1 + suffix.len());
        let name_part: String = safe_name.chars().take(max_name).collect();
        return Ok(format!("{prefix}-{name_part}{suffix}"));
    }
    validate_identifier(trimmed, MAX_ID_LEN, "ORDIS_TOOL_ID_INVALID")
}

fn check_max_bytes(value: &str, max_bytes: usize, field: &str) -> Result<(), String> {
    if value.len() > max_bytes {
        return Err(crate::i18n_error::with_params(
            "ORDIS_TOOL_PAYLOAD_TOO_LARGE",
            serde_json::json!({ "field": field, "maxBytes": max_bytes }),
        ));
    }
    Ok(())
}

fn normalize_verify_status(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok("unverified".to_string());
    }
    match trimmed {
        "verified" | "needs_repair" | "unverified" => Ok(trimmed.to_string()),
        _ => Err(crate::i18n_error::code("ORDIS_TOOL_VERIFY_STATUS_INVALID")),
    }
}

fn normalize_sdk_version(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(DEFAULT_SDK_VERSION.to_string());
    }
    if trimmed.len() > MAX_SDK_VERSION_LEN || trimmed.chars().any(char::is_control) {
        return Err(crate::i18n_error::code("ORDIS_TOOL_SDK_VERSION_INVALID"));
    }
    Ok(trimmed.to_string())
}

fn sanitize_title(raw: &str, fallback: &str) -> String {
    let collapsed: String = raw
        .trim()
        .replace(['\r', '\n'], " ")
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_TITLE_CHARS)
        .collect();
    if collapsed.is_empty() {
        fallback.chars().take(MAX_TITLE_CHARS).collect()
    } else {
        collapsed
    }
}

fn sanitize_model_id(raw: &str) -> String {
    raw.trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_MODEL_ID_LEN)
        .collect()
}

fn map_tool_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<OrdisCustomToolRecord> {
    Ok(OrdisCustomToolRecord {
        account_scope: row.get(0)?,
        id: row.get(1)?,
        tool_name: row.get(2)?,
        title_zh: row.get(3)?,
        title_en: row.get(4)?,
        description: row.get(5)?,
        input_schema_json: row.get(6)?,
        sandbox_code: row.get(7)?,
        verification_cases_json: row.get(8)?,
        sdk_version: row.get(9)?,
        version: row.get(10)?,
        enabled: row.get::<_, i64>(11)? != 0,
        pinned_to_palette: row.get::<_, i64>(12)? != 0,
        created_by_model: row.get(13)?,
        last_verify_status: row.get(14)?,
        last_verify_report_json: row.get(15)?,
        last_verified_at_ms: row.get(16)?,
        created_at_ms: row.get(17)?,
        updated_at_ms: row.get(18)?,
    })
}

fn map_watcher_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<OrdisStandingWatcherRecord> {
    Ok(OrdisStandingWatcherRecord {
        account_scope: row.get(0)?,
        id: row.get(1)?,
        watcher_name: row.get(2)?,
        title_zh: row.get(3)?,
        title_en: row.get(4)?,
        description: row.get(5)?,
        trigger_events_json: row.get(6)?,
        condition_code: row.get(7)?,
        verification_cases_json: row.get(8)?,
        cooldown_ms: row.get(9)?,
        enabled: row.get::<_, i64>(10)? != 0,
        sdk_version: row.get(11)?,
        created_by_model: row.get(12)?,
        last_verify_status: row.get(13)?,
        last_evaluated_at_ms: row.get(14)?,
        last_triggered_at_ms: row.get(15)?,
        last_trigger_summary: row.get(16)?,
        created_at_ms: row.get(17)?,
        updated_at_ms: row.get(18)?,
    })
}

fn table_has_column(conn: &Connection, table: &str, column: &str) -> Result<bool, String> {
    let sql = format!("PRAGMA table_info(\"{table}\")");
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_INIT_FAILED", e))?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(1))
        .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_INIT_FAILED", e))?;
    for row in rows {
        if row.map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_INIT_FAILED", e))? == column {
            return Ok(true);
        }
    }
    Ok(false)
}

fn ensure_tool_store_columns(conn: &Connection) -> Result<(), String> {
    let migrations: &[(&str, &str, &str)] = &[
        (
            "ordis_custom_tools",
            "sdk_version",
            "ALTER TABLE ordis_custom_tools ADD COLUMN sdk_version TEXT NOT NULL DEFAULT '1.0'",
        ),
        (
            "ordis_standing_watchers",
            "sdk_version",
            "ALTER TABLE ordis_standing_watchers ADD COLUMN sdk_version TEXT NOT NULL DEFAULT '1.0'",
        ),
        (
            "ordis_standing_watchers",
            "last_verify_status",
            "ALTER TABLE ordis_standing_watchers ADD COLUMN last_verify_status TEXT NOT NULL DEFAULT 'unverified'",
        ),
        (
            "ordis_standing_watchers",
            "last_triggered_at_ms",
            "ALTER TABLE ordis_standing_watchers ADD COLUMN last_triggered_at_ms INTEGER NOT NULL DEFAULT 0",
        ),
    ];
    for &(table, column, ddl) in migrations {
        if !table_has_column(conn, table, column)? {
            conn.execute_batch(ddl)
                .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_INIT_FAILED", e))?;
        }
    }
    Ok(())
}

impl OrdisToolStore {
    pub fn open_in_dir(dir: &Path) -> Result<Self, String> {
        std::fs::create_dir_all(dir)
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_DIR_FAILED", e))?;
        Self::open(&dir.join(DB_FILE_NAME))
    }

    pub fn open(path: &Path) -> Result<Self, String> {
        let conn = Connection::open(path)
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_OPEN_FAILED", e))?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA busy_timeout = 5000;

             CREATE TABLE IF NOT EXISTS ordis_custom_tools (
                 account_scope           TEXT NOT NULL,
                 id                      TEXT NOT NULL,
                 tool_name               TEXT NOT NULL,
                 title_zh                TEXT NOT NULL,
                 title_en                TEXT NOT NULL,
                 description             TEXT NOT NULL,
                 input_schema_json       TEXT NOT NULL,
                 sandbox_code            TEXT NOT NULL,
                 verification_cases_json TEXT NOT NULL,
                 sdk_version             TEXT NOT NULL,
                 version                 INTEGER NOT NULL,
                 enabled                 INTEGER NOT NULL,
                 pinned_to_palette       INTEGER NOT NULL,
                 created_by_model        TEXT NOT NULL,
                 last_verify_status      TEXT NOT NULL,
                 last_verify_report_json TEXT NOT NULL,
                 last_verified_at_ms     INTEGER NOT NULL,
                 created_at_ms           INTEGER NOT NULL,
                 updated_at_ms           INTEGER NOT NULL,
                 PRIMARY KEY (account_scope, id),
                 UNIQUE (account_scope, tool_name)
             );

             CREATE INDEX IF NOT EXISTS idx_ordis_custom_tools_scope_order
                 ON ordis_custom_tools(account_scope, pinned_to_palette DESC, updated_at_ms DESC);

             CREATE TABLE IF NOT EXISTS ordis_standing_watchers (
                 account_scope           TEXT NOT NULL,
                 id                      TEXT NOT NULL,
                 watcher_name            TEXT NOT NULL,
                 title_zh                TEXT NOT NULL,
                 title_en                TEXT NOT NULL,
                 description             TEXT NOT NULL,
                 trigger_events_json     TEXT NOT NULL,
                 condition_code          TEXT NOT NULL,
                 verification_cases_json TEXT NOT NULL,
                 cooldown_ms             INTEGER NOT NULL,
                 enabled                 INTEGER NOT NULL,
                 sdk_version             TEXT NOT NULL,
                 created_by_model        TEXT NOT NULL,
                 last_verify_status      TEXT NOT NULL,
                 last_evaluated_at_ms    INTEGER NOT NULL,
                 last_triggered_at_ms    INTEGER NOT NULL,
                 last_trigger_summary    TEXT NOT NULL,
                 created_at_ms           INTEGER NOT NULL,
                 updated_at_ms           INTEGER NOT NULL,
                 PRIMARY KEY (account_scope, id),
                 UNIQUE (account_scope, watcher_name)
             );

             CREATE INDEX IF NOT EXISTS idx_ordis_standing_watchers_scope_order
                 ON ordis_standing_watchers(account_scope, enabled DESC, updated_at_ms DESC);",
        )
        .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_INIT_FAILED", e))?;
        ensure_tool_store_columns(&conn)?;

        Ok(Self {
            db: Arc::new(Mutex::new(conn)),
        })
    }

    pub fn list_tools(&self, scope: Option<&str>) -> Result<Vec<OrdisCustomToolRecord>, String> {
        let safe_scope = sanitize_scope(scope)?;
        let conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ORDIS_TOOL_DB_LOCK_FAILED"))?;
        let mut stmt = conn
            .prepare(
                "SELECT account_scope, id, tool_name, title_zh, title_en, description,
                        input_schema_json, sandbox_code, verification_cases_json, sdk_version,
                        version, enabled, pinned_to_palette, created_by_model,
                        last_verify_status, last_verify_report_json, last_verified_at_ms,
                        created_at_ms, updated_at_ms
                 FROM ordis_custom_tools
                 WHERE account_scope = ?1
                 ORDER BY pinned_to_palette DESC, updated_at_ms DESC, created_at_ms DESC, tool_name ASC",
            )
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_READ_FAILED", e))?;
        let rows = stmt
            .query_map(params![safe_scope], map_tool_row)
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_READ_FAILED", e))?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_READ_FAILED", e))?);
        }
        Ok(out)
    }

    pub fn upsert_tool(
        &self,
        scope: Option<&str>,
        input: &OrdisCustomToolUpsertInput,
    ) -> Result<OrdisCustomToolRecord, String> {
        let safe_scope = sanitize_scope(scope)?;
        let safe_tool_name = validate_identifier(&input.tool_name, MAX_NAME_LEN, "ORDIS_TOOL_NAME_INVALID")?;
        if input.sandbox_code.trim().is_empty() {
            return Err(crate::i18n_error::code("ORDIS_TOOL_CODE_EMPTY"));
        }
        check_max_bytes(&input.sandbox_code, MAX_PAYLOAD_BYTES, "sandboxCode")?;
        check_max_bytes(&input.input_schema_json, MAX_PAYLOAD_BYTES, "inputSchemaJson")?;
        check_max_bytes(&input.last_verify_report_json, MAX_PAYLOAD_BYTES, "lastVerifyReportJson")?;
        check_max_bytes(&input.verification_cases_json, MAX_PAYLOAD_BYTES, "verificationCasesJson")?;
        check_max_bytes(&input.description, MAX_SUMMARY_BYTES, "description")?;

        let now_ms = current_unix_ms();
        let candidate_id = resolve_or_validate_id(&input.id, "tool", &safe_tool_name, now_ms)?;
        let safe_sdk_version = normalize_sdk_version(&input.sdk_version)?;
        let safe_verify_status = normalize_verify_status(&input.last_verify_status)?;
        let safe_title_en = sanitize_title(
            &input.title_en,
            if input.title_zh.trim().is_empty() {
                &safe_tool_name
            } else {
                input.title_zh.trim()
            },
        );
        let safe_title_zh = sanitize_title(&input.title_zh, &safe_title_en);
        let safe_description = input.description.trim().to_string();
        let safe_schema_json = if input.input_schema_json.trim().is_empty() {
            "{}".to_string()
        } else {
            input.input_schema_json.clone()
        };
        let safe_cases_json = if input.verification_cases_json.trim().is_empty() {
            "[]".to_string()
        } else {
            input.verification_cases_json.clone()
        };
        let safe_model = sanitize_model_id(&input.created_by_model);
        let safe_verified_at_ms = input.last_verified_at_ms.max(0);
        let req_created_at_ms = if input.created_at_ms > 0 {
            input.created_at_ms
        } else {
            now_ms
        };
        let req_updated_at_ms = if input.updated_at_ms > 0 {
            input.updated_at_ms
        } else {
            now_ms
        };

        let mut conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ORDIS_TOOL_DB_LOCK_FAILED"))?;
        let tx = conn
            .transaction()
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_TX_FAILED", e))?;

        let existing_by_name: Option<(String, i64, i64)> = tx
            .query_row(
                "SELECT id, version, created_at_ms
                 FROM ordis_custom_tools
                 WHERE account_scope = ?1 AND tool_name = ?2",
                params![&safe_scope, &safe_tool_name],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_READ_FAILED", e))?;

        let existing = match existing_by_name {
            Some(found) => Some(found),
            None => tx
                .query_row(
                    "SELECT id, version, created_at_ms
                     FROM ordis_custom_tools
                     WHERE account_scope = ?1 AND id = ?2",
                    params![&safe_scope, &candidate_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()
                .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_READ_FAILED", e))?,
        };

        let effective_id: String;
        if let Some((existing_id, existing_version, existing_created_at_ms)) = existing {
            effective_id = existing_id;
            let next_version = if input.version > existing_version {
                input.version
            } else {
                existing_version.saturating_add(1)
            };
            let preserved_created_at = if existing_created_at_ms > 0 {
                existing_created_at_ms
            } else {
                req_created_at_ms
            };
            let next_updated_at = req_updated_at_ms.max(preserved_created_at);
            tx.execute(
                "UPDATE ordis_custom_tools
                 SET tool_name = ?3,
                     title_zh = ?4,
                     title_en = ?5,
                     description = ?6,
                     input_schema_json = ?7,
                     sandbox_code = ?8,
                     verification_cases_json = ?9,
                     sdk_version = ?10,
                     version = ?11,
                     enabled = ?12,
                     pinned_to_palette = ?13,
                     created_by_model = ?14,
                     last_verify_status = ?15,
                     last_verify_report_json = ?16,
                     last_verified_at_ms = ?17,
                     created_at_ms = ?18,
                     updated_at_ms = ?19
                 WHERE account_scope = ?1 AND id = ?2",
                params![
                    &safe_scope,
                    &effective_id,
                    &safe_tool_name,
                    &safe_title_zh,
                    &safe_title_en,
                    &safe_description,
                    &safe_schema_json,
                    &input.sandbox_code,
                    &safe_cases_json,
                    &safe_sdk_version,
                    next_version,
                    i64::from(input.enabled),
                    i64::from(input.pinned_to_palette),
                    &safe_model,
                    &safe_verify_status,
                    &input.last_verify_report_json,
                    safe_verified_at_ms,
                    preserved_created_at,
                    next_updated_at,
                ],
            )
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_WRITE_FAILED", e))?;
        } else {
            let count: i64 = tx
                .query_row(
                    "SELECT COUNT(*) FROM ordis_custom_tools WHERE account_scope = ?1",
                    params![&safe_scope],
                    |r| r.get(0),
                )
                .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_READ_FAILED", e))?;
            if count >= MAX_TOOLS_PER_SCOPE {
                return Err(crate::i18n_error::code("ORDIS_CUSTOM_TOOL_LIMIT_REACHED"));
            }
            effective_id = candidate_id;
            let initial_version = input.version.max(1);
            let next_updated_at = req_updated_at_ms.max(req_created_at_ms);
            tx.execute(
                "INSERT INTO ordis_custom_tools (
                     account_scope, id, tool_name, title_zh, title_en, description,
                     input_schema_json, sandbox_code, verification_cases_json, sdk_version,
                     version, enabled, pinned_to_palette, created_by_model,
                     last_verify_status, last_verify_report_json, last_verified_at_ms,
                     created_at_ms, updated_at_ms
                 ) VALUES (
                     ?1, ?2, ?3, ?4, ?5, ?6,
                     ?7, ?8, ?9, ?10,
                     ?11, ?12, ?13, ?14,
                     ?15, ?16, ?17,
                     ?18, ?19
                 )",
                params![
                    &safe_scope,
                    &effective_id,
                    &safe_tool_name,
                    &safe_title_zh,
                    &safe_title_en,
                    &safe_description,
                    &safe_schema_json,
                    &input.sandbox_code,
                    &safe_cases_json,
                    &safe_sdk_version,
                    initial_version,
                    i64::from(input.enabled),
                    i64::from(input.pinned_to_palette),
                    &safe_model,
                    &safe_verify_status,
                    &input.last_verify_report_json,
                    safe_verified_at_ms,
                    req_created_at_ms,
                    next_updated_at,
                ],
            )
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_WRITE_FAILED", e))?;
        }

        let persisted = tx
            .query_row(
                "SELECT account_scope, id, tool_name, title_zh, title_en, description,
                        input_schema_json, sandbox_code, verification_cases_json, sdk_version,
                        version, enabled, pinned_to_palette, created_by_model,
                        last_verify_status, last_verify_report_json, last_verified_at_ms,
                        created_at_ms, updated_at_ms
                 FROM ordis_custom_tools
                 WHERE account_scope = ?1 AND id = ?2",
                params![&safe_scope, &effective_id],
                map_tool_row,
            )
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_READ_FAILED", e))?;

        tx.commit()
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_TX_FAILED", e))?;
        Ok(persisted)
    }

    pub fn delete_tool(&self, scope: Option<&str>, id_or_name: &str) -> Result<bool, String> {
        let safe_key = validate_identifier(id_or_name, MAX_ID_LEN, "ORDIS_TOOL_IDENTIFIER_INVALID")?;
        let safe_scope = sanitize_scope(scope)?;
        let mut conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ORDIS_TOOL_DB_LOCK_FAILED"))?;
        let tx = conn
            .transaction()
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_TX_FAILED", e))?;
        let target_id: Option<String> = tx
            .query_row(
                "SELECT id FROM ordis_custom_tools
                 WHERE account_scope = ?1 AND (id = ?2 OR tool_name = ?2)
                 ORDER BY CASE WHEN id = ?2 THEN 0 ELSE 1 END
                 LIMIT 1",
                params![&safe_scope, &safe_key],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_READ_FAILED", e))?;
        let Some(id) = target_id else {
            return Ok(false);
        };
        let changed = tx
            .execute(
                "DELETE FROM ordis_custom_tools
                 WHERE account_scope = ?1 AND id = ?2",
                params![&safe_scope, &id],
            )
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_WRITE_FAILED", e))?;
        tx.commit()
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_TX_FAILED", e))?;
        Ok(changed > 0)
    }

    pub fn set_tool_flags(
        &self,
        scope: Option<&str>,
        id_or_name: &str,
        patch: ToolFlagPatch,
    ) -> Result<Option<OrdisCustomToolRecord>, String> {
        let safe_key = validate_identifier(id_or_name, MAX_ID_LEN, "ORDIS_TOOL_IDENTIFIER_INVALID")?;
        let safe_scope = sanitize_scope(scope)?;
        let normalized_status = match patch.last_verify_status.as_deref() {
            Some(raw) => Some(normalize_verify_status(raw)?),
            None => None,
        };
        let normalized_sdk_version = match patch.sdk_version.as_deref() {
            Some(raw) => Some(normalize_sdk_version(raw)?),
            None => None,
        };
        if let Some(ref report) = patch.last_verify_report_json {
            check_max_bytes(report, MAX_PAYLOAD_BYTES, "lastVerifyReportJson")?;
        }

        let mut conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ORDIS_TOOL_DB_LOCK_FAILED"))?;
        let tx = conn
            .transaction()
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_TX_FAILED", e))?;

        let existing: Option<OrdisCustomToolRecord> = tx
            .query_row(
                "SELECT account_scope, id, tool_name, title_zh, title_en, description,
                        input_schema_json, sandbox_code, verification_cases_json, sdk_version,
                        version, enabled, pinned_to_palette, created_by_model,
                        last_verify_status, last_verify_report_json, last_verified_at_ms,
                        created_at_ms, updated_at_ms
                 FROM ordis_custom_tools
                 WHERE account_scope = ?1 AND (id = ?2 OR tool_name = ?2)
                 ORDER BY CASE WHEN id = ?2 THEN 0 ELSE 1 END ASC
                 LIMIT 1",
                params![&safe_scope, &safe_key],
                map_tool_row,
            )
            .optional()
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_READ_FAILED", e))?;

        let Some(current) = existing else {
            return Ok(None);
        };

        let next_enabled = patch.enabled.unwrap_or(current.enabled);
        let next_pinned = patch.pinned_to_palette.unwrap_or(current.pinned_to_palette);
        let next_status = normalized_status.unwrap_or(current.last_verify_status);
        let next_sdk_version = normalized_sdk_version.unwrap_or(current.sdk_version);
        let next_report = patch
            .last_verify_report_json
            .unwrap_or(current.last_verify_report_json);
        let next_verified_at = patch
            .last_verified_at_ms
            .map(|v| v.max(0))
            .unwrap_or(current.last_verified_at_ms);
        let next_updated_at = current_unix_ms()
            .max(current.updated_at_ms)
            .max(next_verified_at);

        tx.execute(
            "UPDATE ordis_custom_tools
             SET enabled = ?3,
                 pinned_to_palette = ?4,
                 last_verify_status = ?5,
                 last_verify_report_json = ?6,
                 last_verified_at_ms = ?7,
                 sdk_version = ?8,
                 updated_at_ms = ?9
             WHERE account_scope = ?1 AND id = ?2",
            params![
                &safe_scope,
                &current.id,
                i64::from(next_enabled),
                i64::from(next_pinned),
                &next_status,
                &next_report,
                next_verified_at,
                &next_sdk_version,
                next_updated_at,
            ],
        )
        .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_WRITE_FAILED", e))?;

        let updated = tx
            .query_row(
                "SELECT account_scope, id, tool_name, title_zh, title_en, description,
                        input_schema_json, sandbox_code, verification_cases_json, sdk_version,
                        version, enabled, pinned_to_palette, created_by_model,
                        last_verify_status, last_verify_report_json, last_verified_at_ms,
                        created_at_ms, updated_at_ms
                 FROM ordis_custom_tools
                 WHERE account_scope = ?1 AND id = ?2",
                params![&safe_scope, &current.id],
                map_tool_row,
            )
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_READ_FAILED", e))?;

        tx.commit()
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_TX_FAILED", e))?;
        Ok(Some(updated))
    }

    pub fn list_watchers(
        &self,
        scope: Option<&str>,
    ) -> Result<Vec<OrdisStandingWatcherRecord>, String> {
        let safe_scope = sanitize_scope(scope)?;
        let conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ORDIS_TOOL_DB_LOCK_FAILED"))?;
        let mut stmt = conn
            .prepare(
                "SELECT account_scope, id, watcher_name, title_zh, title_en, description,
                        trigger_events_json, condition_code, verification_cases_json,
                        cooldown_ms, enabled, sdk_version, created_by_model,
                        last_verify_status, last_evaluated_at_ms, last_triggered_at_ms,
                        last_trigger_summary, created_at_ms, updated_at_ms
                 FROM ordis_standing_watchers
                 WHERE account_scope = ?1
                 ORDER BY enabled DESC, updated_at_ms DESC, created_at_ms DESC, watcher_name ASC",
            )
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_READ_FAILED", e))?;
        let rows = stmt
            .query_map(params![safe_scope], map_watcher_row)
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_READ_FAILED", e))?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_READ_FAILED", e))?);
        }
        Ok(out)
    }

    pub fn upsert_watcher(
        &self,
        scope: Option<&str>,
        input: &OrdisStandingWatcherUpsertInput,
    ) -> Result<OrdisStandingWatcherRecord, String> {
        let safe_scope = sanitize_scope(scope)?;
        let safe_watcher_name =
            validate_identifier(&input.watcher_name, MAX_NAME_LEN, "ORDIS_WATCHER_NAME_INVALID")?;
        if input.condition_code.trim().is_empty() {
            return Err(crate::i18n_error::code("ORDIS_WATCHER_CODE_EMPTY"));
        }
        check_max_bytes(&input.condition_code, MAX_PAYLOAD_BYTES, "conditionCode")?;
        check_max_bytes(&input.verification_cases_json, MAX_PAYLOAD_BYTES, "verificationCasesJson")?;
        check_max_bytes(&input.trigger_events_json, MAX_SUMMARY_BYTES, "triggerEventsJson")?;
        check_max_bytes(&input.description, MAX_SUMMARY_BYTES, "description")?;
        check_max_bytes(&input.last_trigger_summary, MAX_SUMMARY_BYTES, "lastTriggerSummary")?;

        let now_ms = current_unix_ms();
        let candidate_id =
            resolve_or_validate_id(&input.id, "watcher", &safe_watcher_name, now_ms)?;
        let safe_sdk_version = normalize_sdk_version(&input.sdk_version)?;
        let safe_verify_status = normalize_verify_status(&input.last_verify_status)?;
        let safe_title_en = sanitize_title(
            &input.title_en,
            if input.title_zh.trim().is_empty() {
                &safe_watcher_name
            } else {
                input.title_zh.trim()
            },
        );
        let safe_title_zh = sanitize_title(&input.title_zh, &safe_title_en);
        let safe_description = input.description.trim().to_string();
        let safe_events_json = if input.trigger_events_json.trim().is_empty() {
            "[]".to_string()
        } else {
            input.trigger_events_json.clone()
        };
        let safe_cases_json = if input.verification_cases_json.trim().is_empty() {
            "[]".to_string()
        } else {
            input.verification_cases_json.clone()
        };
        let safe_cooldown_ms = input.cooldown_ms.max(0);
        let safe_model = sanitize_model_id(&input.created_by_model);
        let safe_eval_ms = input.last_evaluated_at_ms.max(0);
        let safe_triggered_ms = input.last_triggered_at_ms.max(0);
        let safe_trigger_summary = input.last_trigger_summary.trim().to_string();
        let req_created_at_ms = if input.created_at_ms > 0 {
            input.created_at_ms
        } else {
            now_ms
        };
        let req_updated_at_ms = if input.updated_at_ms > 0 {
            input.updated_at_ms
        } else {
            now_ms
        };

        let mut conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ORDIS_TOOL_DB_LOCK_FAILED"))?;
        let tx = conn
            .transaction()
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_TX_FAILED", e))?;

        let existing_by_name: Option<(String, i64)> = tx
            .query_row(
                "SELECT id, created_at_ms
                 FROM ordis_standing_watchers
                 WHERE account_scope = ?1 AND watcher_name = ?2",
                params![&safe_scope, &safe_watcher_name],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_READ_FAILED", e))?;

        let existing = match existing_by_name {
            Some(found) => Some(found),
            None => tx
                .query_row(
                    "SELECT id, created_at_ms
                     FROM ordis_standing_watchers
                     WHERE account_scope = ?1 AND id = ?2",
                    params![&safe_scope, &candidate_id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_READ_FAILED", e))?,
        };

        let effective_id: String;
        if let Some((existing_id, existing_created_at_ms)) = existing {
            effective_id = existing_id;
            let preserved_created_at = if existing_created_at_ms > 0 {
                existing_created_at_ms
            } else {
                req_created_at_ms
            };
            let next_updated_at = req_updated_at_ms.max(preserved_created_at);
            tx.execute(
                "UPDATE ordis_standing_watchers
                 SET watcher_name = ?3,
                     title_zh = ?4,
                     title_en = ?5,
                     description = ?6,
                     trigger_events_json = ?7,
                     condition_code = ?8,
                     verification_cases_json = ?9,
                     cooldown_ms = ?10,
                     enabled = ?11,
                     sdk_version = ?12,
                     created_by_model = ?13,
                     last_verify_status = ?14,
                     last_evaluated_at_ms = ?15,
                     last_triggered_at_ms = ?16,
                     last_trigger_summary = ?17,
                     created_at_ms = ?18,
                     updated_at_ms = ?19
                 WHERE account_scope = ?1 AND id = ?2",
                params![
                    &safe_scope,
                    &effective_id,
                    &safe_watcher_name,
                    &safe_title_zh,
                    &safe_title_en,
                    &safe_description,
                    &safe_events_json,
                    &input.condition_code,
                    &safe_cases_json,
                    safe_cooldown_ms,
                    i64::from(input.enabled),
                    &safe_sdk_version,
                    &safe_model,
                    &safe_verify_status,
                    safe_eval_ms,
                    safe_triggered_ms,
                    &safe_trigger_summary,
                    preserved_created_at,
                    next_updated_at,
                ],
            )
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_WRITE_FAILED", e))?;
        } else {
            let count: i64 = tx
                .query_row(
                    "SELECT COUNT(*) FROM ordis_standing_watchers WHERE account_scope = ?1",
                    params![&safe_scope],
                    |r| r.get(0),
                )
                .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_READ_FAILED", e))?;
            if count >= MAX_WATCHERS_PER_SCOPE {
                return Err(crate::i18n_error::code("ORDIS_STANDING_WATCHER_LIMIT_REACHED"));
            }
            effective_id = candidate_id;
            let next_updated_at = req_updated_at_ms.max(req_created_at_ms);
            tx.execute(
                "INSERT INTO ordis_standing_watchers (
                     account_scope, id, watcher_name, title_zh, title_en, description,
                     trigger_events_json, condition_code, verification_cases_json,
                     cooldown_ms, enabled, sdk_version, created_by_model,
                     last_verify_status, last_evaluated_at_ms, last_triggered_at_ms,
                     last_trigger_summary, created_at_ms, updated_at_ms
                 ) VALUES (
                     ?1, ?2, ?3, ?4, ?5, ?6,
                     ?7, ?8, ?9,
                     ?10, ?11, ?12, ?13,
                     ?14, ?15, ?16,
                     ?17, ?18, ?19
                 )",
                params![
                    &safe_scope,
                    &effective_id,
                    &safe_watcher_name,
                    &safe_title_zh,
                    &safe_title_en,
                    &safe_description,
                    &safe_events_json,
                    &input.condition_code,
                    &safe_cases_json,
                    safe_cooldown_ms,
                    i64::from(input.enabled),
                    &safe_sdk_version,
                    &safe_model,
                    &safe_verify_status,
                    safe_eval_ms,
                    safe_triggered_ms,
                    &safe_trigger_summary,
                    req_created_at_ms,
                    next_updated_at,
                ],
            )
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_WRITE_FAILED", e))?;
        }

        let persisted = tx
            .query_row(
                "SELECT account_scope, id, watcher_name, title_zh, title_en, description,
                        trigger_events_json, condition_code, verification_cases_json,
                        cooldown_ms, enabled, sdk_version, created_by_model,
                        last_verify_status, last_evaluated_at_ms, last_triggered_at_ms,
                        last_trigger_summary, created_at_ms, updated_at_ms
                 FROM ordis_standing_watchers
                 WHERE account_scope = ?1 AND id = ?2",
                params![&safe_scope, &effective_id],
                map_watcher_row,
            )
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_READ_FAILED", e))?;

        tx.commit()
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_TX_FAILED", e))?;
        Ok(persisted)
    }

    pub fn delete_watcher(&self, scope: Option<&str>, id_or_name: &str) -> Result<bool, String> {
        let safe_key =
            validate_identifier(id_or_name, MAX_ID_LEN, "ORDIS_WATCHER_IDENTIFIER_INVALID")?;
        let safe_scope = sanitize_scope(scope)?;
        let mut conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ORDIS_TOOL_DB_LOCK_FAILED"))?;
        let tx = conn
            .transaction()
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_TX_FAILED", e))?;
        let target_id: Option<String> = tx
            .query_row(
                "SELECT id FROM ordis_standing_watchers
                 WHERE account_scope = ?1 AND (id = ?2 OR watcher_name = ?2)
                 ORDER BY CASE WHEN id = ?2 THEN 0 ELSE 1 END
                 LIMIT 1",
                params![&safe_scope, &safe_key],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_READ_FAILED", e))?;
        let Some(id) = target_id else {
            return Ok(false);
        };
        let changed = tx
            .execute(
                "DELETE FROM ordis_standing_watchers
                 WHERE account_scope = ?1 AND id = ?2",
                params![&safe_scope, &id],
            )
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_WRITE_FAILED", e))?;
        tx.commit()
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_TX_FAILED", e))?;
        Ok(changed > 0)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn record_watcher_eval(
        &self,
        scope: Option<&str>,
        id_or_name: &str,
        evaluated_at_ms: i64,
        triggered: bool,
        trigger_summary: Option<&str>,
        triggered_at_ms: Option<i64>,
        last_verify_status: Option<&str>,
    ) -> Result<Option<OrdisStandingWatcherRecord>, String> {
        let safe_key =
            validate_identifier(id_or_name, MAX_ID_LEN, "ORDIS_WATCHER_IDENTIFIER_INVALID")?;
        let safe_scope = sanitize_scope(scope)?;
        if let Some(summary) = trigger_summary {
            check_max_bytes(summary, MAX_SUMMARY_BYTES, "triggerSummary")?;
        }
        let normalized_verify_status = match last_verify_status {
            Some(raw) => Some(normalize_verify_status(raw)?),
            None => None,
        };

        let mut conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ORDIS_TOOL_DB_LOCK_FAILED"))?;
        let tx = conn
            .transaction()
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_TX_FAILED", e))?;

        let existing: Option<OrdisStandingWatcherRecord> = tx
            .query_row(
                "SELECT account_scope, id, watcher_name, title_zh, title_en, description,
                        trigger_events_json, condition_code, verification_cases_json,
                        cooldown_ms, enabled, sdk_version, created_by_model,
                        last_verify_status, last_evaluated_at_ms, last_triggered_at_ms,
                        last_trigger_summary, created_at_ms, updated_at_ms
                 FROM ordis_standing_watchers
                 WHERE account_scope = ?1 AND (id = ?2 OR watcher_name = ?2)
                 ORDER BY CASE WHEN id = ?2 THEN 0 ELSE 1 END ASC
                 LIMIT 1",
                params![&safe_scope, &safe_key],
                map_watcher_row,
            )
            .optional()
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_READ_FAILED", e))?;

        let Some(current) = existing else {
            return Ok(None);
        };

        let safe_eval_ms = if evaluated_at_ms > 0 {
            evaluated_at_ms
        } else {
            current_unix_ms()
        };
        let next_eval_ms = safe_eval_ms.max(current.last_evaluated_at_ms);
        let next_triggered_ms = if triggered {
            let effective_triggered = triggered_at_ms
                .filter(|&ms| ms > 0)
                .unwrap_or(safe_eval_ms);
            effective_triggered.max(current.last_triggered_at_ms)
        } else {
            current.last_triggered_at_ms
        };
        let next_verify_status = normalized_verify_status.unwrap_or(current.last_verify_status);
        let next_summary = match trigger_summary {
            Some(s) if triggered || !s.trim().is_empty() => s.trim().to_string(),
            _ => current.last_trigger_summary,
        };
        let next_updated_at = safe_eval_ms
            .max(next_triggered_ms)
            .max(current.updated_at_ms);

        tx.execute(
            "UPDATE ordis_standing_watchers
             SET last_verify_status = ?3,
                 last_evaluated_at_ms = ?4,
                 last_triggered_at_ms = ?5,
                 last_trigger_summary = ?6,
                 updated_at_ms = ?7
             WHERE account_scope = ?1 AND id = ?2",
            params![
                &safe_scope,
                &current.id,
                &next_verify_status,
                next_eval_ms,
                next_triggered_ms,
                &next_summary,
                next_updated_at,
            ],
        )
        .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_WRITE_FAILED", e))?;

        let updated = tx
            .query_row(
                "SELECT account_scope, id, watcher_name, title_zh, title_en, description,
                        trigger_events_json, condition_code, verification_cases_json,
                        cooldown_ms, enabled, sdk_version, created_by_model,
                        last_verify_status, last_evaluated_at_ms, last_triggered_at_ms,
                        last_trigger_summary, created_at_ms, updated_at_ms
                 FROM ordis_standing_watchers
                 WHERE account_scope = ?1 AND id = ?2",
                params![&safe_scope, &current.id],
                map_watcher_row,
            )
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_READ_FAILED", e))?;

        tx.commit()
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_TOOL_DB_TX_FAILED", e))?;
        Ok(Some(updated))
    }
}

#[tauri::command]
pub async fn ordis_custom_tool_list(
    app: tauri::AppHandle,
    store: tauri::State<'_, OrdisToolStore>,
    account_scope: Option<String>,
) -> Result<Vec<OrdisCustomToolRecord>, String> {
    let store_handle = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_custom_tool_list");
        let scope = resolve_scope(&app, account_scope.as_deref())?;
        store_handle.list_tools(Some(&scope))
    })
    .await
    .map_err(|_| crate::i18n_error::code("ORDIS_TOOL_TASK_FAILED"))?
}

#[tauri::command]
pub async fn ordis_custom_tool_upsert(
    app: tauri::AppHandle,
    store: tauri::State<'_, OrdisToolStore>,
    account_scope: Option<String>,
    input: OrdisCustomToolUpsertInput,
) -> Result<OrdisCustomToolRecord, String> {
    let store_handle = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_custom_tool_upsert");
        let scope = resolve_scope(&app, account_scope.as_deref())?;
        let record = store_handle.upsert_tool(Some(&scope), &input)?;
        let _ = app.emit(ORDIS_CUSTOM_TOOLS_UPDATED_EVENT, ());
        Ok(record)
    })
    .await
    .map_err(|_| crate::i18n_error::code("ORDIS_TOOL_TASK_FAILED"))?
}

#[tauri::command]
pub async fn ordis_custom_tool_delete(
    app: tauri::AppHandle,
    store: tauri::State<'_, OrdisToolStore>,
    account_scope: Option<String>,
    id_or_name: String,
) -> Result<bool, String> {
    let store_handle = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_custom_tool_delete");
        let scope = resolve_scope(&app, account_scope.as_deref())?;
        let deleted = store_handle.delete_tool(Some(&scope), &id_or_name)?;
        if deleted {
            let _ = app.emit(ORDIS_CUSTOM_TOOLS_UPDATED_EVENT, ());
        }
        Ok(deleted)
    })
    .await
    .map_err(|_| crate::i18n_error::code("ORDIS_TOOL_TASK_FAILED"))?
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn ordis_custom_tool_set_flags(
    app: tauri::AppHandle,
    store: tauri::State<'_, OrdisToolStore>,
    account_scope: Option<String>,
    id_or_name: String,
    enabled: Option<bool>,
    pinned_to_palette: Option<bool>,
    last_verify_status: Option<String>,
    last_verify_report_json: Option<String>,
    last_verified_at_ms: Option<i64>,
    sdk_version: Option<String>,
) -> Result<Option<OrdisCustomToolRecord>, String> {
    let store_handle = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_custom_tool_set_flags");
        let scope = resolve_scope(&app, account_scope.as_deref())?;
        let updated = store_handle.set_tool_flags(
            Some(&scope),
            &id_or_name,
            ToolFlagPatch {
                enabled,
                pinned_to_palette,
                last_verify_status,
                last_verify_report_json,
                last_verified_at_ms,
                sdk_version,
            },
        )?;
        if updated.is_some() {
            let _ = app.emit(ORDIS_CUSTOM_TOOLS_UPDATED_EVENT, ());
        }
        Ok(updated)
    })
    .await
    .map_err(|_| crate::i18n_error::code("ORDIS_TOOL_TASK_FAILED"))?
}

#[tauri::command]
pub async fn ordis_standing_watcher_list(
    app: tauri::AppHandle,
    store: tauri::State<'_, OrdisToolStore>,
    account_scope: Option<String>,
) -> Result<Vec<OrdisStandingWatcherRecord>, String> {
    let store_handle = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_standing_watcher_list");
        let scope = resolve_scope(&app, account_scope.as_deref())?;
        store_handle.list_watchers(Some(&scope))
    })
    .await
    .map_err(|_| crate::i18n_error::code("ORDIS_TOOL_TASK_FAILED"))?
}

#[tauri::command]
pub async fn ordis_standing_watcher_upsert(
    app: tauri::AppHandle,
    store: tauri::State<'_, OrdisToolStore>,
    account_scope: Option<String>,
    input: OrdisStandingWatcherUpsertInput,
) -> Result<OrdisStandingWatcherRecord, String> {
    let store_handle = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_standing_watcher_upsert");
        let scope = resolve_scope(&app, account_scope.as_deref())?;
        let record = store_handle.upsert_watcher(Some(&scope), &input)?;
        let _ = app.emit(ORDIS_STANDING_WATCHERS_UPDATED_EVENT, ());
        Ok(record)
    })
    .await
    .map_err(|_| crate::i18n_error::code("ORDIS_TOOL_TASK_FAILED"))?
}

#[tauri::command]
pub async fn ordis_standing_watcher_delete(
    app: tauri::AppHandle,
    store: tauri::State<'_, OrdisToolStore>,
    account_scope: Option<String>,
    id_or_name: String,
) -> Result<bool, String> {
    let store_handle = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_standing_watcher_delete");
        let scope = resolve_scope(&app, account_scope.as_deref())?;
        let deleted = store_handle.delete_watcher(Some(&scope), &id_or_name)?;
        if deleted {
            let _ = app.emit(ORDIS_STANDING_WATCHERS_UPDATED_EVENT, ());
        }
        Ok(deleted)
    })
    .await
    .map_err(|_| crate::i18n_error::code("ORDIS_TOOL_TASK_FAILED"))?
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn ordis_standing_watcher_record_eval(
    app: tauri::AppHandle,
    store: tauri::State<'_, OrdisToolStore>,
    account_scope: Option<String>,
    id_or_name: String,
    evaluated_at_ms: i64,
    triggered: bool,
    trigger_summary: Option<String>,
    triggered_at_ms: Option<i64>,
    last_verify_status: Option<String>,
) -> Result<Option<OrdisStandingWatcherRecord>, String> {
    let store_handle = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_standing_watcher_record_eval");
        let scope = resolve_scope(&app, account_scope.as_deref())?;
        let updated = store_handle.record_watcher_eval(
            Some(&scope),
            &id_or_name,
            evaluated_at_ms,
            triggered,
            trigger_summary.as_deref(),
            triggered_at_ms,
            last_verify_status.as_deref(),
        )?;
        if updated.is_some() {
            let _ = app.emit(ORDIS_STANDING_WATCHERS_UPDATED_EVENT, ());
        }
        Ok(updated)
    })
    .await
    .map_err(|_| crate::i18n_error::code("ORDIS_TOOL_TASK_FAILED"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_tool(id: &str, tool_name: &str) -> OrdisCustomToolUpsertInput {
        OrdisCustomToolUpsertInput {
            id: id.into(),
            tool_name: tool_name.into(),
            title_zh: "杜卡德收益测算".into(),
            title_en: "Ducat Yield Calculator".into(),
            description: "Computes platinum-to-ducat efficiency across owned relics.".into(),
            input_schema_json: "{\"type\":\"object\",\"properties\":{\"minDucats\":{\"type\":\"number\"}}}".into(),
            sandbox_code: "return { best: 'Axi V10', ratio: 11.5 };".into(),
            verification_cases_json: "[{\"name\":\"smoke\",\"args\":{\"minDucats\":45},\"assertions\":{\"expectType\":\"object\"}}]".into(),
            sdk_version: "1.0".into(),
            version: 1,
            enabled: true,
            pinned_to_palette: false,
            created_by_model: "claude-sonnet-4-5".into(),
            last_verify_status: "verified".into(),
            last_verify_report_json: "{\"passed\":true}".into(),
            last_verified_at_ms: 1_700_000_000_500,
            created_at_ms: 1_700_000_000_000,
            updated_at_ms: 1_700_000_001_000,
        }
    }

    fn sample_watcher(id: &str, watcher_name: &str) -> OrdisStandingWatcherUpsertInput {
        OrdisStandingWatcherUpsertInput {
            id: id.into(),
            watcher_name: watcher_name.into(),
            title_zh: "虚空级联裂缝监控".into(),
            title_en: "Void Cascade Fissure Alert".into(),
            description: "Alerts when Omnia or Steel Path Void Cascade opens.".into(),
            trigger_events_json: "[\"world_tick\"]".into(),
            condition_code: "return { matched: Boolean(ctx.worldStatus) };".into(),
            verification_cases_json: "[{\"name\":\"world_tick_case\",\"args\":{},\"assertions\":{\"expectType\":\"object\"}}]".into(),
            cooldown_ms: 300_000,
            enabled: true,
            sdk_version: "1.0".into(),
            created_by_model: "gpt-5".into(),
            last_verify_status: "verified".into(),
            last_evaluated_at_ms: 0,
            last_triggered_at_ms: 0,
            last_trigger_summary: String::new(),
            created_at_ms: 1_700_000_010_000,
            updated_at_ms: 1_700_000_011_000,
        }
    }

    #[test]
    fn custom_tool_crud_conflict_resolution_and_delete_by_id_or_name() {
        let store = OrdisToolStore::open(Path::new(":memory:")).unwrap();
        let scope = format!("acct-v1-{}", "a1b2c3d4".repeat(8));

        let created = store
            .upsert_tool(Some(&scope), &sample_tool("tool-uuid-1", "ducat_efficiency"))
            .unwrap();
        assert_eq!(created.id, "tool-uuid-1");
        assert_eq!(created.account_scope, scope);
        assert_eq!(created.version, 1);
        assert!(created.enabled);
        assert!(!created.pinned_to_palette);

        let serialized = serde_json::to_value(&created).unwrap();
        assert_eq!(serialized["toolName"], "ducat_efficiency");
        assert_eq!(serialized["accountScope"], scope);
        assert_eq!(serialized["pinnedToPalette"], false);
        assert_eq!(serialized["lastVerifyStatus"], "verified");

        let mut updated_same_name = sample_tool("tool-uuid-2-new", "ducat_efficiency");
        updated_same_name.sandbox_code = "return { best: 'Neo P7', ratio: 14.2 };".into();
        updated_same_name.version = 1;
        updated_same_name.updated_at_ms = 1_700_000_005_000;
        let resolved = store
            .upsert_tool(Some(&scope), &updated_same_name)
            .unwrap();
        assert_eq!(resolved.id, "tool-uuid-1");
        assert_eq!(resolved.version, 2);
        assert_eq!(resolved.created_at_ms, 1_700_000_000_000);
        assert_eq!(resolved.updated_at_ms, 1_700_000_005_000);
        assert!(resolved.sandbox_code.contains("Neo P7"));

        let mut explicit_higher_ver = sample_tool("tool-uuid-3", "ducat_efficiency");
        explicit_higher_ver.version = 7;
        explicit_higher_ver.updated_at_ms = 1_700_000_009_000;
        let preserved_ver = store
            .upsert_tool(Some(&scope), &explicit_higher_ver)
            .unwrap();
        assert_eq!(preserved_ver.id, "tool-uuid-1");
        assert_eq!(preserved_ver.version, 7);

        let all = store.list_tools(Some(&scope)).unwrap();
        assert_eq!(all.len(), 1);

        store
            .upsert_tool(Some(&scope), &sample_tool("tool-second", "aya_relic_ranker"))
            .unwrap();
        assert_eq!(store.list_tools(Some(&scope)).unwrap().len(), 2);

        assert!(store.delete_tool(Some(&scope), "ducat_efficiency").unwrap());
        assert!(!store.delete_tool(Some(&scope), "ducat_efficiency").unwrap());
        assert_eq!(store.list_tools(Some(&scope)).unwrap().len(), 1);

        assert!(store.delete_tool(Some(&scope), "tool-second").unwrap());
        assert!(store.list_tools(Some(&scope)).unwrap().is_empty());
    }

    #[test]
    fn scope_isolation_prevents_cross_account_reads_mutations_and_deletes() {
        let store = OrdisToolStore::open(Path::new(":memory:")).unwrap();
        let scope_a = format!("acct-v1-{}", "11112222".repeat(8));
        let scope_b = format!("acct-v1-{}", "33334444".repeat(8));

        store
            .upsert_tool(Some(&scope_a), &sample_tool("shared-id", "shared_name"))
            .unwrap();
        store
            .upsert_watcher(Some(&scope_a), &sample_watcher("watch-id", "cascade_watch"))
            .unwrap();

        assert!(store.list_tools(Some(&scope_b)).unwrap().is_empty());
        assert!(store.list_watchers(Some(&scope_b)).unwrap().is_empty());
        assert!(store
            .set_tool_flags(
                Some(&scope_b),
                "shared_name",
                ToolFlagPatch {
                    enabled: Some(false),
                    ..Default::default()
                },
            )
            .unwrap()
            .is_none());
        assert!(store
            .record_watcher_eval(
                Some(&scope_b),
                "cascade_watch",
                1_700_000_020_000,
                true,
                Some("hit"),
                None,
                None,
            )
            .unwrap()
            .is_none());
        assert!(!store.delete_tool(Some(&scope_b), "shared_name").unwrap());
        assert!(!store.delete_watcher(Some(&scope_b), "cascade_watch").unwrap());

        let b_tool = store
            .upsert_tool(Some(&scope_b), &sample_tool("shared-id", "shared_name"))
            .unwrap();
        assert_eq!(b_tool.account_scope, scope_b);
        assert_eq!(b_tool.version, 1);

        assert_eq!(store.list_tools(Some(&scope_a)).unwrap().len(), 1);
        assert_eq!(store.list_tools(Some(&scope_b)).unwrap().len(), 1);

        let default_tool = store
            .upsert_tool(None, &sample_tool("default-id", "default_tool"))
            .unwrap();
        assert_eq!(default_tool.account_scope, "default");
        assert_eq!(store.list_tools(None).unwrap().len(), 1);
        assert_eq!(
            store.list_tools(Some("   ")).unwrap_err(),
            crate::i18n_error::code("ORDIS_TOOL_SCOPE_INVALID")
        );
    }

    #[test]
    fn ipc_scope_resolution_rejects_cross_account_override_and_invalid_scopes() {
        let active_a = format!("acct-v1-{}", "aaaa1111".repeat(8));
        let other_b = format!("acct-v1-{}", "bbbb2222".repeat(8));

        assert_eq!(
            resolve_scope_checked(Some(&active_a), None).unwrap(),
            active_a
        );
        assert_eq!(
            resolve_scope_checked(Some(&active_a), Some(&active_a)).unwrap(),
            active_a
        );
        assert_eq!(
            resolve_scope_checked(Some("legacy-unassigned"), Some("legacy-unassigned")).unwrap(),
            "legacy-unassigned"
        );

        assert_eq!(
            resolve_scope_checked(Some(&active_a), Some(&other_b)).unwrap_err(),
            crate::i18n_error::code("ORDIS_TOOL_SCOPE_MISMATCH")
        );
        assert_eq!(
            resolve_scope_checked(Some(&active_a), Some("default")).unwrap_err(),
            crate::i18n_error::code("ORDIS_TOOL_SCOPE_MISMATCH")
        );

        let too_long = "a".repeat(MAX_SCOPE_LEN + 1);
        for invalid in ["", "   ", "账号", "../escape", "bad scope", too_long.as_str()] {
            assert_eq!(
                resolve_scope_checked(Some(&active_a), Some(invalid)).unwrap_err(),
                crate::i18n_error::code("ORDIS_TOOL_SCOPE_INVALID"),
                "expected invalid scope rejection for {invalid:?}"
            );
        }

        assert_eq!(
            resolve_scope_checked(None, None).unwrap_err(),
            crate::i18n_error::code("ORDIS_TOOL_SCOPE_INVALID")
        );
        assert_eq!(
            resolve_scope_checked(None, Some(&active_a)).unwrap_err(),
            crate::i18n_error::code("ORDIS_TOOL_SCOPE_INVALID")
        );

        let store = OrdisToolStore::open(Path::new(":memory:")).unwrap();
        for invalid in ["", "   ", "非ASCII", "../etc"] {
            assert_eq!(
                store.list_tools(Some(invalid)).unwrap_err(),
                crate::i18n_error::code("ORDIS_TOOL_SCOPE_INVALID")
            );
            assert_eq!(
                store
                    .upsert_tool(Some(invalid), &sample_tool("t1", "bad_scope_tool"))
                    .unwrap_err(),
                crate::i18n_error::code("ORDIS_TOOL_SCOPE_INVALID")
            );
            assert_eq!(
                store.list_watchers(Some(invalid)).unwrap_err(),
                crate::i18n_error::code("ORDIS_TOOL_SCOPE_INVALID")
            );
            assert_eq!(
                store
                    .upsert_watcher(Some(invalid), &sample_watcher("w1", "bad_scope_watcher"))
                    .unwrap_err(),
                crate::i18n_error::code("ORDIS_TOOL_SCOPE_INVALID")
            );
        }
    }

    #[test]
    fn flag_toggling_and_verification_metadata_patch_preserves_pinned_sort_order() {
        let store = OrdisToolStore::open(Path::new(":memory:")).unwrap();
        let mut t1 = sample_tool("t1", "alpha_tool");
        t1.updated_at_ms = 1_700_000_001_000;
        let mut t2 = sample_tool("t2", "beta_tool");
        t2.updated_at_ms = 1_700_000_009_000;

        store.upsert_tool(Some("acc-flags"), &t1).unwrap();
        store.upsert_tool(Some("acc-flags"), &t2).unwrap();

        let initial_order = store.list_tools(Some("acc-flags")).unwrap();
        assert_eq!(initial_order[0].tool_name, "beta_tool");
        assert_eq!(initial_order[1].tool_name, "alpha_tool");

        let patched = store
            .set_tool_flags(
                Some("acc-flags"),
                "alpha_tool",
                ToolFlagPatch {
                    enabled: Some(false),
                    pinned_to_palette: Some(true),
                    last_verify_status: Some("needs_repair".into()),
                    last_verify_report_json: Some("{\"passed\":false,\"staticViolations\":[\"syntax\"]}".into()),
                    last_verified_at_ms: Some(1_700_000_050_000),
                    sdk_version: None,
                },
            )
            .unwrap()
            .unwrap();
        assert!(!patched.enabled);
        assert!(patched.pinned_to_palette);
        assert_eq!(patched.last_verify_status, "needs_repair");
        assert_eq!(patched.last_verified_at_ms, 1_700_000_050_000);
        assert!(patched.last_verify_report_json.contains("staticViolations"));

        let after_pin = store.list_tools(Some("acc-flags")).unwrap();
        assert_eq!(after_pin[0].tool_name, "alpha_tool");
        assert_eq!(after_pin[1].tool_name, "beta_tool");

        assert!(store
            .set_tool_flags(
                Some("acc-flags"),
                "alpha_tool",
                ToolFlagPatch {
                    last_verify_status: Some("bogus_status".into()),
                    ..Default::default()
                },
            )
            .is_err());
    }

    #[test]
    fn standing_watcher_upsert_eval_tracking_and_delete() {
        let store = OrdisToolStore::open(Path::new(":memory:")).unwrap();
        let created = store
            .upsert_watcher(Some("acc-watch"), &sample_watcher("w-1", "cascade_watch"))
            .unwrap();
        assert_eq!(created.id, "w-1");
        assert_eq!(created.last_evaluated_at_ms, 0);
        assert_eq!(created.last_triggered_at_ms, 0);

        let eval_miss = store
            .record_watcher_eval(
                Some("acc-watch"),
                "cascade_watch",
                1_700_000_100_000,
                false,
                None,
                None,
                None,
            )
            .unwrap()
            .unwrap();
        assert_eq!(eval_miss.last_evaluated_at_ms, 1_700_000_100_000);
        assert_eq!(eval_miss.last_triggered_at_ms, 0);
        assert_eq!(eval_miss.last_trigger_summary, "");

        let eval_hit = store
            .record_watcher_eval(
                Some("acc-watch"),
                "w-1",
                1_700_000_200_000,
                true,
                Some("Steel Path Void Cascade active on Zariman"),
                None,
                None,
            )
            .unwrap()
            .unwrap();
        assert_eq!(eval_hit.last_evaluated_at_ms, 1_700_000_200_000);
        assert_eq!(eval_hit.last_triggered_at_ms, 1_700_000_200_000);
        assert_eq!(
            eval_hit.last_trigger_summary,
            "Steel Path Void Cascade active on Zariman"
        );

        let subsequent_miss = store
            .record_watcher_eval(
                Some("acc-watch"),
                "cascade_watch",
                1_700_000_300_000,
                false,
                None,
                None,
                None,
            )
            .unwrap()
            .unwrap();
        assert_eq!(subsequent_miss.last_evaluated_at_ms, 1_700_000_300_000);
        assert_eq!(subsequent_miss.last_triggered_at_ms, 1_700_000_200_000);
        assert_eq!(
            subsequent_miss.last_trigger_summary,
            "Steel Path Void Cascade active on Zariman"
        );

        let mut conflict_update = sample_watcher("w-new-id", "cascade_watch");
        conflict_update.cooldown_ms = 600_000;
        let updated = store
            .upsert_watcher(Some("acc-watch"), &conflict_update)
            .unwrap();
        assert_eq!(updated.id, "w-1");
        assert_eq!(updated.cooldown_ms, 600_000);
        assert_eq!(store.list_watchers(Some("acc-watch")).unwrap().len(), 1);

        assert!(store.delete_watcher(Some("acc-watch"), "cascade_watch").unwrap());
        assert!(store.list_watchers(Some("acc-watch")).unwrap().is_empty());
    }

    #[test]
    fn enforces_payload_size_bounds_and_per_scope_row_caps() {
        let store = OrdisToolStore::open(Path::new(":memory:")).unwrap();
        let oversized = "x".repeat(MAX_PAYLOAD_BYTES + 1);

        let mut bad_code = sample_tool("t-big-code", "big_code");
        bad_code.sandbox_code = oversized.clone();
        assert!(store.upsert_tool(Some("acc-bounds"), &bad_code).is_err());

        let mut bad_schema = sample_tool("t-big-schema", "big_schema");
        bad_schema.input_schema_json = oversized.clone();
        assert!(store.upsert_tool(Some("acc-bounds"), &bad_schema).is_err());

        let mut bad_report = sample_tool("t-big-report", "big_report");
        bad_report.last_verify_report_json = oversized.clone();
        assert!(store.upsert_tool(Some("acc-bounds"), &bad_report).is_err());

        let mut bad_watcher = sample_watcher("w-big-cond", "big_cond");
        bad_watcher.condition_code = oversized;
        assert!(store.upsert_watcher(Some("acc-bounds"), &bad_watcher).is_err());

        for idx in 0..MAX_TOOLS_PER_SCOPE {
            store
                .upsert_tool(
                    Some("acc-cap"),
                    &sample_tool(&format!("t-{idx}"), &format!("tool_{idx}")),
                )
                .unwrap();
        }
        assert!(store
            .upsert_tool(Some("acc-cap"), &sample_tool("t-overflow", "tool_overflow"))
            .is_err());
        let updated_at_cap = store
            .upsert_tool(Some("acc-cap"), &sample_tool("t-reupsert", "tool_0"))
            .unwrap();
        assert_eq!(updated_at_cap.version, 2);

        for idx in 0..MAX_WATCHERS_PER_SCOPE {
            store
                .upsert_watcher(
                    Some("acc-cap"),
                    &sample_watcher(&format!("w-{idx}"), &format!("watcher_{idx}")),
                )
                .unwrap();
        }
        assert!(store
            .upsert_watcher(
                Some("acc-cap"),
                &sample_watcher("w-overflow", "watcher_overflow"),
            )
            .is_err());
        let watcher_at_cap = store
            .upsert_watcher(Some("acc-cap"), &sample_watcher("w-reupsert", "watcher_0"))
            .unwrap();
        assert_eq!(watcher_at_cap.id, "w-0");
    }

    #[test]
    fn set_tool_flags_persists_sdk_version_and_record_watcher_eval_persists_triggered_at_and_verify_status() {
        let dir = std::env::temp_dir().join(format!(
            "tennoledger-tool-store-rfc-ai5-{}-{}",
            std::process::id(),
            current_unix_ms()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("tools.sqlite3");

        {
            let store = OrdisToolStore::open(&db_path).unwrap();
            let tool = store
                .upsert_tool(Some("acc-sdk"), &sample_tool("tool-sdk-1", "sdk_check_tool"))
                .unwrap();
            assert_eq!(tool.sdk_version, "1.0");

            // Patch sdk_version along with verify metadata.
            let patched = store
                .set_tool_flags(
                    Some("acc-sdk"),
                    "tool-sdk-1",
                    ToolFlagPatch {
                        last_verify_status: Some("verified".into()),
                        last_verified_at_ms: Some(1_700_000_123_000),
                        sdk_version: Some("2.1".into()),
                        ..Default::default()
                    },
                )
                .unwrap()
                .unwrap();
            assert_eq!(patched.sdk_version, "2.1");

            // Omitting sdk_version in a later patch preserves the persisted value.
            let preserved = store
                .set_tool_flags(
                    Some("acc-sdk"),
                    "tool-sdk-1",
                    ToolFlagPatch {
                        pinned_to_palette: Some(true),
                        ..Default::default()
                    },
                )
                .unwrap()
                .unwrap();
            assert_eq!(preserved.sdk_version, "2.1");
            assert!(preserved.pinned_to_palette);

            // Invalid sdk_version is rejected.
            assert_eq!(
                store
                    .set_tool_flags(
                        Some("acc-sdk"),
                        "tool-sdk-1",
                        ToolFlagPatch {
                            sdk_version: Some("bad\nversion".into()),
                            ..Default::default()
                        },
                    )
                    .unwrap_err(),
                crate::i18n_error::code("ORDIS_TOOL_SDK_VERSION_INVALID")
            );

            // Standing watcher persists explicit triggered_at_ms and last_verify_status.
            let watcher = store
                .upsert_watcher(Some("acc-sdk"), &sample_watcher("w-sdk-1", "sdk_watch"))
                .unwrap();
            assert_eq!(watcher.last_verify_status, "verified");

            let eval1 = store
                .record_watcher_eval(
                    Some("acc-sdk"),
                    "w-sdk-1",
                    1_700_000_500_000,
                    true,
                    Some("Triggered on event"),
                    Some(1_700_000_495_000),
                    Some("needs_repair"),
                )
                .unwrap()
                .unwrap();
            assert_eq!(eval1.last_evaluated_at_ms, 1_700_000_500_000);
            assert_eq!(eval1.last_triggered_at_ms, 1_700_000_495_000);
            assert_eq!(eval1.last_verify_status, "needs_repair");

            // Omitting optional fields preserves prior last_verify_status and last_triggered_at_ms.
            let eval2 = store
                .record_watcher_eval(
                    Some("acc-sdk"),
                    "w-sdk-1",
                    1_700_000_600_000,
                    false,
                    None,
                    None,
                    None,
                )
                .unwrap()
                .unwrap();
            assert_eq!(eval2.last_evaluated_at_ms, 1_700_000_600_000);
            assert_eq!(eval2.last_triggered_at_ms, 1_700_000_495_000);
            assert_eq!(eval2.last_verify_status, "needs_repair");

            // Invalid verify status is rejected.
            assert_eq!(
                store
                    .record_watcher_eval(
                        Some("acc-sdk"),
                        "w-sdk-1",
                        1_700_000_700_000,
                        false,
                        None,
                        None,
                        Some("invalid_state"),
                    )
                    .unwrap_err(),
                crate::i18n_error::code("ORDIS_TOOL_VERIFY_STATUS_INVALID")
            );
        }

        // Reopen from disk to prove SQLite persistence round-trip.
        let reopened = OrdisToolStore::open(&db_path).unwrap();
        let tools = reopened.list_tools(Some("acc-sdk")).unwrap();
        assert_eq!(tools.len(), 1);
        assert_eq!(tools[0].sdk_version, "2.1");
        assert!(tools[0].pinned_to_palette);

        let watchers = reopened.list_watchers(Some("acc-sdk")).unwrap();
        assert_eq!(watchers.len(), 1);
        assert_eq!(watchers[0].last_triggered_at_ms, 1_700_000_495_000);
        assert_eq!(watchers[0].last_verify_status, "needs_repair");

        drop(reopened);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn delete_tool_and_watcher_delete_at_most_one_row_preferring_id() {
        let store = OrdisToolStore::open(Path::new(":memory:")).unwrap();
        let make_tool = |id: &str, name: &str| OrdisCustomToolUpsertInput {
            id: id.to_string(),
            tool_name: name.to_string(),
            title_zh: name.to_string(),
            title_en: name.to_string(),
            description: "desc".to_string(),
            input_schema_json: "{}".to_string(),
            sandbox_code: "return { ok: true };".to_string(),
            verification_cases_json: "[]".to_string(),
            sdk_version: "2.1".to_string(),
            version: 1,
            enabled: true,
            pinned_to_palette: false,
            created_by_model: String::new(),
            last_verify_status: "unverified".to_string(),
            last_verify_report_json: String::new(),
            last_verified_at_ms: 0,
            created_at_ms: 1000,
            updated_at_ms: 1000,
        };
        store.upsert_tool(Some("acc"), &make_tool("alpha", "tool_one")).unwrap();
        store.upsert_tool(Some("acc"), &make_tool("tool_two", "alpha")).unwrap();
        assert!(store.delete_tool(Some("acc"), "alpha").unwrap());
        let left_tools = store.list_tools(Some("acc")).unwrap();
        assert_eq!(left_tools.len(), 1);
        assert_eq!(left_tools[0].id, "tool_two");

        let make_watcher = |id: &str, name: &str| OrdisStandingWatcherUpsertInput {
            id: id.to_string(),
            watcher_name: name.to_string(),
            title_zh: name.to_string(),
            title_en: name.to_string(),
            description: "desc".to_string(),
            trigger_events_json: r#"["world_cycle"]"#.to_string(),
            condition_code: "return { triggered: false };".to_string(),
            verification_cases_json: "[]".to_string(),
            cooldown_ms: 60_000,
            enabled: true,
            sdk_version: "2.1".to_string(),
            created_by_model: String::new(),
            last_verify_status: "unverified".to_string(),
            last_evaluated_at_ms: 0,
            last_triggered_at_ms: 0,
            last_trigger_summary: String::new(),
            created_at_ms: 1000,
            updated_at_ms: 1000,
        };
        store.upsert_watcher(Some("acc"), &make_watcher("beta", "watch_one")).unwrap();
        store.upsert_watcher(Some("acc"), &make_watcher("watch_two", "beta")).unwrap();
        assert!(store.delete_watcher(Some("acc"), "beta").unwrap());
        let left_watchers = store.list_watchers(Some("acc")).unwrap();
        assert_eq!(left_watchers.len(), 1);
        assert_eq!(left_watchers[0].id, "watch_two");
    }
}
