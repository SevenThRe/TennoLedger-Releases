//! Account-scoped persistent AI conversation store backed by an isolated SQLite WAL database
//! (`assistant-sessions.sqlite3`) so chat writes never contend with the main ledger/collector lock.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;

const DB_FILE_NAME: &str = "assistant-sessions.sqlite3";
const MAX_SCOPE_LEN: usize = 64;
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

    pub fn list(&self, scope: Option<&str>, limit: u32) -> Result<Vec<SessionSummary>, String> {
        let safe_scope = sanitize_scope(scope);
        let safe_limit = limit.clamp(1, 200) as i64;
        let conn = self.db.lock().map_err(|_| "AI 会话数据库锁错误".to_string())?;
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
            .query_map(params![safe_scope, safe_limit], |row| {
                Ok(SessionSummary {
                    id: row.get(0)?,
                    account_scope: row.get(1)?,
                    title: row.get(2)?,
                    pinned: row.get::<_, i64>(3)? != 0,
                    message_count: row.get(4)?,
                    created_at_ms: row.get(5)?,
                    updated_at_ms: row.get(6)?,
                })
            })
            .map_err(|e| format!("读取会话列表失败：{e}"))?;

        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| format!("解析会话记录失败：{e}"))?);
        }
        Ok(out)
    }

    pub fn load(&self, scope: Option<&str>, session_id: &str) -> Result<Option<SessionDetail>, String> {
        if !valid_id(session_id) {
            return Err("无效的会话 ID".into());
        }
        let safe_scope = sanitize_scope(scope);
        let conn = self.db.lock().map_err(|_| "AI 会话数据库锁错误".to_string())?;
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
pub fn assistant_loadout_list(
    scope: Option<String>,
    limit: Option<u32>,
    state: tauri::State<'_, AssistantSessionStore>,
) -> Result<Vec<SavedLoadoutRecord>, String> {
    state.list_loadouts(scope.as_deref(), limit.unwrap_or(100))
}

#[tauri::command]
pub fn assistant_loadout_save(
    scope: Option<String>,
    loadout: SaveLoadoutInput,
    state: tauri::State<'_, AssistantSessionStore>,
) -> Result<(), String> {
    state.save_loadout(scope.as_deref(), &loadout)
}

#[tauri::command]
pub fn assistant_loadout_delete(
    scope: Option<String>,
    id: String,
    state: tauri::State<'_, AssistantSessionStore>,
) -> Result<bool, String> {
    state.delete_loadout(scope.as_deref(), &id)
}

#[tauri::command]
pub fn assistant_session_list(
    scope: Option<String>,
    limit: Option<u32>,
    state: tauri::State<'_, AssistantSessionStore>,
) -> Result<Vec<SessionSummary>, String> {
    state.list(scope.as_deref(), limit.unwrap_or(50))
}

#[tauri::command]
pub fn assistant_session_load(
    scope: Option<String>,
    session_id: String,
    state: tauri::State<'_, AssistantSessionStore>,
) -> Result<Option<SessionDetail>, String> {
    state.load(scope.as_deref(), &session_id)
}

#[tauri::command]
pub fn assistant_session_upsert_turn(
    scope: Option<String>,
    session: SessionUpsertInput,
    messages: Vec<PersistedMessage>,
    state: tauri::State<'_, AssistantSessionStore>,
) -> Result<(), String> {
    state.upsert_turn(scope.as_deref(), &session, &messages)
}

#[tauri::command]
pub fn assistant_session_update_cards(
    scope: Option<String>,
    session_id: String,
    message_id: String,
    cards_json: String,
    state: tauri::State<'_, AssistantSessionStore>,
) -> Result<bool, String> {
    state.update_cards(scope.as_deref(), &session_id, &message_id, &cards_json)
}

#[tauri::command]
pub fn assistant_session_rename(
    scope: Option<String>,
    session_id: String,
    title: String,
    state: tauri::State<'_, AssistantSessionStore>,
) -> Result<bool, String> {
    state.rename(scope.as_deref(), &session_id, &title)
}

#[tauri::command]
pub fn assistant_session_pin(
    scope: Option<String>,
    session_id: String,
    pinned: bool,
    state: tauri::State<'_, AssistantSessionStore>,
) -> Result<bool, String> {
    state.set_pinned(scope.as_deref(), &session_id, pinned)
}

#[tauri::command]
pub fn assistant_session_delete(
    scope: Option<String>,
    session_id: String,
    state: tauri::State<'_, AssistantSessionStore>,
) -> Result<bool, String> {
    state.delete(scope.as_deref(), &session_id)
}

#[tauri::command]
pub fn assistant_session_truncate_from(
    scope: Option<String>,
    session_id: String,
    from_seq: i64,
    state: tauri::State<'_, AssistantSessionStore>,
) -> Result<usize, String> {
    state.truncate_from(scope.as_deref(), &session_id, from_seq)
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
        assert!(store.list(Some("acc-b"), 20).unwrap().is_empty());
        assert!(store.load(Some("acc-b"), "sess-1").unwrap().is_none());
        assert!(store.upsert_turn(Some("acc-b"), &sess, &[]).is_err());
        assert!(!store.delete(Some("acc-b"), "sess-1").unwrap());

        // acc-a loads full history cleanly.
        let list = store.list(Some("acc-a"), 20).unwrap();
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
        assert_eq!(store.list(Some("acc-a"), 20).unwrap()[0].title, "重生核桃笔记");
        assert!(store.list(Some("acc-a"), 20).unwrap()[0].pinned);

        // Truncate from seq 2 (for regenerate).
        assert_eq!(store.truncate_from(Some("acc-a"), "sess-1", 2).unwrap(), 1);
        assert_eq!(store.load(Some("acc-a"), "sess-1").unwrap().unwrap().messages.len(), 1);

        // Delete cascades cleanly.
        assert!(store.delete(Some("acc-a"), "sess-1").unwrap());
        assert!(store.list(Some("acc-a"), 20).unwrap().is_empty());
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
}
