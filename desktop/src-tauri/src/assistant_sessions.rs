//! Account-scoped persistent AI conversation store backed by an isolated SQLite WAL database
//! (`assistant-sessions.sqlite3`) so chat writes never contend with the main ledger/collector lock.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;
use tauri::Manager;

const DB_FILE_NAME: &str = "assistant-sessions.sqlite3";
const LEGACY_MAX_SCOPE_LEN: usize = 64;
const MAX_SCOPE_LEN: usize = 96;
const MAX_ID_LEN: usize = 128;
const MAX_TITLE_CHARS: usize = 160;
const MAX_TEXT_BYTES: usize = 256 * 1024;
const MAX_JSON_BYTES: usize = 512 * 1024;
const DEFAULT_PRUNE_KEEP: usize = 60;

pub struct AssistantSessionStore {
    db: Mutex<Connection>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSummary {
    pub id: String,
    pub account_scope: String,
    pub title: String,
    pub pinned: bool,
    pub message_count: i64,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedMessage {
    pub id: String,
    pub seq: i64,
    pub role: String,
    pub content: String,
    pub reasoning: Option<String>,
    pub error_json: Option<String>,
    pub tools_json: Option<String>,
    pub cards_json: Option<String>,
    pub memory_json: Option<String>,
    pub telemetry_json: Option<String>,
    pub created_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionDetail {
    pub id: String,
    pub account_scope: String,
    pub title: String,
    pub pinned: bool,
    pub rolling_summary: Option<String>,
    pub summary_upto_seq: i64,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
    pub messages: Vec<PersistedMessage>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionUpsertInput {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub pinned: Option<bool>,
    #[serde(default)]
    pub rolling_summary: Option<String>,
    #[serde(default)]
    pub summary_upto_seq: Option<i64>,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedLoadoutRecord {
    pub id: String,
    pub account_scope: String,
    pub equipment_id: String,
    pub title: String,
    pub source_label: Option<String>,
    pub source_url: Option<String>,
    pub loadout_json: String,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveLoadoutInput {
    pub id: String,
    pub equipment_id: String,
    pub title: String,
    #[serde(default)]
    pub source_label: Option<String>,
    #[serde(default)]
    pub source_url: Option<String>,
    pub loadout_json: String,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

fn sanitize_scope(scope: Option<&str>) -> String {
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

fn legacy_truncated_scope(safe_scope: &str) -> Option<&str> {
    if safe_scope.len() > LEGACY_MAX_SCOPE_LEN {
        Some(&safe_scope[..LEGACY_MAX_SCOPE_LEN])
    } else {
        None
    }
}

fn migrate_legacy_scope(conn: &Connection, safe_scope: &str) -> Result<(), String> {
    let Some(legacy_scope) = legacy_truncated_scope(safe_scope) else {
        return Ok(());
    };
    conn.execute(
        "UPDATE assistant_sessions SET account_scope = ?1 WHERE account_scope = ?2",
        params![safe_scope, legacy_scope],
    )
    .map_err(|e| format!("迁移旧版会话作用域失败：{e}"))?;
    conn.execute(
        "UPDATE assistant_loadouts SET account_scope = ?1 WHERE account_scope = ?2",
        params![safe_scope, legacy_scope],
    )
    .map_err(|e| format!("迁移旧版配卡作用域失败：{e}"))?;
    Ok(())
}

fn valid_id(id: &str) -> bool {
    let trimmed = id.trim();
    !trimmed.is_empty()
        && trimmed.len() <= MAX_ID_LEN
        && trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b':'))
}

fn sanitize_title_optional(raw: &str) -> String {
    let trimmed = raw.trim().replace(['\r', '\n'], " ");
    trimmed.chars().take(MAX_TITLE_CHARS).collect()
}

fn sanitize_title(raw: &str) -> String {
    let collapsed = sanitize_title_optional(raw);
    if collapsed.is_empty() {
        "新对话".into()
    } else {
        collapsed
    }
}

fn escape_like_pattern(raw: &str) -> String {
    let mut escaped = String::with_capacity(raw.len() + 2);
    escaped.push('%');
    for ch in raw.chars() {
        match ch {
            '\\' | '%' | '_' => {
                escaped.push('\\');
                escaped.push(ch);
            }
            _ => escaped.push(ch),
        }
    }
    escaped.push('%');
    escaped
}

fn map_session_summary_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<SessionSummary> {
    Ok(SessionSummary {
        id: row.get(0)?,
        account_scope: row.get(1)?,
        title: row.get(2)?,
        pinned: row.get::<_, i64>(3)? != 0,
        message_count: row.get(4)?,
        created_at_ms: row.get(5)?,
        updated_at_ms: row.get(6)?,
    })
}

fn check_opt_bytes(field: &Option<String>, max_bytes: usize, label: &str) -> Result<(), String> {
    if let Some(ref s) = field {
        if s.len() > max_bytes {
            return Err(format!("{label} 超过最大长度限制"));
        }
    }
    Ok(())
}

impl AssistantSessionStore {
    pub fn open_in_dir(dir: &Path) -> Result<Self, String> {
        std::fs::create_dir_all(dir).map_err(|e| format!("无法创建会话数据目录：{e}"))?;
        Self::open(&dir.join(DB_FILE_NAME))
    }

    pub fn open(path: &Path) -> Result<Self, String> {
        let conn = Connection::open(path).map_err(|e| format!("无法打开 AI 会话数据库：{e}"))?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;

             CREATE TABLE IF NOT EXISTS assistant_sessions (
                 id               TEXT PRIMARY KEY,
                 account_scope    TEXT NOT NULL,
                 title            TEXT NOT NULL,
                 pinned           INTEGER NOT NULL DEFAULT 0,
                 rolling_summary  TEXT,
                 summary_upto_seq INTEGER NOT NULL DEFAULT 0,
                 created_at_ms    INTEGER NOT NULL,
                 updated_at_ms    INTEGER NOT NULL
             );

             CREATE INDEX IF NOT EXISTS idx_assistant_sessions_scope_updated
                 ON assistant_sessions(account_scope, pinned DESC, updated_at_ms DESC);

             CREATE TABLE IF NOT EXISTS assistant_messages (
                 id             TEXT PRIMARY KEY,
                 session_id     TEXT NOT NULL REFERENCES assistant_sessions(id) ON DELETE CASCADE,
                 seq            INTEGER NOT NULL,
                 role           TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
                 content        TEXT NOT NULL,
                 reasoning      TEXT,
                 error_json     TEXT,
                 tools_json     TEXT,
                 cards_json     TEXT,
                 memory_json    TEXT,
                 telemetry_json TEXT,
                 created_at_ms  INTEGER NOT NULL
             );

             CREATE INDEX IF NOT EXISTS idx_assistant_messages_session_seq
                 ON assistant_messages(session_id, seq ASC);

             CREATE TABLE IF NOT EXISTS assistant_loadouts (
                 id            TEXT PRIMARY KEY,
                 account_scope TEXT NOT NULL,
                 equipment_id  TEXT NOT NULL,
                 title         TEXT NOT NULL,
                 source_label  TEXT,
                 source_url    TEXT,
                 loadout_json  TEXT NOT NULL,
                 created_at_ms INTEGER NOT NULL,
                 updated_at_ms INTEGER NOT NULL
             );

             CREATE INDEX IF NOT EXISTS idx_assistant_loadouts_scope_updated
                 ON assistant_loadouts(account_scope, updated_at_ms DESC);",
        )
        .map_err(|e| format!("无法初始化 AI 会话表结构：{e}"))?;
        Ok(Self {
            db: Mutex::new(conn),
        })
    }

    pub fn list(
        &self,
        scope: Option<&str>,
        limit: u32,
        query: Option<&str>,
    ) -> Result<Vec<SessionSummary>, String> {
        let safe_scope = sanitize_scope(scope);
        let safe_limit = limit.clamp(1, 200) as i64;
        let normalized_query = query.map(str::trim).filter(|q| !q.is_empty());
        let conn = self.db.lock().map_err(|_| "AI 会话数据库锁错误".to_string())?;
        migrate_legacy_scope(&conn, &safe_scope)?;

        let mut out = Vec::new();
        if let Some(q) = normalized_query {
            let pattern = escape_like_pattern(q);
            let mut stmt = conn
                .prepare(
                    "SELECT s.id, s.account_scope, s.title, s.pinned,
                            (SELECT COUNT(*) FROM assistant_messages m WHERE m.session_id = s.id) AS msg_count,
                            s.created_at_ms, s.updated_at_ms
                     FROM assistant_sessions s
                     WHERE s.account_scope = ?1
                       AND (
                           s.title LIKE ?2 ESCAPE '\\'
                           OR EXISTS (
                               SELECT 1 FROM assistant_messages m
                               WHERE m.session_id = s.id
                                 AND m.content LIKE ?2 ESCAPE '\\'
                           )
                       )
                     ORDER BY s.pinned DESC, s.updated_at_ms DESC
                     LIMIT ?3",
                )
                .map_err(|e| format!("搜索会话列表失败：{e}"))?;
            let rows = stmt
                .query_map(params![safe_scope, pattern, safe_limit], map_session_summary_row)
                .map_err(|e| format!("读取搜索结果失败：{e}"))?;
            for row in rows {
                out.push(row.map_err(|e| format!("解析会话记录失败：{e}"))?);
            }
        } else {
            let mut stmt = conn
                .prepare(
                    "SELECT s.id, s.account_scope, s.title, s.pinned,
                            (SELECT COUNT(*) FROM assistant_messages m WHERE m.session_id = s.id) AS msg_count,
                            s.created_at_ms, s.updated_at_ms
                     FROM assistant_sessions s
                     WHERE s.account_scope = ?1
                     ORDER BY s.pinned DESC, s.updated_at_ms DESC
                     LIMIT ?2",
                )
                .map_err(|e| format!("查询会话列表失败：{e}"))?;
            let rows = stmt
                .query_map(params![safe_scope, safe_limit], map_session_summary_row)
                .map_err(|e| format!("读取会话列表失败：{e}"))?;
            for row in rows {
                out.push(row.map_err(|e| format!("解析会话记录失败：{e}"))?);
            }
        }
        Ok(out)
    }

    pub fn load(&self, scope: Option<&str>, session_id: &str) -> Result<Option<SessionDetail>, String> {
        if !valid_id(session_id) {
            return Err("无效的会话 ID".into());
        }
        let safe_scope = sanitize_scope(scope);
        let conn = self.db.lock().map_err(|_| "AI 会话数据库锁错误".to_string())?;
        migrate_legacy_scope(&conn, &safe_scope)?;
        let session_row: Option<(String, String, String, i64, Option<String>, i64, i64, i64)> = conn
            .query_row(
                "SELECT id, account_scope, title, pinned, rolling_summary, summary_upto_seq, created_at_ms, updated_at_ms
                 FROM assistant_sessions
                 WHERE id = ?1 AND account_scope = ?2",
                params![session_id.trim(), safe_scope],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                        row.get(7)?,
                    ))
                },
            )
            .optional()
            .map_err(|e| format!("读取会话失败：{e}"))?;

        let Some((id, account_scope, title, pinned, rolling_summary, summary_upto_seq, created_at_ms, updated_at_ms)) =
            session_row
        else {
            return Ok(None);
        };

        let mut stmt = conn
            .prepare(
                "SELECT id, seq, role, content, reasoning, error_json, tools_json, cards_json, memory_json, telemetry_json, created_at_ms
                 FROM assistant_messages
                 WHERE session_id = ?1
                 ORDER BY seq ASC, created_at_ms ASC",
            )
            .map_err(|e| format!("查询会话消息失败：{e}"))?;
        let rows = stmt
            .query_map(params![&id], |row| {
                Ok(PersistedMessage {
                    id: row.get(0)?,
                    seq: row.get(1)?,
                    role: row.get(2)?,
                    content: row.get(3)?,
                    reasoning: row.get(4)?,
                    error_json: row.get(5)?,
                    tools_json: row.get(6)?,
                    cards_json: row.get(7)?,
                    memory_json: row.get(8)?,
                    telemetry_json: row.get(9)?,
                    created_at_ms: row.get(10)?,
                })
            })
            .map_err(|e| format!("读取会话消息失败：{e}"))?;

        let mut messages = Vec::new();
        for row in rows {
            messages.push(row.map_err(|e| format!("解析会话消息失败：{e}"))?);
        }

        Ok(Some(SessionDetail {
            id,
            account_scope,
            title,
            pinned: pinned != 0,
            rolling_summary,
            summary_upto_seq,
            created_at_ms,
            updated_at_ms,
            messages,
        }))
    }

    pub fn upsert_turn(
        &self,
        scope: Option<&str>,
        session: &SessionUpsertInput,
        messages: &[PersistedMessage],
    ) -> Result<(), String> {
        if !valid_id(&session.id) {
            return Err("无效的会话 ID".into());
        }
        if messages.len() > 200 {
            return Err("单次保存的消息条数超过上限".into());
        }
        let safe_scope = sanitize_scope(scope);
        let raw_title = sanitize_title_optional(&session.title);
        let insert_title = if raw_title.is_empty() {
            "新对话".to_string()
        } else {
            raw_title.clone()
        };
        check_opt_bytes(&session.rolling_summary, MAX_TEXT_BYTES, "会话摘要")?;

        for msg in messages {
            if !valid_id(&msg.id) {
                return Err("无效的消息 ID".into());
            }
            if msg.role != "user" && msg.role != "assistant" {
                return Err("无效的消息角色".into());
            }
            if msg.content.len() > MAX_TEXT_BYTES {
                return Err("消息正文超过大小限制".into());
            }
            check_opt_bytes(&msg.reasoning, MAX_TEXT_BYTES, "思考过程")?;
            check_opt_bytes(&msg.error_json, MAX_JSON_BYTES, "错误数据")?;
            check_opt_bytes(&msg.tools_json, MAX_JSON_BYTES, "工具记录")?;
            check_opt_bytes(&msg.cards_json, MAX_JSON_BYTES, "结果卡片")?;
            check_opt_bytes(&msg.memory_json, MAX_JSON_BYTES, "工作记忆")?;
            check_opt_bytes(&msg.telemetry_json, MAX_JSON_BYTES, "遥测数据")?;
        }

        let mut conn = self.db.lock().map_err(|_| "AI 会话数据库锁错误".to_string())?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("开启会话写入事务失败：{e}"))?;
        migrate_legacy_scope(&tx, &safe_scope)?;

        // Prevent cross-scope hijack if session ID already exists under another account scope.
        let existing_scope: Option<String> = tx
            .query_row(
                "SELECT account_scope FROM assistant_sessions WHERE id = ?1",
                params![session.id.trim()],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("检查会话归属失败：{e}"))?;
        if let Some(owner) = existing_scope {
            if owner != safe_scope {
                return Err("拒绝跨账号修改 AI 会话".into());
            }
        }

        tx.execute(
            "INSERT INTO assistant_sessions (id, account_scope, title, pinned, rolling_summary, summary_upto_seq, created_at_ms, updated_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(id) DO UPDATE SET
                 title = CASE WHEN ?10 != '' THEN ?10 ELSE assistant_sessions.title END,
                 pinned = COALESCE(?9, assistant_sessions.pinned),
                 rolling_summary = COALESCE(excluded.rolling_summary, assistant_sessions.rolling_summary),
                 summary_upto_seq = MAX(assistant_sessions.summary_upto_seq, excluded.summary_upto_seq),
                 updated_at_ms = excluded.updated_at_ms",
            params![
                session.id.trim(),
                &safe_scope,
                &insert_title,
                i64::from(session.pinned.unwrap_or(false)),
                &session.rolling_summary,
                session.summary_upto_seq.unwrap_or(0),
                session.created_at_ms,
                session.updated_at_ms,
                session.pinned.map(i64::from),
                &raw_title,
            ],
        )
        .map_err(|e| format!("保存会话元信息失败：{e}"))?;

        for msg in messages {
            let changed = tx.execute(
                "INSERT INTO assistant_messages (
                     id, session_id, seq, role, content, reasoning,
                     error_json, tools_json, cards_json, memory_json, telemetry_json, created_at_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                 ON CONFLICT(id) DO UPDATE SET
                     seq = excluded.seq,
                     content = excluded.content,
                     reasoning = excluded.reasoning,
                     error_json = excluded.error_json,
                     tools_json = excluded.tools_json,
                     cards_json = excluded.cards_json,
                     memory_json = excluded.memory_json,
                     telemetry_json = excluded.telemetry_json
                 WHERE assistant_messages.session_id = excluded.session_id",
                params![
                    msg.id.trim(),
                    session.id.trim(),
                    msg.seq,
                    &msg.role,
                    &msg.content,
                    &msg.reasoning,
                    &msg.error_json,
                    &msg.tools_json,
                    &msg.cards_json,
                    &msg.memory_json,
                    &msg.telemetry_json,
                    msg.created_at_ms,
                ],
            )
            .map_err(|e| format!("保存会话消息失败：{e}"))?;
            if changed == 0 {
                return Err("拒绝跨会话覆写 AI 消息".into());
            }
        }

        // Prune oldest non-pinned sessions beyond DEFAULT_PRUNE_KEEP per scope.
        tx.execute(
            "DELETE FROM assistant_sessions
             WHERE id IN (
                 SELECT id FROM assistant_sessions
                 WHERE account_scope = ?1 AND pinned = 0
                 ORDER BY updated_at_ms DESC
                 LIMIT -1 OFFSET ?2
             )",
            params![&safe_scope, DEFAULT_PRUNE_KEEP as i64],
        )
        .map_err(|e| format!("清理历史会话失败：{e}"))?;

        tx.commit().map_err(|e| format!("提交会话事务失败：{e}"))?;
        Ok(())
    }

    pub fn update_cards(
        &self,
        scope: Option<&str>,
        session_id: &str,
        message_id: &str,
        cards_json: &str,
    ) -> Result<bool, String> {
        if !valid_id(session_id) || !valid_id(message_id) {
            return Err("无效的会话或消息 ID".into());
        }
        if cards_json.len() > MAX_JSON_BYTES {
            return Err("卡片数据超过大小限制".into());
        }
        let safe_scope = sanitize_scope(scope);
        let conn = self.db.lock().map_err(|_| "AI 会话数据库锁错误".to_string())?;
        migrate_legacy_scope(&conn, &safe_scope)?;
        let changed = conn
            .execute(
                "UPDATE assistant_messages
                 SET cards_json = ?1
                 WHERE id = ?2
                   AND session_id = ?3
                   AND EXISTS (
                       SELECT 1 FROM assistant_sessions s
                       WHERE s.id = ?3 AND s.account_scope = ?4
                   )",
                params![cards_json, message_id.trim(), session_id.trim(), safe_scope],
            )
            .map_err(|e| format!("更新卡片状态失败：{e}"))?;
        Ok(changed > 0)
    }

    pub fn rename(&self, scope: Option<&str>, session_id: &str, title: &str) -> Result<bool, String> {
        if !valid_id(session_id) {
            return Err("无效的会话 ID".into());
        }
        let safe_scope = sanitize_scope(scope);
        let safe_title = sanitize_title(title);
        let conn = self.db.lock().map_err(|_| "AI 会话数据库锁错误".to_string())?;
        migrate_legacy_scope(&conn, &safe_scope)?;
        let changed = conn
            .execute(
                "UPDATE assistant_sessions SET title = ?1 WHERE id = ?2 AND account_scope = ?3",
                params![safe_title, session_id.trim(), safe_scope],
            )
            .map_err(|e| format!("重命名会话失败：{e}"))?;
        Ok(changed > 0)
    }

    pub fn set_pinned(
        &self,
        scope: Option<&str>,
        session_id: &str,
        pinned: bool,
    ) -> Result<bool, String> {
        if !valid_id(session_id) {
            return Err("无效的会话 ID".into());
        }
        let safe_scope = sanitize_scope(scope);
        let conn = self.db.lock().map_err(|_| "AI 会话数据库锁错误".to_string())?;
        migrate_legacy_scope(&conn, &safe_scope)?;
        let changed = conn
            .execute(
                "UPDATE assistant_sessions SET pinned = ?1 WHERE id = ?2 AND account_scope = ?3",
                params![i64::from(pinned), session_id.trim(), safe_scope],
            )
            .map_err(|e| format!("更新会话置顶状态失败：{e}"))?;
        Ok(changed > 0)
    }

    pub fn delete(&self, scope: Option<&str>, session_id: &str) -> Result<bool, String> {
        if !valid_id(session_id) {
            return Err("无效的会话 ID".into());
        }
        let safe_scope = sanitize_scope(scope);
        let conn = self.db.lock().map_err(|_| "AI 会话数据库锁错误".to_string())?;
        migrate_legacy_scope(&conn, &safe_scope)?;
        let changed = conn
            .execute(
                "DELETE FROM assistant_sessions WHERE id = ?1 AND account_scope = ?2",
                params![session_id.trim(), safe_scope],
            )
            .map_err(|e| format!("删除会话失败：{e}"))?;
        Ok(changed > 0)
    }

    pub fn truncate_from(
        &self,
        scope: Option<&str>,
        session_id: &str,
        from_seq: i64,
    ) -> Result<usize, String> {
        if !valid_id(session_id) {
            return Err("无效的会话 ID".into());
        }
        let safe_scope = sanitize_scope(scope);
        let mut conn = self.db.lock().map_err(|_| "AI 会话数据库锁错误".to_string())?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("开启会话截断事务失败：{e}"))?;
        migrate_legacy_scope(&tx, &safe_scope)?;
        let removed = tx
            .execute(
                "DELETE FROM assistant_messages
                 WHERE session_id = ?1
                   AND seq >= ?2
                   AND EXISTS (
                       SELECT 1 FROM assistant_sessions s
                       WHERE s.id = ?1 AND s.account_scope = ?3
                   )",
                params![session_id.trim(), from_seq, safe_scope],
            )
            .map_err(|e| format!("截断会话消息失败：{e}"))?;
        tx.execute(
            "UPDATE assistant_sessions
             SET rolling_summary = NULL, summary_upto_seq = 0
             WHERE id = ?1 AND account_scope = ?2 AND summary_upto_seq >= ?3",
            params![session_id.trim(), safe_scope, from_seq],
        )
        .map_err(|e| format!("重置会话摘要失败：{e}"))?;
        tx.commit()
            .map_err(|e| format!("提交会话截断事务失败：{e}"))?;
        Ok(removed)
    }
    pub fn list_loadouts(
        &self,
        scope: Option<&str>,
        limit: u32,
    ) -> Result<Vec<SavedLoadoutRecord>, String> {
        let safe_scope = sanitize_scope(scope);
        let safe_limit = limit.clamp(1, 200) as i64;
        let conn = self.db.lock().map_err(|_| "AI 配卡数据库锁错误".to_string())?;
        migrate_legacy_scope(&conn, &safe_scope)?;
        let mut stmt = conn
            .prepare(
                "SELECT id, account_scope, equipment_id, title, source_label, source_url, loadout_json, created_at_ms, updated_at_ms
                 FROM assistant_loadouts
                 WHERE account_scope = ?1
                 ORDER BY updated_at_ms DESC
                 LIMIT ?2",
            )
            .map_err(|e| format!("查询已保存配卡失败：{e}"))?;
        let rows = stmt
            .query_map(params![safe_scope, safe_limit], |row| {
                Ok(SavedLoadoutRecord {
                    id: row.get(0)?,
                    account_scope: row.get(1)?,
                    equipment_id: row.get(2)?,
                    title: row.get(3)?,
                    source_label: row.get(4)?,
                    source_url: row.get(5)?,
                    loadout_json: row.get(6)?,
                    created_at_ms: row.get(7)?,
                    updated_at_ms: row.get(8)?,
                })
            })
            .map_err(|e| format!("读取配卡列表失败：{e}"))?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| format!("解析配卡记录失败：{e}"))?);
        }
        Ok(out)
    }

    pub fn save_loadout(
        &self,
        scope: Option<&str>,
        input: &SaveLoadoutInput,
    ) -> Result<(), String> {
        if !valid_id(&input.id) {
            return Err("无效的配卡 ID".into());
        }
        if input.equipment_id.trim().is_empty() || input.equipment_id.len() > 256 {
            return Err("无效的装备 ID".into());
        }
        if input.loadout_json.len() > MAX_JSON_BYTES {
            return Err("配卡数据超过大小限制".into());
        }
        let safe_scope = sanitize_scope(scope);
        let safe_title = sanitize_title(&input.title);
        let conn = self.db.lock().map_err(|_| "AI 配卡数据库锁错误".to_string())?;
        migrate_legacy_scope(&conn, &safe_scope)?;

        let existing_scope: Option<String> = conn
            .query_row(
                "SELECT account_scope FROM assistant_loadouts WHERE id = ?1",
                params![input.id.trim()],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("检查配卡归属失败：{e}"))?;
        if let Some(owner) = existing_scope {
            if owner != safe_scope {
                return Err("拒绝跨账号修改已保存配卡".into());
            }
        }

        conn.execute(
            "INSERT INTO assistant_loadouts (
                 id, account_scope, equipment_id, title, source_label, source_url, loadout_json, created_at_ms, updated_at_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(id) DO UPDATE SET
                 equipment_id = excluded.equipment_id,
                 title = excluded.title,
                 source_label = excluded.source_label,
                 source_url = excluded.source_url,
                 loadout_json = excluded.loadout_json,
                 updated_at_ms = excluded.updated_at_ms",
            params![
                input.id.trim(),
                safe_scope,
                input.equipment_id.trim(),
                safe_title,
                input.source_label.as_deref().map(|s| s.trim().chars().take(80).collect::<String>()),
                input.source_url.as_deref().map(|s| s.trim().chars().take(512).collect::<String>()),
                &input.loadout_json,
                input.created_at_ms,
                input.updated_at_ms,
            ],
        )
        .map_err(|e| format!("保存配卡失败：{e}"))?;
        Ok(())
    }

    pub fn delete_loadout(&self, scope: Option<&str>, id: &str) -> Result<bool, String> {
        if !valid_id(id) {
            return Err("无效的配卡 ID".into());
        }
        let safe_scope = sanitize_scope(scope);
        let conn = self.db.lock().map_err(|_| "AI 配卡数据库锁错误".to_string())?;
        migrate_legacy_scope(&conn, &safe_scope)?;
        let changed = conn
            .execute(
                "DELETE FROM assistant_loadouts WHERE id = ?1 AND account_scope = ?2",
                params![id.trim(), safe_scope],
            )
            .map_err(|e| format!("删除配卡失败：{e}"))?;
        Ok(changed > 0)
    }
}

#[tauri::command]
pub async fn assistant_loadout_list(
    scope: Option<String>,
    limit: Option<u32>,
    app: tauri::AppHandle,
) -> Result<Vec<SavedLoadoutRecord>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("assistant_loadout_list");
        app.state::<AssistantSessionStore>()
            .list_loadouts(scope.as_deref(), limit.unwrap_or(100))
    })
    .await
    .map_err(|_| "配卡读取任务失败".to_string())?
}

#[tauri::command]
pub async fn assistant_loadout_save(
    scope: Option<String>,
    loadout: SaveLoadoutInput,
    app: tauri::AppHandle,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("assistant_loadout_save");
        app.state::<AssistantSessionStore>()
            .save_loadout(scope.as_deref(), &loadout)
    })
    .await
    .map_err(|_| "配卡保存任务失败".to_string())?
}

#[tauri::command]
pub async fn assistant_loadout_delete(
    scope: Option<String>,
    id: String,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<AssistantSessionStore>()
            .delete_loadout(scope.as_deref(), &id)
    })
    .await
    .map_err(|_| "配卡删除任务失败".to_string())?
}

#[tauri::command]
pub async fn assistant_session_list(
    scope: Option<String>,
    limit: Option<u32>,
    query: Option<String>,
    app: tauri::AppHandle,
) -> Result<Vec<SessionSummary>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("assistant_session_list");
        app.state::<AssistantSessionStore>().list(
            scope.as_deref(),
            limit.unwrap_or(50),
            query.as_deref(),
        )
    })
    .await
    .map_err(|_| "会话列表读取任务失败".to_string())?
}

#[tauri::command]
pub async fn assistant_session_load(
    scope: Option<String>,
    session_id: String,
    app: tauri::AppHandle,
) -> Result<Option<SessionDetail>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("assistant_session_load");
        app.state::<AssistantSessionStore>()
            .load(scope.as_deref(), &session_id)
    })
    .await
    .map_err(|_| "会话加载任务失败".to_string())?
}

#[tauri::command]
pub async fn assistant_session_upsert_turn(
    scope: Option<String>,
    session: SessionUpsertInput,
    messages: Vec<PersistedMessage>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("assistant_session_upsert_turn");
        app.state::<AssistantSessionStore>()
            .upsert_turn(scope.as_deref(), &session, &messages)
    })
    .await
    .map_err(|_| "会话保存任务失败".to_string())?
}

#[tauri::command]
pub async fn assistant_session_update_cards(
    scope: Option<String>,
    session_id: String,
    message_id: String,
    cards_json: String,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<AssistantSessionStore>().update_cards(
            scope.as_deref(),
            &session_id,
            &message_id,
            &cards_json,
        )
    })
    .await
    .map_err(|_| "卡片更新任务失败".to_string())?
}

#[tauri::command]
pub async fn assistant_session_rename(
    scope: Option<String>,
    session_id: String,
    title: String,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<AssistantSessionStore>()
            .rename(scope.as_deref(), &session_id, &title)
    })
    .await
    .map_err(|_| "会话重命名任务失败".to_string())?
}

#[tauri::command]
pub async fn assistant_session_pin(
    scope: Option<String>,
    session_id: String,
    pinned: bool,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<AssistantSessionStore>()
            .set_pinned(scope.as_deref(), &session_id, pinned)
    })
    .await
    .map_err(|_| "会话置顶任务失败".to_string())?
}

#[tauri::command]
pub async fn assistant_session_delete(
    scope: Option<String>,
    session_id: String,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<AssistantSessionStore>()
            .delete(scope.as_deref(), &session_id)
    })
    .await
    .map_err(|_| "会话删除任务失败".to_string())?
}

#[tauri::command]
pub async fn assistant_session_truncate_from(
    scope: Option<String>,
    session_id: String,
    from_seq: i64,
    app: tauri::AppHandle,
) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<AssistantSessionStore>().truncate_from(
            scope.as_deref(),
            &session_id,
            from_seq,
        )
    })
    .await
    .map_err(|_| "会话截断任务失败".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_msg(id: &str, seq: i64, role: &str, content: &str) -> PersistedMessage {
        PersistedMessage {
            id: id.into(),
            seq,
            role: role.into(),
            content: content.into(),
            reasoning: None,
            error_json: None,
            tools_json: None,
            cards_json: None,
            memory_json: None,
            telemetry_json: None,
            created_at_ms: 1_700_000_000_000 + seq * 1000,
        }
    }

    #[test]
    fn sqlite_sessions_round_trip_scope_isolation_and_truncate() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        let sess = SessionUpsertInput {
            id: "sess-1".into(),
            title: "阿耶置换测算".into(),
            pinned: Some(false),
            rolling_summary: None,
            summary_upto_seq: Some(0),
            created_at_ms: 1_700_000_000_000,
            updated_at_ms: 1_700_000_002_000,
        };
        store
            .upsert_turn(
                Some("acc-a"),
                &sess,
                &[
                    make_msg("m1", 1, "user", "阿耶怎么换？"),
                    make_msg("m2", 2, "assistant", "推荐换 Axi V10"),
                ],
            )
            .unwrap();

        // Scope isolation: acc-b cannot see or hijack acc-a's session.
        assert!(store.list(Some("acc-b"), 20, None).unwrap().is_empty());
        assert!(store.load(Some("acc-b"), "sess-1").unwrap().is_none());
        assert!(store.upsert_turn(Some("acc-b"), &sess, &[]).is_err());
        assert!(!store.delete(Some("acc-b"), "sess-1").unwrap());

        // acc-a loads full history cleanly.
        let list = store.list(Some("acc-a"), 20, None).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].message_count, 2);

        let loaded = store.load(Some("acc-a"), "sess-1").unwrap().unwrap();
        assert_eq!(loaded.messages.len(), 2);
        assert_eq!(loaded.messages[1].content, "推荐换 Axi V10");

        // Update cards JSON on message m2.
        assert!(store
            .update_cards(Some("acc-a"), "sess-1", "m2", "[{\"kind\":\"aya_exchange\"}]")
            .unwrap());
        let reloaded = store.load(Some("acc-a"), "sess-1").unwrap().unwrap();
        assert_eq!(
            reloaded.messages[1].cards_json.as_deref(),
            Some("[{\"kind\":\"aya_exchange\"}]")
        );

        // Pin & rename.
        assert!(store.set_pinned(Some("acc-a"), "sess-1", true).unwrap());
        assert!(store.rename(Some("acc-a"), "sess-1", "重生核桃笔记").unwrap());
        assert_eq!(store.list(Some("acc-a"), 20, None).unwrap()[0].title, "重生核桃笔记");
        assert!(store.list(Some("acc-a"), 20, None).unwrap()[0].pinned);

        // Truncate from seq 2 (for regenerate).
        assert_eq!(store.truncate_from(Some("acc-a"), "sess-1", 2).unwrap(), 1);
        assert_eq!(store.load(Some("acc-a"), "sess-1").unwrap().unwrap().messages.len(), 1);

        // Delete cascades cleanly.
        assert!(store.delete(Some("acc-a"), "sess-1").unwrap());
        assert!(store.list(Some("acc-a"), 20, None).unwrap().is_empty());
    }

    #[test]
    fn sqlite_sessions_full_text_search_matches_title_and_message_content_with_escaping() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();

        let sess_title = SessionUpsertInput {
            id: "sess-title".into(),
            title: "托里德配卡笔记".into(),
            pinned: Some(false),
            rolling_summary: None,
            summary_upto_seq: Some(0),
            created_at_ms: 1_700_000_000_000,
            updated_at_ms: 1_700_000_003_000,
        };
        store
            .upsert_turn(
                Some("acc-a"),
                &sess_title,
                &[make_msg("mt1", 1, "user", "常规钢铁生存配卡")],
            )
            .unwrap();

        let sess_body = SessionUpsertInput {
            id: "sess-body".into(),
            title: "日常闲聊".into(),
            pinned: Some(true),
            rolling_summary: None,
            summary_upto_seq: Some(0),
            created_at_ms: 1_700_000_000_000,
            updated_at_ms: 1_700_000_001_000,
        };
        store
            .upsert_turn(
                Some("acc-a"),
                &sess_body,
                &[
                    make_msg("mb1", 1, "user", "这次掉落了 100%_crit\\riven 紫卡"),
                    make_msg("mb2", 2, "assistant", "建议保留并搭配 Axi V10 遗物一起看行情"),
                ],
            )
            .unwrap();

        let sess_other_scope = SessionUpsertInput {
            id: "sess-other".into(),
            title: "Axi V10 跨账号隔离测试".into(),
            pinned: Some(false),
            rolling_summary: None,
            summary_upto_seq: Some(0),
            created_at_ms: 1_700_000_000_000,
            updated_at_ms: 1_700_000_009_000,
        };
        store
            .upsert_turn(
                Some("acc-b"),
                &sess_other_scope,
                &[make_msg("mo1", 1, "user", "Axi V10 仅属于 acc-b")],
            )
            .unwrap();

        // Search matching message body only (title is "日常闲聊"), respecting account scope.
        let by_body = store.list(Some("acc-a"), 20, Some("Axi V10")).unwrap();
        assert_eq!(by_body.len(), 1);
        assert_eq!(by_body[0].id, "sess-body");
        assert_eq!(by_body[0].message_count, 2);

        // Search matching session title.
        let by_title = store.list(Some("acc-a"), 20, Some("托里德")).unwrap();
        assert_eq!(by_title.len(), 1);
        assert_eq!(by_title[0].id, "sess-title");

        // Escaped LIKE wildcards: literal "100%_crit\riven" matches only sess-body,
        // and bare "%" does NOT act as a wildcard matching sess-title.
        let literal_special = store
            .list(Some("acc-a"), 20, Some("100%_crit\\riven"))
            .unwrap();
        assert_eq!(literal_special.len(), 1);
        assert_eq!(literal_special[0].id, "sess-body");

        let bare_percent = store.list(Some("acc-a"), 20, Some("%")).unwrap();
        assert_eq!(bare_percent.len(), 1);
        assert_eq!(bare_percent[0].id, "sess-body");

        // Blank/whitespace query behaves identically to None and preserves pinned ordering.
        let all = store.list(Some("acc-a"), 20, Some("   ")).unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(all[0].id, "sess-body");
        assert_eq!(all[1].id, "sess-title");
    }

    #[test]
    fn sqlite_loadouts_round_trip_and_scope_isolation() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        let input = SaveLoadoutInput {
            id: "build-torid-1".into(),
            equipment_id: "/Lotus/Weapons/Infested/LongGuns/Torid".into(),
            title: "托里德灵化 钢铁毕业配卡".into(),
            source_label: Some("Overframe".into()),
            source_url: Some("https://overframe.gg/build/123".into()),
            loadout_json: "{\"equipmentId\":\"/Lotus/Weapons/Infested/LongGuns/Torid\"}".into(),
            created_at_ms: 1_700_000_000_000,
            updated_at_ms: 1_700_000_001_000,
        };
        store.save_loadout(Some("acc-a"), &input).unwrap();
        let initial_rows = store.list_loadouts(Some("acc-a"), 20).unwrap();
        assert_eq!(initial_rows.len(), 1);
        assert_eq!(initial_rows[0].id, "build-torid-1");
        assert_eq!(initial_rows[0].account_scope, "acc-a");

        // Scope isolation: acc-b cannot list, overwrite, or delete acc-a's loadout.
        assert!(store.list_loadouts(Some("acc-b"), 20).unwrap().is_empty());
        assert!(store.save_loadout(Some("acc-b"), &input).is_err());
        assert!(!store.delete_loadout(Some("acc-b"), "build-torid-1").unwrap());

        // Update in same scope preserves created_at_ms and updates title.
        store
            .save_loadout(
                Some("acc-a"),
                &SaveLoadoutInput {
                    title: "托里德灵化 腐蚀配卡".into(),
                    updated_at_ms: 1_700_000_005_000,
                    ..input.clone()
                },
            )
            .unwrap();

        let rows = store.list_loadouts(Some("acc-a"), 20).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].title, "托里德灵化 腐蚀配卡");
        assert_eq!(rows[0].created_at_ms, 1_700_000_000_000);
        assert_eq!(rows[0].updated_at_ms, 1_700_000_005_000);

        assert!(store.delete_loadout(Some("acc-a"), "build-torid-1").unwrap());
        assert!(store.list_loadouts(Some("acc-a"), 20).unwrap().is_empty());
    }

    #[test]
    fn full_72_char_account_scope_preserved_and_legacy_64_char_records_migrated() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        let full_scope = format!("acct-v1-{}", "a1b2c3d4".repeat(8));
        assert_eq!(full_scope.len(), 72);
        assert!(crate::account_scope::valid(&full_scope));
        let legacy_scope = &full_scope[..64];

        // Pre-seed legacy 64-char truncated session & loadout rows (as written by older builds).
        {
            let conn = store.db.lock().unwrap();
            conn.execute(
                "INSERT INTO assistant_sessions (id, account_scope, title, pinned, rolling_summary, summary_upto_seq, created_at_ms, updated_at_ms)
                 VALUES (?1, ?2, '旧版会话', 0, NULL, 0, 1000, 1000)",
                params!["sess-legacy", legacy_scope],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO assistant_messages (id, session_id, seq, role, content, created_at_ms)
                 VALUES ('msg-legacy-1', 'sess-legacy', 1, 'user', '历史提问', 1001)",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO assistant_loadouts (id, account_scope, equipment_id, title, loadout_json, created_at_ms, updated_at_ms)
                 VALUES ('loadout-legacy', ?1, '/Lotus/Weapons/Torid', '旧版配卡', '{}', 1000, 1000)",
                params![legacy_scope],
            )
            .unwrap();
        }

        // Reading via the full 72-char scope seamlessly migrates both sessions and loadouts.
        let sessions = store.list(Some(&full_scope), 20, None).unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].id, "sess-legacy");
        assert_eq!(sessions[0].account_scope, full_scope);

        let detail = store.load(Some(&full_scope), "sess-legacy").unwrap().unwrap();
        assert_eq!(detail.account_scope, full_scope);
        assert_eq!(detail.messages.len(), 1);

        let loadouts = store.list_loadouts(Some(&full_scope), 20).unwrap();
        assert_eq!(loadouts.len(), 1);
        assert_eq!(loadouts[0].id, "loadout-legacy");
        assert_eq!(loadouts[0].account_scope, full_scope);

        // Saving a brand-new turn under the 72-char scope preserves all 72 chars.
        let new_sess = SessionUpsertInput {
            id: "sess-new-72".into(),
            title: "新版 72 字符作用域".into(),
            pinned: Some(false),
            rolling_summary: None,
            summary_upto_seq: Some(0),
            created_at_ms: 2000,
            updated_at_ms: 2000,
        };
        store
            .upsert_turn(Some(&full_scope), &new_sess, &[make_msg("m72", 1, "user", "hi")])
            .unwrap();
        let reloaded = store.load(Some(&full_scope), "sess-new-72").unwrap().unwrap();
        assert_eq!(reloaded.account_scope, full_scope);
        assert_eq!(reloaded.account_scope.len(), 72);
    }

    #[test]
    fn pruning_preserves_pinned_and_rejects_cross_session_hijack_and_resets_summary_on_truncate() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();

        // 1. Insert 2 pinned oldest sessions + 65 unpinned sessions -> pinned preserved, unpinned pruned to 60.
        for idx in 0..2 {
            let sess = SessionUpsertInput {
                id: format!("pinned-{idx}"),
                title: format!("置顶 {idx}"),
                pinned: Some(true),
                rolling_summary: None,
                summary_upto_seq: Some(0),
                created_at_ms: 100 + idx,
                updated_at_ms: 100 + idx,
            };
            store.upsert_turn(Some("acc-prune"), &sess, &[]).unwrap();
        }
        for idx in 0..65 {
            let sess = SessionUpsertInput {
                id: format!("unpinned-{idx:02}"),
                title: format!("普通 {idx}"),
                pinned: Some(false),
                rolling_summary: None,
                summary_upto_seq: Some(0),
                created_at_ms: 1_000 + idx,
                updated_at_ms: 1_000 + idx,
            };
            store.upsert_turn(Some("acc-prune"), &sess, &[]).unwrap();
        }
        let listed = store.list(Some("acc-prune"), 200, None).unwrap();
        assert_eq!(listed.len(), DEFAULT_PRUNE_KEEP + 2);
        assert!(listed.iter().any(|s| s.id == "pinned-0"));
        assert!(listed.iter().any(|s| s.id == "pinned-1"));
        assert!(!listed.iter().any(|s| s.id == "unpinned-00"));
        assert!(listed.iter().any(|s| s.id == "unpinned-64"));

        // 2. Cross-session message ID overwrite is rejected without mutating original session.
        let s1 = SessionUpsertInput {
            id: "sess-one".into(),
            title: "会话一".into(),
            pinned: Some(false),
            rolling_summary: Some("摘要内容".into()),
            summary_upto_seq: Some(2),
            created_at_ms: 10_000,
            updated_at_ms: 10_000,
        };
        let s2 = SessionUpsertInput {
            id: "sess-two".into(),
            title: "会话二".into(),
            pinned: Some(false),
            rolling_summary: None,
            summary_upto_seq: Some(0),
            created_at_ms: 11_000,
            updated_at_ms: 11_000,
        };
        store
            .upsert_turn(
                Some("acc-x"),
                &s1,
                &[
                    make_msg("shared-msg-id", 1, "user", "原始消息"),
                    make_msg("msg-2", 2, "assistant", "原始回复"),
                    make_msg("msg-3", 3, "user", "后续追问"),
                ],
            )
            .unwrap();
        let hijack_err = store
            .upsert_turn(
                Some("acc-x"),
                &s2,
                &[make_msg("shared-msg-id", 1, "user", "篡改内容")],
            )
            .unwrap_err();
        assert!(hijack_err.contains("拒绝跨会话"));
        let s1_loaded = store.load(Some("acc-x"), "sess-one").unwrap().unwrap();
        assert_eq!(s1_loaded.messages[0].content, "原始消息");

        // 3. truncate_from preserves summary when from_seq > summary_upto_seq, and resets it when from_seq <= summary_upto_seq.
        assert_eq!(store.truncate_from(Some("acc-x"), "sess-one", 3).unwrap(), 1);
        let after_tail_truncate = store.load(Some("acc-x"), "sess-one").unwrap().unwrap();
        assert_eq!(after_tail_truncate.rolling_summary.as_deref(), Some("摘要内容"));
        assert_eq!(after_tail_truncate.summary_upto_seq, 2);

        assert_eq!(store.truncate_from(Some("acc-x"), "sess-one", 2).unwrap(), 1);
        let after_summary_truncate = store.load(Some("acc-x"), "sess-one").unwrap().unwrap();
        assert!(after_summary_truncate.rolling_summary.is_none());
        assert_eq!(after_summary_truncate.summary_upto_seq, 0);
        assert_eq!(after_summary_truncate.messages.len(), 1);
    }
}
