//! Account-scoped persistent AI conversation store backed by an isolated SQLite WAL database
//! (`assistant-sessions.sqlite3`) so chat writes never contend with the main ledger/collector lock.

use crate::semantic_embed::{
    active_embed_model_id, cosine_similarity, decode_f32_le, embed_local_text_with_model,
    encode_f32_le, l2_norm, rrf_fuse, LEGACY_LOCAL_EMBED_MODEL_ID, LOCAL_EMBED_DIM,
    LOCAL_EMBED_MODEL_ID, MAX_VECTOR_DIM, MULTILINGUAL_MODEL_ID,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::ops::{Deref, DerefMut};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager};

#[path = "ordis_style_store.rs"]
pub mod style_store;

pub const ASSISTANT_SESSIONS_UPDATED_EVENT: &str = "assistant-sessions-updated";
pub const ORDIS_MEMORIES_UPDATED_EVENT: &str = "ordis-memory-updated";
pub const ORDIS_EMOTION_UPDATED_EVENT: &str = "ordis-emotion-updated";
pub const ORDIS_GOALS_UPDATED_EVENT: &str = "ordis-goals-updated";

const DB_FILE_NAME: &str = "assistant-sessions.sqlite3";
const LEGACY_MAX_SCOPE_LEN: usize = 64;
const MAX_SCOPE_LEN: usize = 96;
const MAX_ID_LEN: usize = 128;
const MAX_TITLE_CHARS: usize = 160;
const MAX_MEMORY_CHARS: usize = 400;
const MAX_MEMORIES_PER_SCOPE: i64 = 200;
const MAX_EPISODES_PER_SCOPE: i64 = 500;
const MAX_GOALS_PER_SCOPE: i64 = 60;
const MAX_GOAL_PROGRESS_CHARS: usize = 400;
const MAX_GOAL_TARGET_JSON_BYTES: usize = 16 * 1024;
const MAX_EPISODE_SUMMARY_CHARS: usize = 1000;
const MAX_EPISODE_ENTITIES: usize = 32;
const MAX_MODEL_ID_LEN: usize = 96;
const MAX_SESSION_EMBED_CHARS: usize = 12_000;
const SESSION_SNIPPET_CHARS: usize = 240;
const VECTOR_MATCH_THRESHOLD: f64 = 0.15;
const RRF_K: f32 = 60.0;
const MAX_TEXT_BYTES: usize = 256 * 1024;
const MAX_JSON_BYTES: usize = 512 * 1024;
const DEFAULT_PRUNE_KEEP: usize = 60;

const MAX_RECALL_COUNT: i64 = 1_000_000_000;

struct ManagedConnection {
    slot: Mutex<Option<Connection>>,
    db_path: PathBuf,
    migrated_scopes: Arc<Mutex<HashSet<String>>>,
}

struct ManagedConnectionGuard<'a>(MutexGuard<'a, Option<Connection>>);

impl Deref for ManagedConnectionGuard<'_> {
    type Target = Connection;

    fn deref(&self) -> &Self::Target {
        self.0.as_ref().expect("assistant session connection missing")
    }
}

impl DerefMut for ManagedConnectionGuard<'_> {
    fn deref_mut(&mut self) -> &mut Self::Target {
        self.0.as_mut().expect("assistant session connection missing")
    }
}

impl ManagedConnection {
    fn new(
        conn: Connection,
        db_path: PathBuf,
        migrated_scopes: Arc<Mutex<HashSet<String>>>,
    ) -> Self {
        Self {
            slot: Mutex::new(Some(conn)),
            db_path,
            migrated_scopes,
        }
    }

    fn lock(&self) -> Result<ManagedConnectionGuard<'_>, ()> {
        let mut guard = self.slot.lock().map_err(|_| ())?;
        if guard.is_none() {
            if self.db_path == Path::new(":memory:") {
                return Err(());
            }
            let reopened = AssistantSessionStore::open_initialized_connection(&self.db_path)
                .map_err(|_| ())?;
            *guard = Some(reopened);
            if let Ok(mut scopes) = self.migrated_scopes.lock() {
                scopes.clear();
            }
        }
        Ok(ManagedConnectionGuard(guard))
    }
}

pub struct AssistantSessionStore {
    db_path: PathBuf,
    db: ManagedConnection,
    migrated_scopes: Arc<Mutex<HashSet<String>>>,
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

fn default_memory_type() -> String {
    "semantic".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryRelationEdge {
    pub source: String,
    pub relation: String,
    pub target: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrdisMemoryRecord {
    pub id: String,
    pub account_scope: String,
    pub category: String,
    pub content: String,
    pub importance: i64,
    pub pinned: bool,
    pub source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub topic_key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub confidence: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub seen_count: Option<i64>,
    #[serde(default = "default_memory_type")]
    pub memory_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub valid_until_ms: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub superseded_by: Option<String>,
    #[serde(default)]
    pub recall_count: i64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub entities: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub relations: Vec<MemoryRelationEdge>,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
    pub last_used_at_ms: i64,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct OrdisMemoryUpsertInput {
    pub id: String,
    pub category: String,
    pub content: String,
    pub importance: Option<i64>,
    pub pinned: Option<bool>,
    pub source: Option<String>,
    pub topic_key: Option<String>,
    pub confidence: Option<f64>,
    pub seen_count: Option<i64>,
    pub memory_type: Option<String>,
    pub valid_until_ms: Option<i64>,
    pub superseded_by: Option<String>,
    pub recall_count: Option<i64>,
    pub entities: Option<Vec<String>>,
    pub entities_json: Option<String>,
    pub relations: Option<Vec<MemoryRelationEdge>>,
    pub relations_json: Option<String>,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
    pub last_used_at_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrdisMemorySearchHit {
    pub record: OrdisMemoryRecord,
    pub hybrid_score: f64,
    pub lexical_rank: Option<u32>,
    pub vector_score: f64,
    pub match_source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrdisSessionSearchHit {
    pub session_id: String,
    pub title: String,
    pub updated_at_ms: i64,
    pub message_count: usize,
    pub snippet: String,
    pub hybrid_score: f64,
    pub vector_score: f64,
    pub match_source: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrdisEpisodeInput {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub summary: String,
    #[serde(default)]
    pub entities: Vec<String>,
    #[serde(default)]
    pub importance: Option<i64>,
    pub occurred_at_ms: i64,
    #[serde(default)]
    pub created_at_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrdisEpisodeRecord {
    pub id: String,
    pub account_scope: String,
    pub kind: String,
    pub title: String,
    pub summary: String,
    pub entities: Vec<String>,
    pub importance: i64,
    pub occurred_at_ms: i64,
    pub created_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrdisEpisodeSearchHit {
    pub episode: OrdisEpisodeRecord,
    pub hybrid_score: f64,
    pub vector_score: f64,
    pub match_source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrdisEmotionRecord {
    pub account_scope: String,
    pub mood: String,
    pub valence: f64,
    pub energy: f64,
    pub affinity: i64,
    pub total_turns: i64,
    pub streak_days: i64,
    pub last_interaction_day: Option<String>,
    pub last_interaction_ms: i64,
    pub glitch_intensity: String,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrdisEmotionSaveInput {
    pub mood: String,
    pub valence: f64,
    pub energy: f64,
    pub affinity: i64,
    pub total_turns: i64,
    pub streak_days: i64,
    #[serde(default)]
    pub last_interaction_day: Option<String>,
    pub last_interaction_ms: i64,
    #[serde(default)]
    pub glitch_intensity: Option<String>,
    pub updated_at_ms: i64,
}

fn de_string_or_default<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(Option::<String>::deserialize(deserializer)?.unwrap_or_default())
}

fn de_i64_or_default<'de, D>(deserializer: D) -> Result<i64, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(Option::<i64>::deserialize(deserializer)?.unwrap_or(0))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrdisGoalRecord {
    pub id: String,
    pub account_scope: String,
    pub title: String,
    pub goal_type: String,
    pub target_json: String,
    pub status: String,
    pub progress_summary: String,
    pub last_checked_ms: i64,
    pub last_notified_ms: i64,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct OrdisGoalUpsertInput {
    #[serde(deserialize_with = "de_string_or_default")]
    pub id: String,
    #[serde(deserialize_with = "de_string_or_default")]
    pub title: String,
    #[serde(deserialize_with = "de_string_or_default")]
    pub goal_type: String,
    #[serde(deserialize_with = "de_string_or_default")]
    pub target_json: String,
    #[serde(deserialize_with = "de_string_or_default")]
    pub status: String,
    #[serde(deserialize_with = "de_string_or_default")]
    pub progress_summary: String,
    #[serde(deserialize_with = "de_i64_or_default")]
    pub last_checked_ms: i64,
    #[serde(deserialize_with = "de_i64_or_default")]
    pub last_notified_ms: i64,
    #[serde(deserialize_with = "de_i64_or_default")]
    pub created_at_ms: i64,
    #[serde(deserialize_with = "de_i64_or_default")]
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
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
    tx.execute(
        "UPDATE assistant_sessions SET account_scope = ?1 WHERE account_scope = ?2",
        params![safe_scope, legacy_scope],
    )
    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_MIGRATION_FAILED", e))?;
    tx.execute(
        "UPDATE ordis_sessions_fts SET account_scope = ?1 WHERE account_scope = ?2",
        params![safe_scope, legacy_scope],
    )
    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_MIGRATION_FAILED", e))?;
    tx.execute(
        "UPDATE assistant_loadouts SET account_scope = ?1 WHERE account_scope = ?2",
        params![safe_scope, legacy_scope],
    )
    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_MIGRATION_FAILED", e))?;
    tx.execute(
        "UPDATE ordis_session_vectors SET account_scope = ?1 WHERE account_scope = ?2",
        params![safe_scope, legacy_scope],
    )
    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_MIGRATION_FAILED", e))?;
    tx.commit()
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
    Ok(())
}

fn current_unix_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn valid_model_id(model_id: &str) -> bool {
    let trimmed = model_id.trim();
    !trimmed.is_empty()
        && trimmed.len() <= MAX_MODEL_ID_LEN
        && trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'/' | b'-'))
}

fn validate_embedding_vector(vector: &[f32]) -> Result<f32, String> {
    if vector.is_empty() || vector.len() > MAX_VECTOR_DIM {
        return Err(crate::i18n_error::code("ASSISTANT_MEMORY_VECTOR_INVALID"));
    }
    if vector.iter().any(|v| !v.is_finite()) {
        return Err(crate::i18n_error::code("ASSISTANT_MEMORY_VECTOR_INVALID"));
    }
    let norm = l2_norm(vector);
    if !norm.is_finite() || norm <= 1e-12 {
        return Err(crate::i18n_error::code("ASSISTANT_MEMORY_VECTOR_INVALID"));
    }
    Ok(norm)
}

fn sanitize_fts_input(raw: &str) -> String {
    raw.chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect::<String>()
}

fn build_fts5_or_query(raw: &str) -> Option<String> {
    let cleaned = sanitize_fts_input(raw);
    let trimmed = cleaned.trim();
    if trimmed.chars().count() < 3 {
        return None;
    }
    let mut parts = Vec::new();
    let mut seen = HashSet::new();
    for tok in trimmed.split_whitespace() {
        let t = tok.trim();
        if t.chars().count() >= 3 && seen.insert(t) {
            let escaped = t.replace('"', "\"\"");
            parts.push(format!("\"{escaped}\""));
        }
    }
    if parts.is_empty() {
        build_fts5_trigram_query(trimmed)
    } else {
        Some(parts.join(" OR "))
    }
}

fn query_tokens_lower(raw: &str) -> Vec<String> {
    let lower = raw.trim().to_lowercase();
    if lower.is_empty() {
        return Vec::new();
    }
    let mut out: Vec<String> = lower
        .split(|c: char| c.is_whitespace() || matches!(c, ',' | ';' | '，' | '。' | '、' | '?' | '？' | '!' | '！'))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect();
    if out.is_empty() {
        out.push(lower);
    }
    out
}

fn lexical_token_overlap_score(haystack_lower: &str, full_query_lower: &str, tokens: &[String]) -> f64 {
    if full_query_lower.is_empty() {
        return 0.0;
    }
    let mut score = 0.0;
    if haystack_lower.contains(full_query_lower) {
        score += 3.0;
    }
    for tok in tokens {
        if haystack_lower.contains(tok.as_str()) {
            score += 1.0 + (tok.chars().count().min(8) as f64) * 0.1;
        }
    }
    score
}

fn recency_boost(ts_ms: i64, now_ms: i64, max_boost: f64) -> f64 {
    if ts_ms <= 0 || now_ms <= 0 {
        return 0.0;
    }
    let age_days = ((now_ms - ts_ms).max(0) as f64) / 86_400_000.0;
    max_boost / (1.0 + age_days / 30.0)
}

fn memory_embedding_text(
    category: &str,
    content: &str,
    topic_key: Option<&str>,
    entities: &[String],
) -> String {
    let mut text = String::with_capacity(category.len() + content.len() + 64);
    text.push_str(category);
    if let Some(tk) = topic_key.map(str::trim).filter(|s| !s.is_empty()) {
        text.push(' ');
        text.push_str(&tk.replace(['_', ':'], " "));
    }
    text.push(' ');
    text.push_str(content);
    for ent in entities {
        if !ent.trim().is_empty() {
            text.push(' ');
            text.push_str(ent.trim());
        }
    }
    text
}

fn sanitize_memory_entities_and_relations(
    input: &OrdisMemoryUpsertInput,
) -> (Option<String>, Option<String>) {
    let parsed_entities: Option<Vec<String>> = input.entities.clone().or_else(|| {
        input
            .entities_json
            .as_deref()
            .and_then(|s| serde_json::from_str::<Vec<String>>(s).ok())
    });
    let clean_entities_json = parsed_entities.map(|list| {
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        for item in list {
            let clean: String = item.trim().chars().take(64).collect();
            if !clean.is_empty() && seen.insert(clean.to_lowercase()) {
                out.push(clean);
                if out.len() >= 24 {
                    break;
                }
            }
        }
        serde_json::to_string(&out).unwrap_or_else(|_| "[]".to_string())
    });

    let parsed_relations: Option<Vec<MemoryRelationEdge>> = input.relations.clone().or_else(|| {
        input
            .relations_json
            .as_deref()
            .and_then(|s| serde_json::from_str::<Vec<MemoryRelationEdge>>(s).ok())
    });
    let clean_relations_json = parsed_relations.map(|list| {
        let mut out = Vec::new();
        for edge in list {
            let src: String = edge.source.trim().chars().take(64).collect();
            let rel: String = edge.relation.trim().chars().take(48).collect();
            let dst: String = edge.target.trim().chars().take(64).collect();
            if !src.is_empty() && !rel.is_empty() && !dst.is_empty() {
                out.push(MemoryRelationEdge {
                    source: src,
                    relation: rel,
                    target: dst,
                });
                if out.len() >= 24 {
                    break;
                }
            }
        }
        serde_json::to_string(&out).unwrap_or_else(|_| "[]".to_string())
    });

    (clean_entities_json, clean_relations_json)
}

fn episode_embedding_text(kind: &str, title: &str, summary: &str, entities: &[String]) -> String {
    let mut text = String::with_capacity(kind.len() + title.len() + summary.len() + 64);
    text.push_str(kind);
    text.push(' ');
    text.push_str(title);
    text.push(' ');
    text.push_str(summary);
    for ent in entities {
        text.push(' ');
        text.push_str(ent);
    }
    text
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    let mut out = String::new();
    let mut count = 0usize;
    for ch in text.chars() {
        if count >= max_chars {
            out.push_str("...");
            break;
        }
        out.push(ch);
        count += 1;
    }
    out
}

fn extract_snippet_window(content: &str, query_lower: &str, tokens: &[String], max_chars: usize) -> String {
    let collapsed = content.trim().replace(['\r', '\n'], " ");
    let chars: Vec<char> = collapsed.chars().collect();
    if chars.len() <= max_chars {
        return collapsed;
    }
    let lower_chars: Vec<char> = collapsed.to_lowercase().chars().collect();
    let mut match_char_idx: Option<usize> = None;

    let find_subslice = |needle: &str| -> Option<usize> {
        let n_chars: Vec<char> = needle.chars().collect();
        if n_chars.is_empty() || n_chars.len() > lower_chars.len() {
            return None;
        }
        lower_chars.windows(n_chars.len()).position(|w| w == n_chars.as_slice())
    };

    if !query_lower.is_empty() {
        match_char_idx = find_subslice(query_lower);
    }
    if match_char_idx.is_none() {
        for tok in tokens {
            if let Some(pos) = find_subslice(tok) {
                match_char_idx = Some(pos);
                break;
            }
        }
    }

    let center = match_char_idx.unwrap_or(0);
    let half = max_chars / 2;
    let start = if center > half {
        (center - half).min(chars.len().saturating_sub(max_chars))
    } else {
        0
    };
    let end = (start + max_chars).min(chars.len());
    let mut snippet = String::new();
    if start > 0 {
        snippet.push_str("...");
    }
    for &ch in &chars[start..end] {
        snippet.push(ch);
    }
    if end < chars.len() {
        snippet.push_str("...");
    }
    snippet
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

fn build_fts5_trigram_query(raw: &str) -> Option<String> {
    let cleaned = sanitize_fts_input(raw);
    let trimmed = cleaned.trim();
    if trimmed.chars().count() < 3 {
        return None;
    }
    let escaped = trimmed.replace('"', "\"\"");
    Some(format!("\"{escaped}\""))
}

fn sanitize_topic_key(raw: Option<&str>) -> Option<String> {
    let s = raw?.trim();
    if s.is_empty() {
        return None;
    }
    let cleaned: String = s
        .to_ascii_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '_' | ':' | '-') {
                c
            } else {
                '_'
            }
        })
        .take(64)
        .collect();
    let trimmed = cleaned.trim_matches('_').to_string();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    }
}

fn is_core_slot_topic_key(topic_key: Option<&str>) -> bool {
    topic_key
        .and_then(|s| s.strip_prefix("core:"))
        .is_some_and(|slot| !slot.is_empty())
}

fn infer_core_slot_from_content(content: &str) -> Option<String> {
    let trimmed = content.trim_start();
    let rest = trimmed.strip_prefix('[')?;
    let end = rest.find(']')?;
    let marker = rest[..end].trim();
    if marker.len() <= 5 || !marker.get(..5).is_some_and(|p| p.eq_ignore_ascii_case("core:")) {
        return None;
    }
    sanitize_topic_key(Some(marker)).filter(|tk| is_core_slot_topic_key(Some(tk.as_str())))
}

fn ensure_memory_metadata_columns(conn: &Connection) -> Result<(), String> {
    let mut stmt = conn
        .prepare("PRAGMA table_info(ordis_memories)")
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
    let existing_cols: Vec<String> = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?
        .filter_map(Result::ok)
        .collect();
    if !existing_cols.iter().any(|c| c == "topic_key") {
        conn.execute("ALTER TABLE ordis_memories ADD COLUMN topic_key TEXT", [])
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_MIGRATION_FAILED", e))?;
    }
    if !existing_cols.iter().any(|c| c == "confidence") {
        conn.execute("ALTER TABLE ordis_memories ADD COLUMN confidence REAL", [])
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_MIGRATION_FAILED", e))?;
    }
    if !existing_cols.iter().any(|c| c == "seen_count") {
        conn.execute("ALTER TABLE ordis_memories ADD COLUMN seen_count INTEGER", [])
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_MIGRATION_FAILED", e))?;
    }
    if !existing_cols.iter().any(|c| c == "memory_type") {
        conn.execute(
            "ALTER TABLE ordis_memories ADD COLUMN memory_type TEXT NOT NULL DEFAULT 'semantic'",
            [],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_MIGRATION_FAILED", e))?;
    }
    if !existing_cols.iter().any(|c| c == "valid_until_ms") {
        conn.execute("ALTER TABLE ordis_memories ADD COLUMN valid_until_ms INTEGER", [])
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_MIGRATION_FAILED", e))?;
    }
    if !existing_cols.iter().any(|c| c == "superseded_by") {
        conn.execute("ALTER TABLE ordis_memories ADD COLUMN superseded_by TEXT", [])
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_MIGRATION_FAILED", e))?;
    }
    if !existing_cols.iter().any(|c| c == "recall_count") {
        conn.execute(
            "ALTER TABLE ordis_memories ADD COLUMN recall_count INTEGER NOT NULL DEFAULT 0",
            [],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_MIGRATION_FAILED", e))?;
    }
    if !existing_cols.iter().any(|c| c == "entities_json") {
        conn.execute(
            "ALTER TABLE ordis_memories ADD COLUMN entities_json TEXT NOT NULL DEFAULT '[]'",
            [],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_MIGRATION_FAILED", e))?;
    }
    if !existing_cols.iter().any(|c| c == "relations_json") {
        conn.execute(
            "ALTER TABLE ordis_memories ADD COLUMN relations_json TEXT NOT NULL DEFAULT '[]'",
            [],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_MIGRATION_FAILED", e))?;
    }
    Ok(())
}

fn ensure_episode_metadata_columns(conn: &Connection) -> Result<(), String> {
    let mut stmt = conn
        .prepare("PRAGMA table_info(ordis_episodes)")
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
    let existing_cols: Vec<String> = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?
        .filter_map(Result::ok)
        .collect();
    if !existing_cols.iter().any(|c| c == "vector_model") {
        conn.execute("ALTER TABLE ordis_episodes ADD COLUMN vector_model TEXT", [])
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_MIGRATION_FAILED", e))?;
    }
    Ok(())
}

fn sync_memory_local_vector(conn: &Connection, memory_id: &str) -> Result<(), String> {
    let row: Option<(String, String, String, Option<String>, String, i64)> = conn
        .query_row(
            "SELECT account_scope, category, content, topic_key, COALESCE(entities_json, '[]'), updated_at_ms
             FROM ordis_memories
             WHERE id = ?1",
            params![memory_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                ))
            },
        )
        .optional()
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
    let Some((account_scope, category, content, topic_key, entities_json, updated_at_ms)) = row
    else {
        conn.execute(
            "DELETE FROM ordis_memory_vectors WHERE memory_id = ?1",
            params![memory_id],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        return Ok(());
    };
    let entities: Vec<String> = serde_json::from_str(&entities_json).unwrap_or_default();
    let text = memory_embedding_text(&category, &content, topic_key.as_deref(), &entities);
    let (active_model, vec) = embed_local_text_with_model(&text);
    conn.execute(
        "DELETE FROM ordis_memory_vectors
         WHERE memory_id = ?1
           AND model_id IN (?2, ?3, ?4)
           AND model_id != ?5",
        params![
            memory_id,
            LEGACY_LOCAL_EMBED_MODEL_ID,
            LOCAL_EMBED_MODEL_ID,
            MULTILINGUAL_MODEL_ID,
            active_model,
        ],
    )
    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
    let norm = l2_norm(&vec) as f64;
    let blob = encode_f32_le(&vec);
    conn.execute(
        "INSERT INTO ordis_memory_vectors (
             memory_id, account_scope, model_id, dim, vector_blob, norm, updated_at_ms
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(memory_id, model_id) DO UPDATE SET
             account_scope = excluded.account_scope,
             dim = excluded.dim,
             vector_blob = excluded.vector_blob,
             norm = excluded.norm,
             updated_at_ms = excluded.updated_at_ms",
        params![
            memory_id,
            account_scope,
            active_model,
            LOCAL_EMBED_DIM as i64,
            blob,
            norm,
            updated_at_ms,
        ],
    )
    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
    Ok(())
}

fn sync_session_local_vector(conn: &Connection, session_id: &str) -> Result<(), String> {
    let row: Option<(String, String, Option<String>, String, i64)> = conn
        .query_row(
            "SELECT s.account_scope, s.title, s.rolling_summary,
                    COALESCE((SELECT GROUP_CONCAT(m.content, ' ') FROM assistant_messages m WHERE m.session_id = s.id), ''),
                    s.updated_at_ms
             FROM assistant_sessions s
             WHERE s.id = ?1",
            params![session_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
    let Some((account_scope, title, summary, content, updated_at_ms)) = row else {
        conn.execute(
            "DELETE FROM ordis_session_vectors WHERE session_id = ?1",
            params![session_id],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        return Ok(());
    };
    let mut combined = String::with_capacity(title.len() + 256);
    combined.push_str(&title);
    if let Some(ref s) = summary {
        if !s.trim().is_empty() {
            combined.push(' ');
            combined.push_str(s.trim());
        }
    }
    if !content.trim().is_empty() {
        combined.push(' ');
        for ch in content.chars().take(MAX_SESSION_EMBED_CHARS) {
            combined.push(ch);
        }
    }
    let (active_model, vec) = embed_local_text_with_model(&combined);
    conn.execute(
        "DELETE FROM ordis_session_vectors
         WHERE session_id = ?1
           AND model_id IN (?2, ?3, ?4)
           AND model_id != ?5",
        params![
            session_id,
            LEGACY_LOCAL_EMBED_MODEL_ID,
            LOCAL_EMBED_MODEL_ID,
            MULTILINGUAL_MODEL_ID,
            active_model,
        ],
    )
    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
    let norm = l2_norm(&vec) as f64;
    let blob = encode_f32_le(&vec);
    conn.execute(
        "INSERT INTO ordis_session_vectors (
             session_id, account_scope, model_id, dim, vector_blob, norm, updated_at_ms
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(session_id, model_id) DO UPDATE SET
             account_scope = excluded.account_scope,
             dim = excluded.dim,
             vector_blob = excluded.vector_blob,
             norm = excluded.norm,
             updated_at_ms = excluded.updated_at_ms",
        params![
            session_id,
            account_scope,
            active_model,
            LOCAL_EMBED_DIM as i64,
            blob,
            norm,
            updated_at_ms,
        ],
    )
    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
    Ok(())
}

fn backfill_local_vectors(conn: &Connection) -> Result<(), String> {
    let active_model = active_embed_model_id();
    let missing_memories: Vec<String> = {
        let mut stmt = conn
            .prepare(
                "SELECT m.id FROM ordis_memories m
                 WHERE NOT EXISTS (
                     SELECT 1 FROM ordis_memory_vectors v
                     WHERE v.memory_id = m.id AND v.model_id = ?1
                 )",
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
        let rows = stmt
            .query_map(params![active_model], |r| r.get::<_, String>(0))
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
        let mut ids = Vec::new();
        for r in rows {
            ids.push(r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?);
        }
        ids
    };
    for mem_id in missing_memories {
        sync_memory_local_vector(conn, &mem_id)?;
    }

    let missing_sessions: Vec<String> = {
        let mut stmt = conn
            .prepare(
                "SELECT s.id FROM assistant_sessions s
                 WHERE NOT EXISTS (
                     SELECT 1 FROM ordis_session_vectors v
                     WHERE v.session_id = s.id AND v.model_id = ?1
                 )",
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
        let rows = stmt
            .query_map(params![active_model], |r| r.get::<_, String>(0))
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
        let mut ids = Vec::new();
        for r in rows {
            ids.push(r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?);
        }
        ids
    };
    for sess_id in missing_sessions {
        sync_session_local_vector(conn, &sess_id)?;
    }

    let stale_episodes: Vec<(String, String, String, String, String)> = {
        let mut stmt = conn
            .prepare(
                "SELECT id, kind, title, summary, entities_json
                 FROM ordis_episodes
                 WHERE vector_blob IS NULL OR COALESCE(vector_model, '') != ?1",
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
        let rows = stmt
            .query_map(params![active_model], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
            })
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
        let mut items = Vec::new();
        for r in rows {
            items.push(
                r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?,
            );
        }
        items
    };
    for (ep_id, kind, title, summary, entities_json) in stale_episodes {
        let entities: Vec<String> = serde_json::from_str(&entities_json).unwrap_or_default();
        let text = episode_embedding_text(&kind, &title, &summary, &entities);
        let (ep_model, ep_vec) = embed_local_text_with_model(&text);
        let blob = encode_f32_le(&ep_vec);
        conn.execute(
            "UPDATE ordis_episodes SET vector_blob = ?1, vector_model = ?2 WHERE id = ?3",
            params![blob, ep_model, ep_id],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
    }
    Ok(())
}

fn load_session_contents<'a>(
    conn: &Connection,
    session_ids: impl IntoIterator<Item = &'a str>,
) -> Result<HashMap<String, Vec<String>>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT content FROM assistant_messages
             WHERE session_id = ?1
             ORDER BY seq ASC, created_at_ms ASC",
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
    let mut out = HashMap::new();
    for id in session_ids {
        let msgs: Vec<String> = stmt
            .query_map(params![id], |r| r.get::<_, String>(0))
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?
            .filter_map(Result::ok)
            .filter(|c| !c.trim().is_empty())
            .collect();
        out.insert(id.to_string(), msgs);
    }
    Ok(out)
}

fn fts_table_has_column(conn: &Connection, table: &str, col: &str) -> Result<bool, String> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA table_info({table})"))
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(1))
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
    for r in rows {
        if r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))? == col {
            return Ok(true);
        }
    }
    Ok(false)
}

fn sync_session_fts(conn: &Connection, session_id: &str) -> Result<(), String> {
    conn.execute(
        "DELETE FROM ordis_sessions_fts WHERE session_id = ?1",
        params![session_id],
    )
    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
    let row: Option<(String, String, String, String)> = conn
        .query_row(
            "SELECT s.account_scope, s.title, COALESCE(s.rolling_summary, ''),
                    COALESCE((SELECT GROUP_CONCAT(m.content, ' ') FROM assistant_messages m WHERE m.session_id = s.id), '')
             FROM assistant_sessions s
             WHERE s.id = ?1",
            params![session_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
    if let Some((account_scope, title, rolling_summary, content)) = row {
        conn.execute(
            "INSERT INTO ordis_sessions_fts (session_id, account_scope, title, rolling_summary, content)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![session_id, account_scope, title, rolling_summary, content],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
    }
    Ok(())
}

fn sync_memory_fts(conn: &Connection, memory_id: &str) -> Result<(), String> {
    conn.execute(
        "DELETE FROM ordis_memories_fts WHERE memory_id = ?1",
        params![memory_id],
    )
    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
    let row: Option<(String, String, String, String, String)> = conn
        .query_row(
            "SELECT account_scope, category, content, COALESCE(topic_key, ''), COALESCE(entities_json, '[]')
             FROM ordis_memories
             WHERE id = ?1",
            params![memory_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
    if let Some((account_scope, category, content, topic_key, entities_json)) = row {
        conn.execute(
            "INSERT INTO ordis_memories_fts (memory_id, account_scope, category, content, topic_key, entities_json)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                memory_id,
                account_scope,
                category,
                content,
                topic_key,
                entities_json
            ],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
    }
    Ok(())
}

fn init_fts5_tables(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE VIRTUAL TABLE IF NOT EXISTS ordis_sessions_fts USING fts5(
             session_id UNINDEXED,
             account_scope UNINDEXED,
             title,
             rolling_summary,
             content,
             tokenize='trigram'
         );
         CREATE VIRTUAL TABLE IF NOT EXISTS ordis_memories_fts USING fts5(
             memory_id UNINDEXED,
             account_scope UNINDEXED,
             category,
             content,
             topic_key,
             entities_json,
             tokenize='trigram'
         );",
    )
    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;

    if !fts_table_has_column(conn, "ordis_sessions_fts", "rolling_summary")? {
        conn.execute_batch(
            "DROP TABLE IF EXISTS ordis_sessions_fts;
             CREATE VIRTUAL TABLE ordis_sessions_fts USING fts5(
                 session_id UNINDEXED,
                 account_scope UNINDEXED,
                 title,
                 rolling_summary,
                 content,
                 tokenize='trigram'
             );",
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
    }

    if !fts_table_has_column(conn, "ordis_memories_fts", "entities_json")? {
        conn.execute_batch(
            "DROP TABLE IF EXISTS ordis_memories_fts;
             CREATE VIRTUAL TABLE ordis_memories_fts USING fts5(
                 memory_id UNINDEXED,
                 account_scope UNINDEXED,
                 category,
                 content,
                 topic_key,
                 entities_json,
                 tokenize='trigram'
             );",
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
    }

    let sess_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM assistant_sessions", [], |r| r.get(0))
        .unwrap_or(0);
    let sess_fts_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM ordis_sessions_fts", [], |r| r.get(0))
        .unwrap_or(0);
    if sess_count > 0 && sess_fts_count == 0 {
        conn.execute(
            "INSERT INTO ordis_sessions_fts (session_id, account_scope, title, rolling_summary, content)
             SELECT s.id, s.account_scope, s.title, COALESCE(s.rolling_summary, ''),
                    COALESCE((SELECT GROUP_CONCAT(m.content, ' ') FROM assistant_messages m WHERE m.session_id = s.id), '')
             FROM assistant_sessions s",
            [],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
    }

    let mem_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM ordis_memories", [], |r| r.get(0))
        .unwrap_or(0);
    let mem_fts_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM ordis_memories_fts", [], |r| r.get(0))
        .unwrap_or(0);
    if mem_count > 0 && mem_fts_count == 0 {
        conn.execute(
            "INSERT INTO ordis_memories_fts (memory_id, account_scope, category, content, topic_key, entities_json)
             SELECT id, account_scope, category, content, COALESCE(topic_key, ''), COALESCE(entities_json, '[]')
             FROM ordis_memories",
            [],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
    }

    Ok(())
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
            return Err(crate::i18n_error::with_params("ASSISTANT_SESSION_FIELD_TOO_LARGE", serde_json::json!({ "field": label })));
        }
    }
    Ok(())
}

impl AssistantSessionStore {
    pub fn open_in_dir(dir: &Path) -> Result<Self, String> {
        std::fs::create_dir_all(dir).map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_DIR_FAILED", e))?;
        Self::open(&dir.join(DB_FILE_NAME))
    }

    fn open_initialized_connection(path: &Path) -> Result<Connection, String> {
        let conn = Connection::open(path).map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_OPEN_FAILED", e))?;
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
                 ON assistant_loadouts(account_scope, updated_at_ms DESC);

             CREATE TABLE IF NOT EXISTS ordis_memories (
                 id              TEXT PRIMARY KEY,
                 account_scope   TEXT NOT NULL,
                 category        TEXT NOT NULL,
                 content         TEXT NOT NULL,
                 importance      INTEGER NOT NULL DEFAULT 3,
                 pinned          INTEGER NOT NULL DEFAULT 0,
                 source          TEXT NOT NULL DEFAULT 'user',
                 topic_key       TEXT,
                 confidence      REAL,
                 seen_count      INTEGER,
                 memory_type     TEXT NOT NULL DEFAULT 'semantic',
                 valid_until_ms  INTEGER,
                 superseded_by   TEXT,
                 recall_count    INTEGER NOT NULL DEFAULT 0,
                 entities_json   TEXT NOT NULL DEFAULT '[]',
                 relations_json  TEXT NOT NULL DEFAULT '[]',
                 created_at_ms   INTEGER NOT NULL,
                 updated_at_ms   INTEGER NOT NULL,
                 last_used_at_ms INTEGER NOT NULL
             );

             CREATE INDEX IF NOT EXISTS idx_ordis_memories_scope_rank
                 ON ordis_memories(account_scope, pinned DESC, importance DESC, updated_at_ms DESC);

             CREATE TABLE IF NOT EXISTS ordis_memory_vectors (
                 memory_id     TEXT NOT NULL,
                 account_scope TEXT NOT NULL,
                 model_id      TEXT NOT NULL,
                 dim           INTEGER NOT NULL,
                 vector_blob   BLOB NOT NULL,
                 norm          REAL NOT NULL,
                 updated_at_ms INTEGER NOT NULL,
                 PRIMARY KEY (memory_id, model_id)
             );

             CREATE INDEX IF NOT EXISTS idx_ordis_memory_vectors_scope_model
                 ON ordis_memory_vectors(account_scope, model_id);

             CREATE TABLE IF NOT EXISTS ordis_session_vectors (
                 session_id    TEXT NOT NULL,
                 account_scope TEXT NOT NULL,
                 model_id      TEXT NOT NULL,
                 dim           INTEGER NOT NULL,
                 vector_blob   BLOB NOT NULL,
                 norm          REAL NOT NULL,
                 updated_at_ms INTEGER NOT NULL,
                 PRIMARY KEY (session_id, model_id)
             );

             CREATE INDEX IF NOT EXISTS idx_ordis_session_vectors_scope_model
                 ON ordis_session_vectors(account_scope, model_id);

             CREATE TABLE IF NOT EXISTS ordis_episodes (
                 id             TEXT PRIMARY KEY,
                 account_scope  TEXT NOT NULL,
                 kind           TEXT NOT NULL,
                 title          TEXT NOT NULL,
                 summary        TEXT NOT NULL,
                 entities_json  TEXT NOT NULL DEFAULT '[]',
                 importance     INTEGER NOT NULL DEFAULT 3,
                 occurred_at_ms INTEGER NOT NULL,
                 created_at_ms  INTEGER NOT NULL,
                 vector_blob    BLOB,
                 vector_model   TEXT
             );

             CREATE INDEX IF NOT EXISTS idx_ordis_episodes_scope_occurred
                 ON ordis_episodes(account_scope, occurred_at_ms DESC);

             CREATE TABLE IF NOT EXISTS ordis_emotion_state (
                 account_scope        TEXT PRIMARY KEY,
                 mood                 TEXT NOT NULL,
                 valence              REAL NOT NULL,
                 energy               REAL NOT NULL,
                 affinity             INTEGER NOT NULL,
                 total_turns          INTEGER NOT NULL,
                 streak_days          INTEGER NOT NULL,
                 last_interaction_day TEXT,
                 last_interaction_ms  INTEGER NOT NULL,
                 glitch_intensity     TEXT NOT NULL DEFAULT 'classic',
                 updated_at_ms        INTEGER NOT NULL
             );

             CREATE TABLE IF NOT EXISTS ordis_goals (
                 id               TEXT PRIMARY KEY,
                 account_scope    TEXT NOT NULL,
                 title            TEXT NOT NULL,
                 goal_type        TEXT NOT NULL DEFAULT 'custom',
                 target_json      TEXT NOT NULL DEFAULT '{}',
                 status           TEXT NOT NULL DEFAULT 'active',
                 progress_summary TEXT NOT NULL DEFAULT '',
                 last_checked_ms  INTEGER NOT NULL DEFAULT 0,
                 last_notified_ms INTEGER NOT NULL DEFAULT 0,
                 created_at_ms    INTEGER NOT NULL,
                 updated_at_ms    INTEGER NOT NULL
             );

             CREATE INDEX IF NOT EXISTS idx_ordis_goals_scope_status
                 ON ordis_goals(account_scope, status, updated_at_ms DESC);",
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
        ensure_memory_metadata_columns(&conn)?;
        ensure_episode_metadata_columns(&conn)?;
        init_fts5_tables(&conn)?;
        style_store::init_style_tables(&conn)?;
        backfill_local_vectors(&conn)?;
        Ok(conn)
    }

    pub fn open(path: &Path) -> Result<Self, String> {
        let conn = Self::open_initialized_connection(path)?;
        let migrated_scopes = Arc::new(Mutex::new(HashSet::new()));
        Ok(Self {
            db_path: path.to_path_buf(),
            db: ManagedConnection::new(conn, path.to_path_buf(), Arc::clone(&migrated_scopes)),
            migrated_scopes,
        })
    }

    pub fn with_paused_connection<T>(
        &self,
        action: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        let mut guard = self
            .db
            .slot
            .lock()
            .map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        if self.db_path == Path::new(":memory:") {
            return action();
        }
        if let Some(conn) = guard.take() {
            let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
            drop(conn);
        }

        struct ReopenGuard<'a> {
            db_path: &'a Path,
            slot: &'a mut Option<Connection>,
            migrated_scopes: &'a Mutex<HashSet<String>>,
            completed: bool,
        }

        impl ReopenGuard<'_> {
            fn reopen(&mut self) -> Result<(), String> {
                self.completed = true;
                if self.slot.is_some() {
                    return Ok(());
                }
                let conn = AssistantSessionStore::open_initialized_connection(self.db_path)?;
                *self.slot = Some(conn);
                if let Ok(mut scopes) = self.migrated_scopes.lock() {
                    scopes.clear();
                }
                Ok(())
            }
        }

        impl Drop for ReopenGuard<'_> {
            fn drop(&mut self) {
                if !self.completed && self.slot.is_none() {
                    if let Ok(conn) = AssistantSessionStore::open_initialized_connection(self.db_path)
                    {
                        *self.slot = Some(conn);
                        if let Ok(mut scopes) = self.migrated_scopes.lock() {
                            scopes.clear();
                        }
                    }
                }
            }
        }

        let mut reopen_guard = ReopenGuard {
            db_path: &self.db_path,
            slot: &mut *guard,
            migrated_scopes: &self.migrated_scopes,
            completed: false,
        };
        let action_result = action();
        let reopen_result = reopen_guard.reopen();
        match (action_result, reopen_result) {
            (Ok(value), Ok(())) => Ok(value),
            (Err(action_err), Ok(())) => Err(action_err),
            (Ok(_), Err(reopen_err)) => Err(reopen_err),
            (Err(action_err), Err(reopen_err)) => Err(format!("{action_err}; {reopen_err}")),
        }
    }

    fn ensure_scope_migrated(&self, conn: &Connection, safe_scope: &str) -> Result<(), String> {
        if legacy_truncated_scope(safe_scope).is_none() {
            return Ok(());
        }
        let mut migrated = self
            .migrated_scopes
            .lock()
            .map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        if migrated.contains(safe_scope) {
            return Ok(());
        }
        migrate_legacy_scope(conn, safe_scope)?;
        migrated.insert(safe_scope.to_string());
        Ok(())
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
        let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        self.ensure_scope_migrated(&conn, &safe_scope)?;

        let mut out = Vec::new();
        if let Some(q) = normalized_query {
            if let Some(fts_q) = build_fts5_trigram_query(q) {
                let mut stmt = conn
                    .prepare(
                        "SELECT s.id, s.account_scope, s.title, s.pinned,
                                (SELECT COUNT(*) FROM assistant_messages m WHERE m.session_id = s.id) AS msg_count,
                                s.created_at_ms, s.updated_at_ms
                         FROM assistant_sessions s
                         WHERE s.account_scope = ?1
                           AND s.id IN (
                               SELECT session_id FROM ordis_sessions_fts
                               WHERE ordis_sessions_fts MATCH ?2
                                 AND account_scope = ?1
                           )
                         ORDER BY s.pinned DESC, s.updated_at_ms DESC
                         LIMIT ?3",
                    )
                    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                let rows = stmt
                    .query_map(params![safe_scope, fts_q, safe_limit], map_session_summary_row)
                    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                for row in rows {
                    out.push(row.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?);
                }
            } else {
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
                               OR COALESCE(s.rolling_summary, '') LIKE ?2 ESCAPE '\\'
                               OR EXISTS (
                                   SELECT 1 FROM assistant_messages m
                                   WHERE m.session_id = s.id
                                     AND m.content LIKE ?2 ESCAPE '\\'
                               )
                           )
                         ORDER BY s.pinned DESC, s.updated_at_ms DESC
                         LIMIT ?3",
                    )
                    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                let rows = stmt
                    .query_map(params![safe_scope, pattern, safe_limit], map_session_summary_row)
                    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                for row in rows {
                    out.push(row.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?);
                }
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
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            let rows = stmt
                .query_map(params![safe_scope, safe_limit], map_session_summary_row)
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            for row in rows {
                out.push(row.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?);
            }
        }
        Ok(out)
    }

    pub fn load(&self, scope: Option<&str>, session_id: &str) -> Result<Option<SessionDetail>, String> {
        if !valid_id(session_id) {
            return Err(crate::i18n_error::code("ASSISTANT_SESSION_ID_INVALID"));
        }
        let safe_scope = sanitize_scope(scope);
        let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        self.ensure_scope_migrated(&conn, &safe_scope)?;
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
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;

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
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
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
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;

        let mut messages = Vec::new();
        for row in rows {
            messages.push(row.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?);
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
            return Err(crate::i18n_error::code("ASSISTANT_SESSION_ID_INVALID"));
        }
        if messages.len() > 200 {
            return Err(crate::i18n_error::code("ASSISTANT_SESSION_MSG_LIMIT"));
        }
        let safe_scope = sanitize_scope(scope);
        let raw_title = sanitize_title_optional(&session.title);
        let insert_title = if raw_title.is_empty() {
            "新对话".to_string()
        } else {
            raw_title.clone()
        };
        check_opt_bytes(&session.rolling_summary, MAX_TEXT_BYTES, "rollingSummary")?;

        for msg in messages {
            if !valid_id(&msg.id) {
                return Err(crate::i18n_error::code("ASSISTANT_SESSION_MSG_ID_INVALID"));
            }
            if msg.role != "user" && msg.role != "assistant" {
                return Err(crate::i18n_error::code("ASSISTANT_SESSION_MSG_ROLE_INVALID"));
            }
            if msg.content.len() > MAX_TEXT_BYTES {
                return Err(crate::i18n_error::code("ASSISTANT_SESSION_MSG_TOO_LARGE"));
            }
            check_opt_bytes(&msg.reasoning, MAX_TEXT_BYTES, "reasoning")?;
            check_opt_bytes(&msg.error_json, MAX_JSON_BYTES, "errorJson")?;
            check_opt_bytes(&msg.tools_json, MAX_JSON_BYTES, "toolsJson")?;
            check_opt_bytes(&msg.cards_json, MAX_JSON_BYTES, "cardsJson")?;
            check_opt_bytes(&msg.memory_json, MAX_JSON_BYTES, "memoryJson")?;
            check_opt_bytes(&msg.telemetry_json, MAX_JSON_BYTES, "telemetryJson")?;
        }

        let mut conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        self.ensure_scope_migrated(&conn, &safe_scope)?;
        let tx = conn
            .transaction()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;

        // Prevent cross-scope hijack if session ID already exists under another account scope.
        let existing_scope: Option<String> = tx
            .query_row(
                "SELECT account_scope FROM assistant_sessions WHERE id = ?1",
                params![session.id.trim()],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        if let Some(owner) = existing_scope {
            if owner != safe_scope {
                return Err(crate::i18n_error::code("ASSISTANT_SESSION_CROSS_ACCOUNT_DENIED"));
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
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;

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
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
            if changed == 0 {
                return Err(crate::i18n_error::code("ASSISTANT_SESSION_CROSS_SESSION_DENIED"));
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
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;

        sync_session_fts(&tx, session.id.trim())?;
        sync_session_local_vector(&tx, session.id.trim())?;
        tx.execute(
            "DELETE FROM ordis_sessions_fts
             WHERE account_scope = ?1
               AND session_id NOT IN (SELECT id FROM assistant_sessions WHERE account_scope = ?1)",
            params![&safe_scope],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        tx.execute(
            "DELETE FROM ordis_session_vectors
             WHERE account_scope = ?1
               AND session_id NOT IN (SELECT id FROM assistant_sessions WHERE account_scope = ?1)",
            params![&safe_scope],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;

        tx.commit().map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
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
            return Err(crate::i18n_error::code("ASSISTANT_SESSION_ID_INVALID"));
        }
        if cards_json.len() > MAX_JSON_BYTES {
            return Err(crate::i18n_error::code("ASSISTANT_SESSION_CARD_TOO_LARGE"));
        }
        let safe_scope = sanitize_scope(scope);
        let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        self.ensure_scope_migrated(&conn, &safe_scope)?;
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
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        Ok(changed > 0)
    }

    pub fn rename(&self, scope: Option<&str>, session_id: &str, title: &str) -> Result<bool, String> {
        if !valid_id(session_id) {
            return Err(crate::i18n_error::code("ASSISTANT_SESSION_ID_INVALID"));
        }
        let safe_scope = sanitize_scope(scope);
        let safe_title = sanitize_title(title);
        let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        self.ensure_scope_migrated(&conn, &safe_scope)?;
        let tx = conn
            .unchecked_transaction()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        let changed = tx
            .execute(
                "UPDATE assistant_sessions SET title = ?1 WHERE id = ?2 AND account_scope = ?3",
                params![safe_title, session_id.trim(), safe_scope],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        if changed > 0 {
            sync_session_fts(&tx, session_id.trim())?;
            sync_session_local_vector(&tx, session_id.trim())?;
        }
        tx.commit()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        Ok(changed > 0)
    }

    pub fn set_pinned(
        &self,
        scope: Option<&str>,
        session_id: &str,
        pinned: bool,
    ) -> Result<bool, String> {
        if !valid_id(session_id) {
            return Err(crate::i18n_error::code("ASSISTANT_SESSION_ID_INVALID"));
        }
        let safe_scope = sanitize_scope(scope);
        let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        self.ensure_scope_migrated(&conn, &safe_scope)?;
        let changed = conn
            .execute(
                "UPDATE assistant_sessions SET pinned = ?1 WHERE id = ?2 AND account_scope = ?3",
                params![i64::from(pinned), session_id.trim(), safe_scope],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        Ok(changed > 0)
    }

    pub fn delete(&self, scope: Option<&str>, session_id: &str) -> Result<bool, String> {
        if !valid_id(session_id) {
            return Err(crate::i18n_error::code("ASSISTANT_SESSION_ID_INVALID"));
        }
        let safe_scope = sanitize_scope(scope);
        let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        self.ensure_scope_migrated(&conn, &safe_scope)?;
        let tx = conn
            .unchecked_transaction()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        let changed = tx
            .execute(
                "DELETE FROM assistant_sessions WHERE id = ?1 AND account_scope = ?2",
                params![session_id.trim(), safe_scope],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        if changed > 0 {
            tx.execute(
                "DELETE FROM ordis_sessions_fts WHERE session_id = ?1 AND account_scope = ?2",
                params![session_id.trim(), safe_scope],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
            tx.execute(
                "DELETE FROM ordis_session_vectors WHERE session_id = ?1 AND account_scope = ?2",
                params![session_id.trim(), safe_scope],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        }
        tx.commit()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        Ok(changed > 0)
    }

    pub fn truncate_from(
        &self,
        scope: Option<&str>,
        session_id: &str,
        from_seq: i64,
    ) -> Result<usize, String> {
        if !valid_id(session_id) {
            return Err(crate::i18n_error::code("ASSISTANT_SESSION_ID_INVALID"));
        }
        let safe_scope = sanitize_scope(scope);
        let sid = session_id.trim();
        let mut conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        self.ensure_scope_migrated(&conn, &safe_scope)?;
        let tx = conn
            .transaction()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        let owner: Option<String> = tx
            .query_row(
                "SELECT account_scope FROM assistant_sessions WHERE id = ?1",
                params![sid],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        if owner.as_deref() != Some(safe_scope.as_str()) {
            return Ok(0);
        }
        let removed = tx
            .execute(
                "DELETE FROM assistant_messages WHERE session_id = ?1 AND seq >= ?2",
                params![sid, from_seq],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        let remaining: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM assistant_messages WHERE session_id = ?1",
                params![sid],
                |row| row.get(0),
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        if remaining == 0 {
            tx.execute(
                "DELETE FROM assistant_sessions WHERE id = ?1 AND account_scope = ?2",
                params![sid, safe_scope],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
            tx.execute(
                "DELETE FROM ordis_sessions_fts WHERE session_id = ?1 AND account_scope = ?2",
                params![sid, safe_scope],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
            tx.execute(
                "DELETE FROM ordis_session_vectors WHERE session_id = ?1 AND account_scope = ?2",
                params![sid, safe_scope],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        } else {
            tx.execute(
                "UPDATE assistant_sessions
                 SET rolling_summary = NULL, summary_upto_seq = 0
                 WHERE id = ?1 AND account_scope = ?2 AND summary_upto_seq >= ?3",
                params![sid, safe_scope, from_seq],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
            sync_session_fts(&tx, sid)?;
            sync_session_local_vector(&tx, sid)?;
        }
        tx.commit()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        Ok(removed)
    }
    pub fn list_loadouts(
        &self,
        scope: Option<&str>,
        limit: u32,
    ) -> Result<Vec<SavedLoadoutRecord>, String> {
        let safe_scope = sanitize_scope(scope);
        let safe_limit = limit.clamp(1, 200) as i64;
        let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        self.ensure_scope_migrated(&conn, &safe_scope)?;
        let mut stmt = conn
            .prepare(
                "SELECT id, account_scope, equipment_id, title, source_label, source_url, loadout_json, created_at_ms, updated_at_ms
                 FROM assistant_loadouts
                 WHERE account_scope = ?1
                 ORDER BY updated_at_ms DESC
                 LIMIT ?2",
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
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
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?);
        }
        Ok(out)
    }

    pub fn save_loadout(
        &self,
        scope: Option<&str>,
        input: &SaveLoadoutInput,
    ) -> Result<(), String> {
        if !valid_id(&input.id) {
            return Err(crate::i18n_error::code("ASSISTANT_LOADOUT_ID_INVALID"));
        }
        if input.equipment_id.trim().is_empty() || input.equipment_id.len() > 256 {
            return Err(crate::i18n_error::code("ASSISTANT_LOADOUT_EQUIP_ID_INVALID"));
        }
        if input.loadout_json.len() > MAX_JSON_BYTES {
            return Err(crate::i18n_error::code("ASSISTANT_LOADOUT_TOO_LARGE"));
        }
        let safe_scope = sanitize_scope(scope);
        let safe_title = sanitize_title(&input.title);
        let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        self.ensure_scope_migrated(&conn, &safe_scope)?;

        let existing_scope: Option<String> = conn
            .query_row(
                "SELECT account_scope FROM assistant_loadouts WHERE id = ?1",
                params![input.id.trim()],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        if let Some(owner) = existing_scope {
            if owner != safe_scope {
                return Err(crate::i18n_error::code("ASSISTANT_LOADOUT_CROSS_ACCOUNT_DENIED"));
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
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        Ok(())
    }

    pub fn delete_loadout(&self, scope: Option<&str>, id: &str) -> Result<bool, String> {
        if !valid_id(id) {
            return Err(crate::i18n_error::code("ASSISTANT_LOADOUT_ID_INVALID"));
        }
        let safe_scope = sanitize_scope(scope);
        let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        self.ensure_scope_migrated(&conn, &safe_scope)?;
        let changed = conn
            .execute(
                "DELETE FROM assistant_loadouts WHERE id = ?1 AND account_scope = ?2",
                params![id.trim(), safe_scope],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        Ok(changed > 0)
    }

    pub fn memory_list(
        &self,
        scope: Option<&str>,
        limit: u32,
        query: Option<&str>,
    ) -> Result<Vec<OrdisMemoryRecord>, String> {
        let safe_scope = sanitize_scope(scope);
        let safe_limit = limit.clamp(1, 200) as i64;
        let normalized_query = query.map(str::trim).filter(|q| !q.is_empty());
        let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        let mut out = Vec::new();
        if let Some(q) = normalized_query {
            if let Some(fts_q) = build_fts5_trigram_query(q) {
                let mut stmt = conn
                    .prepare(
                        "SELECT id, account_scope, category, content, importance, pinned, source,
                                topic_key, confidence, seen_count,
                                memory_type, valid_until_ms, superseded_by, recall_count,
                                created_at_ms, updated_at_ms, last_used_at_ms,
                                COALESCE(entities_json, '[]'), COALESCE(relations_json, '[]')
                         FROM ordis_memories
                         WHERE account_scope = ?1
                           AND id IN (
                               SELECT memory_id FROM ordis_memories_fts
                               WHERE ordis_memories_fts MATCH ?2
                                 AND account_scope = ?1
                           )
                         ORDER BY pinned DESC, importance DESC, updated_at_ms DESC
                         LIMIT ?3",
                    )
                    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                let rows = stmt
                    .query_map(params![safe_scope, fts_q, safe_limit], map_memory_row)
                    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                for r in rows {
                    out.push(r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?);
                }
            } else {
                let pattern = escape_like_pattern(q);
                let mut stmt = conn
                    .prepare(
                        "SELECT id, account_scope, category, content, importance, pinned, source,
                                topic_key, confidence, seen_count,
                                memory_type, valid_until_ms, superseded_by, recall_count,
                                created_at_ms, updated_at_ms, last_used_at_ms,
                                COALESCE(entities_json, '[]'), COALESCE(relations_json, '[]')
                         FROM ordis_memories
                         WHERE account_scope = ?1
                           AND (content LIKE ?2 ESCAPE '\\' OR category LIKE ?2 ESCAPE '\\' OR COALESCE(topic_key, '') LIKE ?2 ESCAPE '\\' OR COALESCE(entities_json, '') LIKE ?2 ESCAPE '\\')
                         ORDER BY pinned DESC, importance DESC, updated_at_ms DESC
                         LIMIT ?3",
                    )
                    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                let rows = stmt
                    .query_map(params![safe_scope, pattern, safe_limit], map_memory_row)
                    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                for r in rows {
                    out.push(r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?);
                }
            }
        } else {
            let mut stmt = conn
                .prepare(
                    "SELECT id, account_scope, category, content, importance, pinned, source,
                            topic_key, confidence, seen_count,
                            memory_type, valid_until_ms, superseded_by, recall_count,
                            created_at_ms, updated_at_ms, last_used_at_ms,
                            COALESCE(entities_json, '[]'), COALESCE(relations_json, '[]')
                     FROM ordis_memories
                     WHERE account_scope = ?1
                     ORDER BY pinned DESC, importance DESC, updated_at_ms DESC
                     LIMIT ?2",
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            let rows = stmt
                .query_map(params![safe_scope, safe_limit], map_memory_row)
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            for r in rows {
                out.push(r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?);
            }
        }
        Ok(out)
    }

    pub fn memory_upsert(
        &self,
        scope: Option<&str>,
        input: &OrdisMemoryUpsertInput,
    ) -> Result<(), String> {
        if !valid_id(&input.id) {
            return Err(crate::i18n_error::code("ASSISTANT_MEMORY_ID_INVALID"));
        }
        let safe_content: String = input
            .content
            .trim()
            .replace(['\r', '\n'], " ")
            .chars()
            .take(MAX_MEMORY_CHARS)
            .collect();
        if safe_content.is_empty() {
            return Err(crate::i18n_error::code("ASSISTANT_MEMORY_EMPTY"));
        }
        let safe_scope = sanitize_scope(scope);
        let safe_category = sanitize_memory_category(&input.category);
        let safe_importance = input.importance.unwrap_or(3).clamp(1, 5);
        let safe_pinned: i64 = if input.pinned.unwrap_or(false) { 1 } else { 0 };
        let safe_source: String = input
            .source
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("user")
            .chars()
            .take(32)
            .collect();
        let safe_topic_key = sanitize_topic_key(input.topic_key.as_deref())
            .or_else(|| infer_core_slot_from_content(&safe_content));
        let safe_confidence = input
            .confidence
            .filter(|v| v.is_finite())
            .map(|v| (v.clamp(0.0, 1.0) * 1000.0).round() / 1000.0);
        let safe_seen_count = input.seen_count.map(|v| v.clamp(1, 999));
        let explicit_memory_type = input
            .memory_type
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(sanitize_memory_type);
        let insert_memory_type = explicit_memory_type.unwrap_or("semantic");
        let safe_superseded_by = input
            .superseded_by
            .as_deref()
            .map(str::trim)
            .filter(|s| valid_id(s))
            .map(str::to_string);
        let safe_recall_count = input.recall_count.unwrap_or(0).clamp(0, MAX_RECALL_COUNT);
        let last_used = input.last_used_at_ms.unwrap_or(input.updated_at_ms);
        let (explicit_entities_json, explicit_relations_json) =
            sanitize_memory_entities_and_relations(input);
        let insert_entities_json = explicit_entities_json
            .clone()
            .unwrap_or_else(|| "[]".to_string());
        let insert_relations_json = explicit_relations_json
            .clone()
            .unwrap_or_else(|| "[]".to_string());

        let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        let tx = conn
            .unchecked_transaction()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        let existing_scope: Option<String> = tx
            .query_row(
                "SELECT account_scope FROM ordis_memories WHERE id = ?1",
                params![input.id.trim()],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        if let Some(owner) = existing_scope {
            if owner != safe_scope {
                return Err(crate::i18n_error::code("ASSISTANT_MEMORY_CROSS_ACCOUNT_DENIED"));
            }
        }

        let mut effective_created_at_ms = input.created_at_ms;
        let mut effective_recall_count = safe_recall_count;
        if let Some(core_slot) = safe_topic_key
            .as_deref()
            .filter(|tk| is_core_slot_topic_key(Some(tk)))
        {
            let dup_meta: Option<(Option<i64>, Option<i64>)> = tx
                .query_row(
                    "SELECT MIN(created_at_ms), MAX(recall_count)
                     FROM ordis_memories
                     WHERE account_scope = ?1
                       AND LOWER(COALESCE(topic_key, '')) = ?2
                       AND id != ?3",
                    params![&safe_scope, core_slot, input.id.trim()],
                    |row| {
                        let min_created: Option<i64> = row.get(0)?;
                        let max_recall = match row.get_ref(1)? {
                            rusqlite::types::ValueRef::Null => None,
                            rusqlite::types::ValueRef::Integer(v) => {
                                Some(v.clamp(0, MAX_RECALL_COUNT))
                            }
                            rusqlite::types::ValueRef::Real(v) => {
                                if v.is_finite() && v > 0.0 {
                                    Some((v.min(MAX_RECALL_COUNT as f64) as i64).clamp(0, MAX_RECALL_COUNT))
                                } else {
                                    Some(0)
                                }
                            }
                            _ => None,
                        };
                        Ok((min_created, max_recall))
                    },
                )
                .optional()
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            if let Some((min_created, max_recall)) = dup_meta {
                if let Some(prev_created) = min_created.filter(|&v| v > 0) {
                    effective_created_at_ms = if effective_created_at_ms > 0 {
                        effective_created_at_ms.min(prev_created)
                    } else {
                        prev_created
                    };
                }
                if let Some(prev_recall) = max_recall {
                    effective_recall_count = effective_recall_count
                        .max(prev_recall.clamp(0, MAX_RECALL_COUNT))
                        .clamp(0, MAX_RECALL_COUNT);
                }
            }
            let supersede_ts = if input.updated_at_ms > 0 {
                input.updated_at_ms
            } else {
                current_unix_ms()
            };
            tx.execute(
                "UPDATE ordis_memories
                 SET valid_until_ms = ?4,
                     superseded_by = ?3,
                     pinned = 0,
                     updated_at_ms = MAX(updated_at_ms, ?4)
                 WHERE account_scope = ?1
                   AND LOWER(COALESCE(topic_key, '')) = ?2
                   AND id != ?3
                   AND valid_until_ms IS NULL
                   AND superseded_by IS NULL",
                params![&safe_scope, core_slot, input.id.trim(), supersede_ts],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        }

        let existing_semantic: Option<(String, String, Option<String>, String)> = tx
            .query_row(
                "SELECT category, content, topic_key, entities_json
                 FROM ordis_memories
                 WHERE id = ?1 AND account_scope = ?2",
                params![input.id.trim(), &safe_scope],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;

        tx.execute(
            "INSERT INTO ordis_memories (
                 id, account_scope, category, content, importance, pinned, source,
                 topic_key, confidence, seen_count,
                 memory_type, valid_until_ms, superseded_by, recall_count,
                 entities_json, relations_json,
                 created_at_ms, updated_at_ms, last_used_at_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
             ON CONFLICT(id) DO UPDATE SET
                 category = excluded.category,
                 content = excluded.content,
                 importance = excluded.importance,
                 pinned = excluded.pinned,
                 source = excluded.source,
                 topic_key = excluded.topic_key,
                 confidence = COALESCE(excluded.confidence, ordis_memories.confidence),
                 seen_count = COALESCE(excluded.seen_count, ordis_memories.seen_count),
                 memory_type = COALESCE(?20, ordis_memories.memory_type),
                 valid_until_ms = COALESCE(excluded.valid_until_ms, ordis_memories.valid_until_ms),
                 superseded_by = COALESCE(excluded.superseded_by, ordis_memories.superseded_by),
                 recall_count = MAX(ordis_memories.recall_count, excluded.recall_count),
                 entities_json = COALESCE(?21, ordis_memories.entities_json),
                 relations_json = COALESCE(?22, ordis_memories.relations_json),
                 updated_at_ms = excluded.updated_at_ms,
                 last_used_at_ms = MAX(ordis_memories.last_used_at_ms, excluded.last_used_at_ms)",
            params![
                input.id.trim(),
                safe_scope,
                safe_category,
                safe_content,
                safe_importance,
                safe_pinned,
                safe_source,
                safe_topic_key,
                safe_confidence,
                safe_seen_count,
                insert_memory_type,
                input.valid_until_ms,
                safe_superseded_by,
                effective_recall_count,
                insert_entities_json,
                insert_relations_json,
                effective_created_at_ms,
                input.updated_at_ms,
                last_used,
                explicit_memory_type,
                explicit_entities_json,
                explicit_relations_json,
            ],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;

        let keep_other_unpinned = if safe_pinned == 0 {
            MAX_MEMORIES_PER_SCOPE.saturating_sub(1)
        } else {
            MAX_MEMORIES_PER_SCOPE
        };
        tx.execute(
            "DELETE FROM ordis_memories
             WHERE account_scope = ?1
               AND pinned = 0
               AND id != ?3
               AND id NOT IN (
                   SELECT id FROM ordis_memories
                   WHERE account_scope = ?1 AND pinned = 0 AND id != ?3
                   ORDER BY importance DESC, updated_at_ms DESC
                   LIMIT ?2
               )",
            params![&safe_scope, keep_other_unpinned, input.id.trim()],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;

        if let Some((old_cat, old_content, old_topic, old_entities)) = existing_semantic {
            let next_entities = explicit_entities_json
                .as_deref()
                .unwrap_or(old_entities.as_str());
            if old_cat != safe_category
                || old_content != safe_content
                || old_topic != safe_topic_key
                || old_entities != next_entities
            {
                tx.execute(
                    "DELETE FROM ordis_memory_vectors
                     WHERE memory_id = ?1
                       AND account_scope = ?2
                       AND model_id NOT IN (?3, ?4, ?5)",
                    params![
                        input.id.trim(),
                        &safe_scope,
                        LEGACY_LOCAL_EMBED_MODEL_ID,
                        LOCAL_EMBED_MODEL_ID,
                        MULTILINGUAL_MODEL_ID,
                    ],
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
            }
        }

        sync_memory_fts(&tx, input.id.trim())?;
        sync_memory_local_vector(&tx, input.id.trim())?;
        tx.execute(
            "DELETE FROM ordis_memories_fts
             WHERE account_scope = ?1
               AND memory_id NOT IN (SELECT id FROM ordis_memories WHERE account_scope = ?1)",
            params![safe_scope],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        tx.execute(
            "DELETE FROM ordis_memory_vectors
             WHERE account_scope = ?1
               AND memory_id NOT IN (SELECT id FROM ordis_memories WHERE account_scope = ?1)",
            params![safe_scope],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        tx.commit()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        Ok(())
    }

    pub fn memory_delete(&self, scope: Option<&str>, id: &str) -> Result<bool, String> {
        if !valid_id(id) {
            return Err(crate::i18n_error::code("ASSISTANT_MEMORY_ID_INVALID"));
        }
        let safe_scope = sanitize_scope(scope);
        let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        let tx = conn
            .unchecked_transaction()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        let changed = tx
            .execute(
                "DELETE FROM ordis_memories WHERE id = ?1 AND account_scope = ?2",
                params![id.trim(), safe_scope],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        if changed > 0 {
            tx.execute(
                "DELETE FROM ordis_memories_fts WHERE memory_id = ?1 AND account_scope = ?2",
                params![id.trim(), safe_scope],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
            tx.execute(
                "DELETE FROM ordis_memory_vectors WHERE memory_id = ?1 AND account_scope = ?2",
                params![id.trim(), safe_scope],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        }
        tx.commit()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        Ok(changed > 0)
    }

    pub fn memory_clear(&self, scope: Option<&str>) -> Result<usize, String> {
        let safe_scope = sanitize_scope(scope);
        let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        let tx = conn
            .unchecked_transaction()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        let deleted = tx
            .execute(
                "DELETE FROM ordis_memories WHERE account_scope = ?1",
                params![safe_scope],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        tx.execute(
            "DELETE FROM ordis_memories_fts WHERE account_scope = ?1",
            params![safe_scope],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        tx.execute(
            "DELETE FROM ordis_memory_vectors WHERE account_scope = ?1",
            params![safe_scope],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        tx.commit()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        Ok(deleted)
    }

    pub fn memory_search_hybrid(
        &self,
        scope: Option<&str>,
        query: &str,
        query_vector: Option<&[f32]>,
        model_id: Option<&str>,
        limit: u32,
        include_expired: bool,
        touch_recalled: bool,
    ) -> Result<Vec<OrdisMemorySearchHit>, String> {
        let safe_scope = sanitize_scope(scope);
        let safe_limit = limit.clamp(1, 200) as usize;
        let trimmed_query = query.trim();
        let now_ms = current_unix_ms();

        let mut conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        let candidates: Vec<OrdisMemoryRecord> = {
            let sql = if include_expired {
                "SELECT id, account_scope, category, content, importance, pinned, source,
                        topic_key, confidence, seen_count,
                        memory_type, valid_until_ms, superseded_by, recall_count,
                        created_at_ms, updated_at_ms, last_used_at_ms,
                        COALESCE(entities_json, '[]'), COALESCE(relations_json, '[]')
                 FROM ordis_memories
                 WHERE account_scope = ?1
                 ORDER BY pinned DESC, importance DESC, updated_at_ms DESC"
            } else {
                "SELECT id, account_scope, category, content, importance, pinned, source,
                        topic_key, confidence, seen_count,
                        memory_type, valid_until_ms, superseded_by, recall_count,
                        created_at_ms, updated_at_ms, last_used_at_ms,
                        COALESCE(entities_json, '[]'), COALESCE(relations_json, '[]')
                 FROM ordis_memories
                 WHERE account_scope = ?1
                   AND (valid_until_ms IS NULL OR valid_until_ms > ?2)
                 ORDER BY pinned DESC, importance DESC, updated_at_ms DESC"
            };
            let mut stmt = conn
                .prepare(sql)
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            let mut list = Vec::new();
            if include_expired {
                let rows = stmt
                    .query_map(params![&safe_scope], map_memory_row)
                    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                for r in rows {
                    list.push(r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?);
                }
            } else {
                let rows = stmt
                    .query_map(params![&safe_scope, now_ms], map_memory_row)
                    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                for r in rows {
                    list.push(r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?);
                }
            }
            list
        };

        if candidates.is_empty() {
            return Ok(Vec::new());
        }

        let valid_ids: HashSet<&str> = candidates.iter().map(|m| m.id.as_str()).collect();
        let has_valid_ext_vec = query_vector
            .filter(|v| !v.is_empty() && v.len() <= MAX_VECTOR_DIM && v.iter().all(|x| x.is_finite()) && l2_norm(v) > 1e-12)
            .is_some();

        let mut hits: Vec<OrdisMemorySearchHit> = if trimmed_query.is_empty() && !has_valid_ext_vec {
            candidates
                .into_iter()
                .take(safe_limit)
                .map(|record| {
                    let meta_score = (if record.pinned { 0.40 } else { 0.0 })
                        + (record.importance.clamp(1, 5) as f64) * 0.12
                        + recency_boost(record.updated_at_ms.max(record.last_used_at_ms), now_ms, 0.10);
                    OrdisMemorySearchHit {
                        record,
                        hybrid_score: (meta_score * 10000.0).round() / 10000.0,
                        lexical_rank: None,
                        vector_score: 0.0,
                        match_source: "fallback".to_string(),
                    }
                })
                .collect()
        } else {
            // 1. Lexical ranking via FTS5 BM25 + short-token fallback
            let mut lexical_ranks: HashMap<String, usize> = HashMap::new();
            if !trimmed_query.is_empty() {
                if let Some(fts_q) = build_fts5_or_query(trimmed_query) {
                    let mut stmt = conn
                        .prepare(
                            "SELECT memory_id
                             FROM ordis_memories_fts
                             WHERE ordis_memories_fts MATCH ?1
                               AND account_scope = ?2
                             ORDER BY bm25(ordis_memories_fts) ASC
                             LIMIT 100",
                        )
                        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                    if let Ok(rows) = stmt.query_map(params![fts_q, &safe_scope], |r| r.get::<_, String>(0)) {
                        let mut rank = 1usize;
                        for mem_id in rows.flatten() {
                            if valid_ids.contains(mem_id.as_str()) && !lexical_ranks.contains_key(&mem_id) {
                                lexical_ranks.insert(mem_id, rank);
                                rank += 1;
                            }
                        }
                    };
                }

                // Supplement with direct substring/token overlap for short (<3 char) CJK/ASCII terms
                let q_lower = trimmed_query.to_lowercase();
                let q_tokens = query_tokens_lower(trimmed_query);
                let mut sub_scored: Vec<(String, f64)> = Vec::new();
                for m in &candidates {
                    if lexical_ranks.contains_key(&m.id) {
                        continue;
                    }
                    let hay = memory_embedding_text(
                        &m.category,
                        &m.content,
                        m.topic_key.as_deref(),
                        &m.entities,
                    )
                    .to_lowercase();
                    let s = lexical_token_overlap_score(&hay, &q_lower, &q_tokens);
                    if s > 0.0 {
                        sub_scored.push((m.id.clone(), s));
                    }
                }
                sub_scored.sort_by(|a, b| b.1.total_cmp(&a.1));
                let mut next_rank = lexical_ranks.len() + 1;
                for (id, _) in sub_scored {
                    lexical_ranks.insert(id, next_rank);
                    next_rank += 1;
                }
            }

            // 2. Dense vector similarity (prefer caller's model_id + query_vector if stored vectors match dim)
            let mut active_vectors: HashMap<String, Vec<f32>> = HashMap::new();
            let mut active_query_vec: Option<Vec<f32>> = None;
            let mut using_local_vec = false;
            let mut local_query_model: Option<&'static str> = None;

            if let (Some(ext_vec), Some(ext_model)) = (query_vector, model_id.map(str::trim).filter(|m| valid_model_id(m))) {
                if validate_embedding_vector(ext_vec).is_ok() {
                    let mut stmt = conn
                        .prepare(
                            "SELECT memory_id, vector_blob
                             FROM ordis_memory_vectors
                             WHERE account_scope = ?1 AND model_id = ?2 AND dim = ?3",
                        )
                        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                    let rows = stmt
                        .query_map(params![&safe_scope, ext_model, ext_vec.len() as i64], |r| {
                            Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?))
                        })
                        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                    for r in rows {
                        let (id, blob) = r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                        if valid_ids.contains(id.as_str()) {
                            let decoded = decode_f32_le(&blob);
                            if decoded.len() == ext_vec.len() {
                                active_vectors.insert(id, decoded);
                            }
                        }
                    }
                    if !active_vectors.is_empty() {
                        active_query_vec = Some(ext_vec.to_vec());
                    }
                }
            }

            if active_query_vec.is_none() && !trimmed_query.is_empty() {
                let (active_model, local_q) = embed_local_text_with_model(trimmed_query);
                if l2_norm(&local_q) > 1e-12 {
                    let mut stmt = conn
                        .prepare(
                            "SELECT memory_id, vector_blob
                             FROM ordis_memory_vectors
                             WHERE account_scope = ?1 AND model_id = ?2 AND dim = ?3",
                        )
                        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                    let rows = stmt
                        .query_map(params![&safe_scope, active_model, LOCAL_EMBED_DIM as i64], |r| {
                            Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?))
                        })
                        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                    for r in rows {
                        let (id, blob) = r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                        if valid_ids.contains(id.as_str()) {
                            let decoded = decode_f32_le(&blob);
                            if decoded.len() == LOCAL_EMBED_DIM {
                                active_vectors.insert(id, decoded);
                            }
                        }
                    }
                    using_local_vec = true;
                    local_query_model = Some(active_model);
                    active_query_vec = Some(local_q);
                }
            }

            let mut vector_scores: HashMap<String, f64> = HashMap::new();
            let mut vec_ranked_pairs: Vec<(String, f64)> = Vec::new();
            if let Some(ref qv) = active_query_vec {
                for m in &candidates {
                    let sim = if let Some(stored) = active_vectors.get(&m.id) {
                        f64::from(cosine_similarity(qv, stored))
                    } else if using_local_vec {
                        let text = memory_embedding_text(
                            &m.category,
                            &m.content,
                            m.topic_key.as_deref(),
                            &m.entities,
                        );
                        let (m_model, m_vec) = embed_local_text_with_model(&text);
                        if Some(m_model) == local_query_model {
                            f64::from(cosine_similarity(qv, &m_vec))
                        } else {
                            0.0
                        }
                    } else {
                        0.0
                    };
                    vector_scores.insert(m.id.clone(), sim);
                    if sim >= VECTOR_MATCH_THRESHOLD {
                        vec_ranked_pairs.push((m.id.clone(), sim));
                    }
                }
                vec_ranked_pairs.sort_by(|a, b| b.1.total_cmp(&a.1));
            }
            let mut vector_ranks: HashMap<String, usize> = HashMap::new();
            for (idx, (id, _)) in vec_ranked_pairs.into_iter().enumerate() {
                vector_ranks.insert(id, idx + 1);
            }

            // 3. 1-hop associative entity-relation frontier + RRF fusion
            let mut seed_entities: HashSet<String> = HashSet::new();
            let q_lower = trimmed_query.to_lowercase();
            for m in &candidates {
                let is_top_seed = lexical_ranks.get(&m.id).is_some_and(|&r| r <= 4)
                    || vector_ranks.get(&m.id).is_some_and(|&r| r <= 4);
                for ent in &m.entities {
                    let norm = ent.trim().to_lowercase();
                    if norm.is_empty() {
                        continue;
                    }
                    if is_top_seed || (!q_lower.is_empty() && q_lower.contains(&norm)) {
                        seed_entities.insert(norm);
                    }
                }
            }
            if !seed_entities.is_empty() {
                let mut hop_neighbors: HashSet<String> = HashSet::new();
                for m in &candidates {
                    for edge in &m.relations {
                        let s = edge.source.trim().to_lowercase();
                        let t = edge.target.trim().to_lowercase();
                        if seed_entities.contains(&s) && !t.is_empty() {
                            hop_neighbors.insert(t);
                        } else if seed_entities.contains(&t) && !s.is_empty() {
                            hop_neighbors.insert(s);
                        }
                    }
                }
                seed_entities.extend(hop_neighbors);
            }

            let mut scored_hits: Vec<OrdisMemorySearchHit> = Vec::new();
            for m in candidates {
                let lex_rank = lexical_ranks.get(&m.id).copied();
                let vec_rank = vector_ranks.get(&m.id).copied();
                let graph_matched = !seed_entities.is_empty()
                    && (m.entities
                        .iter()
                        .any(|e| seed_entities.contains(&e.trim().to_lowercase()))
                        || m.relations.iter().any(|r| {
                            seed_entities.contains(&r.source.trim().to_lowercase())
                                || seed_entities.contains(&r.target.trim().to_lowercase())
                        }));
                if lex_rank.is_none() && vec_rank.is_none() && !graph_matched {
                    continue;
                }
                let vec_score = vector_scores.get(&m.id).copied().unwrap_or(0.0);
                let rrf_norm = f64::from(rrf_fuse(lex_rank, vec_rank, RRF_K)) * f64::from(RRF_K);
                let vec_contrib = vec_score.max(0.0) * 0.65;
                let graph_boost = if graph_matched { 0.22 } else { 0.0 };
                let pinned_boost = if m.pinned { 0.28 } else { 0.0 };
                let importance_boost = ((m.importance.clamp(1, 5) - 3) as f64) * 0.06;
                let confidence_boost = (m.confidence.unwrap_or(0.8).clamp(0.0, 1.0) - 0.5) * 0.12;
                let seen_boost = ((m.seen_count.unwrap_or(1).max(1) as f64).ln_1p() * 0.04).min(0.12);
                let recency = recency_boost(m.updated_at_ms.max(m.last_used_at_ms), now_ms, 0.10);
                let hybrid_score = (rrf_norm
                    + vec_contrib
                    + graph_boost
                    + pinned_boost
                    + importance_boost
                    + confidence_boost
                    + seen_boost
                    + recency)
                    .max(0.0);

                let match_source = match (lex_rank.is_some(), vec_rank.is_some(), graph_matched) {
                    (true, true, _) => "hybrid",
                    (false, true, _) => "vector",
                    (true, false, _) => "lexical",
                    (false, false, true) => "graph",
                    (false, false, false) => "fallback",
                };

                scored_hits.push(OrdisMemorySearchHit {
                    record: m,
                    hybrid_score: (hybrid_score * 10000.0).round() / 10000.0,
                    lexical_rank: lex_rank.map(|r| r as u32),
                    vector_score: (vec_score * 10000.0).round() / 10000.0,
                    match_source: match_source.to_string(),
                });
            }

            scored_hits.sort_by(|a, b| {
                b.hybrid_score
                    .total_cmp(&a.hybrid_score)
                    .then_with(|| b.vector_score.total_cmp(&a.vector_score))
                    .then_with(|| b.record.pinned.cmp(&a.record.pinned))
                    .then_with(|| b.record.importance.cmp(&a.record.importance))
                    .then_with(|| b.record.updated_at_ms.cmp(&a.record.updated_at_ms))
            });
            scored_hits.truncate(safe_limit);
            scored_hits
        };

        if touch_recalled && !hits.is_empty() {
            let tx = conn
                .transaction()
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
            for hit in &mut hits {
                let changed = tx
                    .execute(
                        "UPDATE ordis_memories
                         SET last_used_at_ms = ?1,
                             recall_count = CASE WHEN recall_count < 1000000000 THEN recall_count + 1 ELSE 1000000000 END
                         WHERE id = ?2 AND account_scope = ?3",
                        params![now_ms, &hit.record.id, &safe_scope],
                    )
                    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
                if changed > 0 {
                    hit.record.last_used_at_ms = now_ms;
                    hit.record.recall_count = hit.record.recall_count.saturating_add(1).min(MAX_RECALL_COUNT);
                }
            }
            tx.commit()
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        }

        Ok(hits)
    }

    pub fn memory_touch(
        &self,
        scope: Option<&str>,
        ids: &[String],
        now_ms: Option<i64>,
    ) -> Result<usize, String> {
        if ids.is_empty() {
            return Ok(0);
        }
        let mut unique_ids = Vec::with_capacity(ids.len());
        let mut seen = HashSet::new();
        for raw in ids {
            if !valid_id(raw) {
                return Err(crate::i18n_error::code("ASSISTANT_MEMORY_ID_INVALID"));
            }
            let trimmed = raw.trim();
            if seen.insert(trimmed) {
                unique_ids.push(trimmed);
            }
        }
        let safe_scope = sanitize_scope(scope);
        let ts = now_ms.unwrap_or_else(current_unix_ms);
        let mut conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        let tx = conn
            .transaction()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        let mut updated = 0usize;
        for id in unique_ids {
            updated += tx
                .execute(
                    "UPDATE ordis_memories
                     SET last_used_at_ms = ?1,
                         recall_count = CASE WHEN recall_count < 1000000000 THEN recall_count + 1 ELSE 1000000000 END
                     WHERE id = ?2 AND account_scope = ?3",
                    params![ts, id, &safe_scope],
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        }
        tx.commit()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        Ok(updated)
    }

    pub fn memory_store_vector(
        &self,
        scope: Option<&str>,
        memory_id: &str,
        model_id: &str,
        vector: &[f32],
    ) -> Result<bool, String> {
        if !valid_id(memory_id) {
            return Err(crate::i18n_error::code("ASSISTANT_MEMORY_ID_INVALID"));
        }
        if !valid_model_id(model_id) {
            return Err(crate::i18n_error::code("ASSISTANT_MEMORY_VECTOR_INVALID"));
        }
        let norm = validate_embedding_vector(vector)?;
        let safe_scope = sanitize_scope(scope);
        let trimmed_id = memory_id.trim();
        let trimmed_model = model_id.trim();

        let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        let existing_scope: Option<String> = conn
            .query_row(
                "SELECT account_scope FROM ordis_memories WHERE id = ?1",
                params![trimmed_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        match existing_scope {
            None => return Ok(false),
            Some(owner) if owner != safe_scope => {
                return Err(crate::i18n_error::code("ASSISTANT_MEMORY_CROSS_ACCOUNT_DENIED"));
            }
            Some(_) => {}
        }

        let blob = encode_f32_le(vector);
        let now_ms = current_unix_ms();
        conn.execute(
            "INSERT INTO ordis_memory_vectors (
                 memory_id, account_scope, model_id, dim, vector_blob, norm, updated_at_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(memory_id, model_id) DO UPDATE SET
                 account_scope = excluded.account_scope,
                 dim = excluded.dim,
                 vector_blob = excluded.vector_blob,
                 norm = excluded.norm,
                 updated_at_ms = excluded.updated_at_ms",
            params![
                trimmed_id,
                safe_scope,
                trimmed_model,
                vector.len() as i64,
                blob,
                f64::from(norm),
                now_ms,
            ],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        Ok(true)
    }

    pub fn memory_supersede(
        &self,
        scope: Option<&str>,
        old_id: &str,
        new_id: &str,
        now_ms: Option<i64>,
    ) -> Result<bool, String> {
        if !valid_id(old_id) || !valid_id(new_id) || old_id.trim() == new_id.trim() {
            return Err(crate::i18n_error::code("ASSISTANT_MEMORY_ID_INVALID"));
        }
        let safe_scope = sanitize_scope(scope);
        let trimmed_old = old_id.trim();
        let trimmed_new = new_id.trim();
        let ts = now_ms.unwrap_or_else(current_unix_ms);

        let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        let old_owner: Option<String> = conn
            .query_row(
                "SELECT account_scope FROM ordis_memories WHERE id = ?1",
                params![trimmed_old],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        match old_owner {
            None => return Ok(false),
            Some(owner) if owner != safe_scope => {
                return Err(crate::i18n_error::code("ASSISTANT_MEMORY_CROSS_ACCOUNT_DENIED"));
            }
            Some(_) => {}
        }

        let new_owner: Option<String> = conn
            .query_row(
                "SELECT account_scope FROM ordis_memories WHERE id = ?1",
                params![trimmed_new],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        if let Some(owner) = new_owner {
            if owner != safe_scope {
                return Err(crate::i18n_error::code("ASSISTANT_MEMORY_CROSS_ACCOUNT_DENIED"));
            }
        }

        let changed = conn
            .execute(
                "UPDATE ordis_memories
                 SET valid_until_ms = ?1,
                     superseded_by = ?2,
                     updated_at_ms = MAX(updated_at_ms, ?1)
                 WHERE id = ?3 AND account_scope = ?4",
                params![ts, trimmed_new, trimmed_old, safe_scope],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        Ok(changed > 0)
    }

    pub fn session_search_hybrid(
        &self,
        scope: Option<&str>,
        query: &str,
        query_vector: Option<&[f32]>,
        model_id: Option<&str>,
        limit: u32,
    ) -> Result<Vec<OrdisSessionSearchHit>, String> {
        let safe_scope = sanitize_scope(scope);
        let safe_limit = limit.clamp(1, 100) as usize;
        let trimmed_query = query.trim();
        let now_ms = current_unix_ms();
        let q_lower = trimmed_query.to_lowercase();
        let q_tokens = query_tokens_lower(trimmed_query);
        let (local_q_model, local_q_vec) = if trimmed_query.is_empty() {
            ("", Vec::new())
        } else {
            embed_local_text_with_model(trimmed_query)
        };

        let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        self.ensure_scope_migrated(&conn, &safe_scope)?;

        struct SessionRow {
            id: String,
            title: String,
            pinned: bool,
            rolling_summary: Option<String>,
            updated_at_ms: i64,
            message_count: usize,
        }

        let sessions: Vec<SessionRow> = {
            let mut stmt = conn
                .prepare(
                    "SELECT s.id, s.title, s.pinned, s.rolling_summary, s.updated_at_ms,
                            (SELECT COUNT(*) FROM assistant_messages m WHERE m.session_id = s.id) AS msg_count
                     FROM assistant_sessions s
                     WHERE s.account_scope = ?1
                     ORDER BY s.pinned DESC, s.updated_at_ms DESC",
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            let rows = stmt
                .query_map(params![&safe_scope], |r| {
                    Ok(SessionRow {
                        id: r.get(0)?,
                        title: r.get(1)?,
                        pinned: r.get::<_, i64>(2)? != 0,
                        rolling_summary: r.get(3)?,
                        updated_at_ms: r.get(4)?,
                        message_count: r.get::<_, i64>(5)?.max(0) as usize,
                    })
                })
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            let mut list = Vec::new();
            for r in rows {
                list.push(r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?);
            }
            list
        };

        if sessions.is_empty() {
            return Ok(Vec::new());
        }

        let valid_ids: HashSet<&str> = sessions.iter().map(|s| s.id.as_str()).collect();
        let has_valid_ext_vec = query_vector
            .filter(|v| !v.is_empty() && v.len() <= MAX_VECTOR_DIM && v.iter().all(|x| x.is_finite()) && l2_norm(v) > 1e-12)
            .is_some();

        let pick_snippet = |session: &SessionRow, msgs: &[String]| -> Result<String, String> {
            if msgs.is_empty() {
                if let Some(ref summary) = session.rolling_summary {
                    if !summary.trim().is_empty() {
                        return Ok(extract_snippet_window(summary, &q_lower, &q_tokens, SESSION_SNIPPET_CHARS));
                    }
                }
                return Ok(truncate_chars(&session.title, SESSION_SNIPPET_CHARS));
            }

            if trimmed_query.is_empty() {
                let latest = msgs.last().map(String::as_str).unwrap_or("");
                return Ok(truncate_chars(&latest.trim().replace(['\r', '\n'], " "), SESSION_SNIPPET_CHARS));
            }

            let mut best_msg: Option<&str> = None;
            let mut best_score = 0.0_f64;
            for msg in msgs {
                let lex = lexical_token_overlap_score(&msg.to_lowercase(), &q_lower, &q_tokens);
                if lex > best_score {
                    best_score = lex;
                    best_msg = Some(msg.as_str());
                }
            }
            if let Some(matched) = best_msg {
                return Ok(extract_snippet_window(matched, &q_lower, &q_tokens, SESSION_SNIPPET_CHARS));
            }

            if !local_q_vec.is_empty() {
                let mut best_sem_msg: Option<&str> = None;
                let mut best_sem_score = -1.0_f32;
                for msg in msgs {
                    let (msg_model, msg_vec) = embed_local_text_with_model(msg);
                    if msg_model != local_q_model {
                        continue;
                    }
                    let sim = cosine_similarity(&local_q_vec, &msg_vec);
                    if sim > best_sem_score {
                        best_sem_score = sim;
                        best_sem_msg = Some(msg.as_str());
                    }
                }
                if let Some(matched) = best_sem_msg {
                    return Ok(truncate_chars(&matched.trim().replace(['\r', '\n'], " "), SESSION_SNIPPET_CHARS));
                }
            }

            Ok(truncate_chars(&msgs[0].trim().replace(['\r', '\n'], " "), SESSION_SNIPPET_CHARS))
        };

        if trimmed_query.is_empty() && !has_valid_ext_vec {
            let picked: Vec<&SessionRow> = sessions.iter().take(safe_limit).collect();
            let contents = load_session_contents(&conn, picked.iter().map(|s| s.id.as_str()))?;
            drop(conn);
            let mut out = Vec::new();
            for s in picked {
                let snippet = pick_snippet(s, contents.get(&s.id).map(Vec::as_slice).unwrap_or(&[]))?;
                let score = (if s.pinned { 0.30 } else { 0.0 }) + recency_boost(s.updated_at_ms, now_ms, 0.50);
                out.push(OrdisSessionSearchHit {
                    session_id: s.id.clone(),
                    title: s.title.clone(),
                    updated_at_ms: s.updated_at_ms,
                    message_count: s.message_count,
                    snippet,
                    hybrid_score: (score * 10000.0).round() / 10000.0,
                    vector_score: 0.0,
                    match_source: "fallback".to_string(),
                });
            }
            return Ok(out);
        }

        // 1. Lexical ranking via FTS5 BM25 + LIKE fallback for short (<3 char) queries
        let mut lexical_ranks: HashMap<String, usize> = HashMap::new();
        if !trimmed_query.is_empty() {
            if let Some(fts_q) = build_fts5_or_query(trimmed_query) {
                let mut stmt = conn
                    .prepare(
                        "SELECT session_id
                         FROM ordis_sessions_fts
                         WHERE ordis_sessions_fts MATCH ?1
                           AND account_scope = ?2
                         ORDER BY bm25(ordis_sessions_fts) ASC
                         LIMIT 100",
                    )
                    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                if let Ok(rows) = stmt.query_map(params![fts_q, &safe_scope], |r| r.get::<_, String>(0)) {
                    let mut rank = 1usize;
                    for sid in rows.flatten() {
                        if valid_ids.contains(sid.as_str()) && !lexical_ranks.contains_key(&sid) {
                            lexical_ranks.insert(sid, rank);
                            rank += 1;
                        }
                    }
                };
            }
            if lexical_ranks.is_empty() || q_tokens.iter().any(|t| t.chars().count() < 3) {
                let mut token_stmt = conn
                    .prepare(
                        "SELECT s.id
                         FROM assistant_sessions s
                         WHERE s.account_scope = ?1
                           AND (
                               s.title LIKE ?2 ESCAPE '\\'
                               OR COALESCE(s.rolling_summary, '') LIKE ?2 ESCAPE '\\'
                               OR EXISTS (
                                   SELECT 1 FROM assistant_messages m
                                   WHERE m.session_id = s.id AND m.content LIKE ?2 ESCAPE '\\'
                               )
                           )
                         ORDER BY s.pinned DESC, s.updated_at_ms DESC
                         LIMIT 100",
                    )
                    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                let mut next_rank = lexical_ranks.len() + 1;
                let exact_pattern = escape_like_pattern(trimmed_query);
                if let Ok(rows) = token_stmt.query_map(params![&safe_scope, exact_pattern], |r| r.get::<_, String>(0)) {
                    for sid in rows.flatten() {
                        if valid_ids.contains(sid.as_str()) && !lexical_ranks.contains_key(&sid) {
                            lexical_ranks.insert(sid, next_rank);
                            next_rank += 1;
                        }
                    }
                }
                if q_tokens.len() > 1 {
                    let mut hit_counts: HashMap<String, (usize, usize)> = HashMap::new();
                    for tok in q_tokens.iter().take(8) {
                        let pat = escape_like_pattern(tok);
                        if let Ok(rows) = token_stmt.query_map(params![&safe_scope, pat], |r| r.get::<_, String>(0)) {
                            for (pos, sid) in rows.flatten().enumerate() {
                                if valid_ids.contains(sid.as_str()) {
                                    let entry = hit_counts.entry(sid).or_insert((0, pos));
                                    entry.0 += 1;
                                    entry.1 = entry.1.min(pos);
                                }
                            }
                        }
                    }
                    let mut ranked_multi: Vec<(String, usize, usize)> = hit_counts
                        .into_iter()
                        .map(|(sid, (cnt, first_pos))| (sid, cnt, first_pos))
                        .collect();
                    ranked_multi.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.2.cmp(&b.2)));
                    for (sid, _, _) in ranked_multi {
                        if !lexical_ranks.contains_key(&sid) {
                            lexical_ranks.insert(sid, next_rank);
                            next_rank += 1;
                        }
                    }
                }
            }
        }

        // 2. Dense vector similarity over ordis_session_vectors
        let mut active_vectors: HashMap<String, Vec<f32>> = HashMap::new();
        let mut active_query_vec: Option<Vec<f32>> = None;

        if let (Some(ext_vec), Some(ext_model)) = (query_vector, model_id.map(str::trim).filter(|m| valid_model_id(m))) {
            if validate_embedding_vector(ext_vec).is_ok() {
                let mut stmt = conn
                    .prepare(
                        "SELECT session_id, vector_blob
                         FROM ordis_session_vectors
                         WHERE account_scope = ?1 AND model_id = ?2 AND dim = ?3",
                    )
                    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                let rows = stmt
                    .query_map(params![&safe_scope, ext_model, ext_vec.len() as i64], |r| {
                        Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?))
                    })
                    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                for r in rows {
                    let (id, blob) = r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                    if valid_ids.contains(id.as_str()) {
                        let decoded = decode_f32_le(&blob);
                        if decoded.len() == ext_vec.len() {
                            active_vectors.insert(id, decoded);
                        }
                    }
                }
                if !active_vectors.is_empty() {
                    active_query_vec = Some(ext_vec.to_vec());
                }
            }
        }

        if active_query_vec.is_none() && !local_q_vec.is_empty() && l2_norm(&local_q_vec) > 1e-12 {
            let active_model = local_q_model;
            let mut stmt = conn
                .prepare(
                    "SELECT session_id, vector_blob
                     FROM ordis_session_vectors
                     WHERE account_scope = ?1 AND model_id = ?2 AND dim = ?3",
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            let rows = stmt
                .query_map(params![&safe_scope, active_model, LOCAL_EMBED_DIM as i64], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?))
                })
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            for r in rows {
                let (id, blob) = r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                if valid_ids.contains(id.as_str()) {
                    let decoded = decode_f32_le(&blob);
                    if decoded.len() == LOCAL_EMBED_DIM {
                        active_vectors.insert(id, decoded);
                    }
                }
            }
            active_query_vec = Some(local_q_vec.clone());
        }
        drop(conn);

        let mut vector_scores: HashMap<String, f64> = HashMap::new();
        let mut vec_ranked_pairs: Vec<(String, f64)> = Vec::new();
        if let Some(ref qv) = active_query_vec {
            for s in &sessions {
                let sim = active_vectors
                    .get(&s.id)
                    .map(|sv| f64::from(cosine_similarity(qv, sv)))
                    .unwrap_or(0.0);
                vector_scores.insert(s.id.clone(), sim);
                if sim >= VECTOR_MATCH_THRESHOLD {
                    vec_ranked_pairs.push((s.id.clone(), sim));
                }
            }
            vec_ranked_pairs.sort_by(|a, b| b.1.total_cmp(&a.1));
        }
        let mut vector_ranks: HashMap<String, usize> = HashMap::new();
        for (idx, (id, _)) in vec_ranked_pairs.into_iter().enumerate() {
            vector_ranks.insert(id, idx + 1);
        }

        let mut ranked: Vec<(&SessionRow, f64, f64, &'static str)> = Vec::new();
        for s in &sessions {
            let lex_rank = lexical_ranks.get(&s.id).copied();
            let vec_rank = vector_ranks.get(&s.id).copied();
            if lex_rank.is_none() && vec_rank.is_none() {
                continue;
            }
            let vec_score = vector_scores.get(&s.id).copied().unwrap_or(0.0);
            let rrf_norm = f64::from(rrf_fuse(lex_rank, vec_rank, RRF_K)) * f64::from(RRF_K);
            let hybrid_score = (rrf_norm
                + vec_score.max(0.0) * 0.65
                + if s.pinned { 0.08 } else { 0.0 }
                + recency_boost(s.updated_at_ms, now_ms, 0.08))
            .max(0.0);
            let match_source = match (lex_rank.is_some(), vec_rank.is_some()) {
                (true, true) => "hybrid",
                (false, true) => "vector",
                (true, false) => "lexical",
                (false, false) => "fallback",
            };
            ranked.push((s, hybrid_score, vec_score, match_source));
        }

        ranked.sort_by(|a, b| {
            b.1.total_cmp(&a.1)
                .then_with(|| b.2.total_cmp(&a.2))
                .then_with(|| b.0.updated_at_ms.cmp(&a.0.updated_at_ms))
        });
        ranked.truncate(safe_limit);

        let contents = {
            let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
            load_session_contents(&conn, ranked.iter().map(|r| r.0.id.as_str()))?
        };
        let mut out = Vec::with_capacity(ranked.len());
        for (s, hybrid_score, vec_score, match_source) in ranked {
            let snippet = pick_snippet(s, contents.get(&s.id).map(Vec::as_slice).unwrap_or(&[]))?;
            out.push(OrdisSessionSearchHit {
                session_id: s.id.clone(),
                title: s.title.clone(),
                updated_at_ms: s.updated_at_ms,
                message_count: s.message_count,
                snippet,
                hybrid_score: (hybrid_score * 10000.0).round() / 10000.0,
                vector_score: (vec_score * 10000.0).round() / 10000.0,
                match_source: match_source.to_string(),
            });
        }
        Ok(out)
    }

    pub fn episode_record(
        &self,
        scope: Option<&str>,
        input: &OrdisEpisodeInput,
    ) -> Result<bool, String> {
        if !valid_id(&input.id) {
            return Err(crate::i18n_error::code("ASSISTANT_EPISODE_ID_INVALID"));
        }
        let safe_title: String = input
            .title
            .trim()
            .replace(['\r', '\n'], " ")
            .chars()
            .take(MAX_TITLE_CHARS)
            .collect();
        let safe_summary: String = input
            .summary
            .trim()
            .replace(['\r', '\n'], " ")
            .chars()
            .take(MAX_EPISODE_SUMMARY_CHARS)
            .collect();
        if safe_title.is_empty() || safe_summary.is_empty() {
            return Err(crate::i18n_error::code("ASSISTANT_EPISODE_EMPTY"));
        }

        let safe_scope = sanitize_scope(scope);
        let safe_kind = sanitize_episode_kind(&input.kind);
        let safe_entities: Vec<String> = input
            .entities
            .iter()
            .map(|e| e.trim().replace(['\r', '\n'], " "))
            .filter(|e| !e.is_empty())
            .take(MAX_EPISODE_ENTITIES)
            .map(|e| e.chars().take(80).collect())
            .collect();
        let entities_json = serde_json::to_string(&safe_entities)
            .unwrap_or_else(|_| "[]".to_string());
        let safe_importance = input.importance.unwrap_or(3).clamp(1, 5);
        let created_at_ms = input.created_at_ms.unwrap_or(input.occurred_at_ms);

        let embed_text = episode_embedding_text(&safe_kind, &safe_title, &safe_summary, &safe_entities);
        let (active_model, vec) = embed_local_text_with_model(&embed_text);
        let vector_blob = encode_f32_le(&vec);

        let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        let tx = conn
            .unchecked_transaction()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        let existing_scope: Option<String> = tx
            .query_row(
                "SELECT account_scope FROM ordis_episodes WHERE id = ?1",
                params![input.id.trim()],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        if let Some(owner) = existing_scope {
            if owner != safe_scope {
                return Err(crate::i18n_error::code("ASSISTANT_EPISODE_CROSS_ACCOUNT_DENIED"));
            }
        }

        tx.execute(
            "INSERT INTO ordis_episodes (
                 id, account_scope, kind, title, summary, entities_json,
                 importance, occurred_at_ms, created_at_ms, vector_blob, vector_model
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
             ON CONFLICT(id) DO UPDATE SET
                 kind = excluded.kind,
                 title = excluded.title,
                 summary = excluded.summary,
                 entities_json = excluded.entities_json,
                 importance = excluded.importance,
                 occurred_at_ms = excluded.occurred_at_ms,
                 vector_blob = excluded.vector_blob,
                 vector_model = excluded.vector_model",
            params![
                input.id.trim(),
                &safe_scope,
                safe_kind,
                safe_title,
                safe_summary,
                entities_json,
                safe_importance,
                input.occurred_at_ms,
                created_at_ms,
                vector_blob,
                active_model,
            ],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;

        tx.execute(
            "DELETE FROM ordis_episodes
             WHERE account_scope = ?1
               AND id != ?3
               AND id NOT IN (
                   SELECT id FROM ordis_episodes
                   WHERE account_scope = ?1
                     AND id != ?3
                   ORDER BY occurred_at_ms DESC, created_at_ms DESC
                   LIMIT ?2
               )",
            params![
                &safe_scope,
                MAX_EPISODES_PER_SCOPE.saturating_sub(1),
                input.id.trim(),
            ],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        tx.commit()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;

        Ok(true)
    }

    pub fn episode_list(
        &self,
        scope: Option<&str>,
        limit: u32,
        since_ms: Option<i64>,
        kind: Option<&str>,
    ) -> Result<Vec<OrdisEpisodeRecord>, String> {
        let safe_scope = sanitize_scope(scope);
        let safe_limit = limit.clamp(1, 500) as i64;
        let kind_filter = kind
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(sanitize_episode_kind);

        let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        let mut stmt = conn
            .prepare(
                "SELECT id, account_scope, kind, title, summary, entities_json,
                        importance, occurred_at_ms, created_at_ms
                 FROM ordis_episodes
                 WHERE account_scope = ?1
                   AND (?2 IS NULL OR occurred_at_ms >= ?2)
                   AND (?3 IS NULL OR kind = ?3)
                 ORDER BY occurred_at_ms DESC, created_at_ms DESC
                 LIMIT ?4",
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        let rows = stmt
            .query_map(params![safe_scope, since_ms, kind_filter, safe_limit], map_episode_row)
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?);
        }
        Ok(out)
    }

    pub fn episode_search(
        &self,
        scope: Option<&str>,
        query: &str,
        limit: u32,
    ) -> Result<Vec<OrdisEpisodeSearchHit>, String> {
        let safe_scope = sanitize_scope(scope);
        let safe_limit = limit.clamp(1, 200) as usize;
        let trimmed_query = query.trim();
        let now_ms = current_unix_ms();

        let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        let rows: Vec<(OrdisEpisodeRecord, Option<Vec<u8>>, Option<String>)> = {
            let mut stmt = conn
                .prepare(
                    "SELECT id, account_scope, kind, title, summary, entities_json,
                            importance, occurred_at_ms, created_at_ms, vector_blob, vector_model
                     FROM ordis_episodes
                     WHERE account_scope = ?1
                     ORDER BY occurred_at_ms DESC, created_at_ms DESC
                     LIMIT ?2",
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            let mapped = stmt
                .query_map(params![&safe_scope, MAX_EPISODES_PER_SCOPE], |row| {
                    Ok((
                        map_episode_row(row)?,
                        row.get::<_, Option<Vec<u8>>>(9)?,
                        row.get::<_, Option<String>>(10)?,
                    ))
                })
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            let mut list = Vec::new();
            for r in mapped {
                list.push(r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?);
            }
            list
        };

        if rows.is_empty() {
            return Ok(Vec::new());
        }

        if trimmed_query.is_empty() {
            return Ok(rows
                .into_iter()
                .take(safe_limit)
                .map(|(episode, _, _)| {
                    let score = (episode.importance.clamp(1, 5) as f64) * 0.12
                        + recency_boost(episode.occurred_at_ms, now_ms, 0.40);
                    OrdisEpisodeSearchHit {
                        episode,
                        hybrid_score: (score * 10000.0).round() / 10000.0,
                        vector_score: 0.0,
                        match_source: "fallback".to_string(),
                    }
                })
                .collect());
        }

        let q_lower = trimmed_query.to_lowercase();
        let q_tokens = query_tokens_lower(trimmed_query);
        let (active_model, q_vec) = embed_local_text_with_model(trimmed_query);

        let mut lex_pairs: Vec<(usize, f64)> = Vec::new();
        let mut vec_pairs: Vec<(usize, f64)> = Vec::new();
        let mut vec_scores = vec![0.0_f64; rows.len()];

        for (idx, (ep, blob, row_model)) in rows.iter().enumerate() {
            let text = episode_embedding_text(&ep.kind, &ep.title, &ep.summary, &ep.entities);
            let lex = lexical_token_overlap_score(&text.to_lowercase(), &q_lower, &q_tokens);
            if lex > 0.0 {
                lex_pairs.push((idx, lex));
            }
            let stored_vec = if row_model.as_deref() == Some(active_model) {
                blob.as_deref()
                    .map(decode_f32_le)
                    .filter(|v| v.len() == LOCAL_EMBED_DIM)
            } else {
                None
            };
            let sim = if let Some(sv) = stored_vec {
                f64::from(cosine_similarity(&q_vec, &sv))
            } else {
                let (ep_model, ep_vec) = embed_local_text_with_model(&text);
                if ep_model == active_model {
                    f64::from(cosine_similarity(&q_vec, &ep_vec))
                } else {
                    0.0
                }
            };
            vec_scores[idx] = sim;
            if sim >= VECTOR_MATCH_THRESHOLD {
                vec_pairs.push((idx, sim));
            }
        }

        lex_pairs.sort_by(|a, b| b.1.total_cmp(&a.1));
        vec_pairs.sort_by(|a, b| b.1.total_cmp(&a.1));

        let mut lex_ranks: HashMap<usize, usize> = HashMap::new();
        for (rank_idx, (row_idx, _)) in lex_pairs.into_iter().enumerate() {
            lex_ranks.insert(row_idx, rank_idx + 1);
        }
        let mut vec_ranks: HashMap<usize, usize> = HashMap::new();
        for (rank_idx, (row_idx, _)) in vec_pairs.into_iter().enumerate() {
            vec_ranks.insert(row_idx, rank_idx + 1);
        }

        let mut hits: Vec<OrdisEpisodeSearchHit> = Vec::new();
        for (idx, (episode, _, _)) in rows.into_iter().enumerate() {
            let lex_rank = lex_ranks.get(&idx).copied();
            let vec_rank = vec_ranks.get(&idx).copied();
            if lex_rank.is_none() && vec_rank.is_none() {
                continue;
            }
            let vec_score = vec_scores[idx];
            let rrf_norm = f64::from(rrf_fuse(lex_rank, vec_rank, RRF_K)) * f64::from(RRF_K);
            let importance_boost = ((episode.importance.clamp(1, 5) - 3) as f64) * 0.06;
            let recency = recency_boost(episode.occurred_at_ms, now_ms, 0.12);
            let hybrid_score = (rrf_norm + vec_score.max(0.0) * 0.65 + importance_boost + recency).max(0.0);
            let match_source = match (lex_rank.is_some(), vec_rank.is_some()) {
                (true, true) => "hybrid",
                (false, true) => "vector",
                (true, false) => "lexical",
                (false, false) => "fallback",
            };
            hits.push(OrdisEpisodeSearchHit {
                episode,
                hybrid_score: (hybrid_score * 10000.0).round() / 10000.0,
                vector_score: (vec_score * 10000.0).round() / 10000.0,
                match_source: match_source.to_string(),
            });
        }

        hits.sort_by(|a, b| {
            b.hybrid_score
                .total_cmp(&a.hybrid_score)
                .then_with(|| b.vector_score.total_cmp(&a.vector_score))
                .then_with(|| b.episode.occurred_at_ms.cmp(&a.episode.occurred_at_ms))
        });
        hits.truncate(safe_limit);
        Ok(hits)
    }

    pub fn episode_clear(&self, scope: Option<&str>) -> Result<usize, String> {
        let safe_scope = sanitize_scope(scope);
        let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        let deleted = conn
            .execute(
                "DELETE FROM ordis_episodes WHERE account_scope = ?1",
                params![safe_scope],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        Ok(deleted)
    }

    pub fn emotion_get(&self, scope: Option<&str>) -> Result<Option<OrdisEmotionRecord>, String> {
        let safe_scope = sanitize_scope(scope);
        let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        conn.query_row(
            "SELECT account_scope, mood, valence, energy, affinity, total_turns, streak_days,
                    last_interaction_day, last_interaction_ms, glitch_intensity, updated_at_ms
             FROM ordis_emotion_state
             WHERE account_scope = ?1",
            params![safe_scope],
            |row| {
                Ok(OrdisEmotionRecord {
                    account_scope: row.get(0)?,
                    mood: row.get(1)?,
                    valence: row.get(2)?,
                    energy: row.get(3)?,
                    affinity: row.get(4)?,
                    total_turns: row.get(5)?,
                    streak_days: row.get(6)?,
                    last_interaction_day: row.get(7)?,
                    last_interaction_ms: row.get(8)?,
                    glitch_intensity: row.get(9)?,
                    updated_at_ms: row.get(10)?,
                })
            },
        )
        .optional()
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))
    }

    pub fn emotion_save(
        &self,
        scope: Option<&str>,
        input: &OrdisEmotionSaveInput,
    ) -> Result<OrdisEmotionRecord, String> {
        let safe_scope = sanitize_scope(scope);
        let safe_mood = sanitize_mood(&input.mood);
        let safe_valence = if input.valence.is_finite() {
            input.valence.clamp(-1.0, 1.0)
        } else {
            0.0
        };
        let safe_energy = if input.energy.is_finite() {
            input.energy.clamp(0.0, 1.0)
        } else {
            0.5
        };
        let safe_affinity = input.affinity.clamp(0, 1000);
        let safe_turns = input.total_turns.max(0);
        let safe_streak = input.streak_days.max(0);
        let safe_day = input
            .last_interaction_day
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(16).collect::<String>());
        let safe_glitch = sanitize_glitch_intensity(input.glitch_intensity.as_deref());

        let conn = self.db.lock().map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        conn.execute(
            "INSERT INTO ordis_emotion_state (
                 account_scope, mood, valence, energy, affinity, total_turns, streak_days,
                 last_interaction_day, last_interaction_ms, glitch_intensity, updated_at_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
             ON CONFLICT(account_scope) DO UPDATE SET
                 mood = excluded.mood,
                 valence = excluded.valence,
                 energy = excluded.energy,
                 affinity = excluded.affinity,
                 total_turns = excluded.total_turns,
                 streak_days = excluded.streak_days,
                 last_interaction_day = excluded.last_interaction_day,
                 last_interaction_ms = excluded.last_interaction_ms,
                 glitch_intensity = excluded.glitch_intensity,
                 updated_at_ms = excluded.updated_at_ms",
            params![
                safe_scope,
                safe_mood,
                safe_valence,
                safe_energy,
                safe_affinity,
                safe_turns,
                safe_streak,
                safe_day,
                input.last_interaction_ms,
                safe_glitch,
                input.updated_at_ms,
            ],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;

        Ok(OrdisEmotionRecord {
            account_scope: safe_scope,
            mood: safe_mood.to_string(),
            valence: safe_valence,
            energy: safe_energy,
            affinity: safe_affinity,
            total_turns: safe_turns,
            streak_days: safe_streak,
            last_interaction_day: safe_day,
            last_interaction_ms: input.last_interaction_ms,
            glitch_intensity: safe_glitch.to_string(),
            updated_at_ms: input.updated_at_ms,
        })
    }

    pub fn goal_list(
        &self,
        scope: Option<&str>,
        status: Option<&str>,
        limit: u32,
    ) -> Result<Vec<OrdisGoalRecord>, String> {
        let safe_scope = sanitize_scope(scope);
        let safe_limit = limit.clamp(1, MAX_GOALS_PER_SCOPE as u32) as i64;
        let status_filter = status
            .map(str::trim)
            .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("all"))
            .map(sanitize_goal_status);
        let conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        let mut stmt = conn
            .prepare(
                "SELECT id, account_scope, title, goal_type, target_json, status,
                        progress_summary, last_checked_ms, last_notified_ms,
                        created_at_ms, updated_at_ms
                 FROM ordis_goals
                 WHERE account_scope = ?1
                   AND (?2 IS NULL OR status = ?2)
                 ORDER BY CASE
                     WHEN status = 'active' THEN 0
                     WHEN status = 'paused' THEN 1
                     ELSE 2
                 END ASC,
                 updated_at_ms DESC,
                 created_at_ms DESC
                 LIMIT ?3",
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        let rows = stmt
            .query_map(params![safe_scope, status_filter, safe_limit], map_goal_row)
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?);
        }
        Ok(out)
    }

    pub fn goal_upsert(
        &self,
        scope: Option<&str>,
        input: &OrdisGoalUpsertInput,
    ) -> Result<OrdisGoalRecord, String> {
        if !valid_id(&input.id) {
            return Err(crate::i18n_error::code("ASSISTANT_GOAL_ID_INVALID"));
        }
        let safe_title = sanitize_title_optional(&input.title);
        if safe_title.is_empty() {
            return Err(crate::i18n_error::code("ASSISTANT_GOAL_EMPTY"));
        }
        let goal_id = input.id.trim().to_string();
        let safe_scope = sanitize_scope(scope);
        let safe_type = sanitize_goal_type(&input.goal_type);
        let safe_target_json = sanitize_goal_target_json(&input.target_json);
        let safe_status = sanitize_goal_status(&input.status);
        let safe_progress = sanitize_goal_progress(&input.progress_summary);
        let now_ms = current_unix_ms();
        let safe_last_checked_ms = input.last_checked_ms.max(0);
        let safe_last_notified_ms = input.last_notified_ms.max(0);
        let safe_updated_at_ms = if input.updated_at_ms > 0 {
            input.updated_at_ms
        } else {
            now_ms
        };

        let conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        let tx = conn
            .unchecked_transaction()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        let existing: Option<(String, i64)> = tx
            .query_row(
                "SELECT account_scope, created_at_ms FROM ordis_goals WHERE id = ?1",
                params![&goal_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        let safe_created_at_ms = if let Some((owner, existing_created)) = existing {
            if owner != safe_scope {
                return Err(crate::i18n_error::code("ASSISTANT_GOAL_CROSS_ACCOUNT_DENIED"));
            }
            if input.created_at_ms > 0 {
                input.created_at_ms
            } else {
                existing_created
            }
        } else if input.created_at_ms > 0 {
            input.created_at_ms
        } else {
            safe_updated_at_ms
        };

        tx.execute(
            "INSERT INTO ordis_goals (
                 id, account_scope, title, goal_type, target_json, status,
                 progress_summary, last_checked_ms, last_notified_ms,
                 created_at_ms, updated_at_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
             ON CONFLICT(id) DO UPDATE SET
                 title = excluded.title,
                 goal_type = excluded.goal_type,
                 target_json = excluded.target_json,
                 status = excluded.status,
                 progress_summary = excluded.progress_summary,
                 last_checked_ms = MAX(ordis_goals.last_checked_ms, excluded.last_checked_ms),
                 last_notified_ms = MAX(ordis_goals.last_notified_ms, excluded.last_notified_ms),
                 updated_at_ms = excluded.updated_at_ms",
            params![
                &goal_id,
                &safe_scope,
                &safe_title,
                safe_type,
                &safe_target_json,
                safe_status,
                &safe_progress,
                safe_last_checked_ms,
                safe_last_notified_ms,
                safe_created_at_ms,
                safe_updated_at_ms,
            ],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;

        tx.execute(
            "DELETE FROM ordis_goals
             WHERE account_scope = ?1
               AND id != ?3
               AND id NOT IN (
                   SELECT id FROM ordis_goals
                   WHERE account_scope = ?1
                     AND id != ?3
                   ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END ASC,
                            updated_at_ms DESC,
                            created_at_ms DESC
                   LIMIT ?2
               )",
            params![&safe_scope, MAX_GOALS_PER_SCOPE.saturating_sub(1), &goal_id],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;

        let persisted = tx
            .query_row(
                "SELECT id, account_scope, title, goal_type, target_json, status,
                        progress_summary, last_checked_ms, last_notified_ms,
                        created_at_ms, updated_at_ms
                 FROM ordis_goals
                 WHERE id = ?1 AND account_scope = ?2",
                params![&goal_id, &safe_scope],
                map_goal_row,
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        tx.commit()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;

        Ok(persisted)
    }

    pub fn goal_update_status(
        &self,
        scope: Option<&str>,
        id: &str,
        status: &str,
        progress_summary: Option<&str>,
        last_checked_ms: Option<i64>,
        last_notified_ms: Option<i64>,
    ) -> Result<bool, String> {
        if !valid_id(id) {
            return Err(crate::i18n_error::code("ASSISTANT_GOAL_ID_INVALID"));
        }
        let goal_id = id.trim();
        let safe_scope = sanitize_scope(scope);
        let safe_status = sanitize_goal_status(status);
        let safe_progress = progress_summary.map(sanitize_goal_progress);
        let safe_checked = last_checked_ms.map(|v| v.max(0));
        let safe_notified = last_notified_ms.map(|v| v.max(0));
        let now_ms = current_unix_ms();

        let conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        let existing_scope: Option<String> = conn
            .query_row(
                "SELECT account_scope FROM ordis_goals WHERE id = ?1",
                params![goal_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        let Some(owner) = existing_scope else {
            return Ok(false);
        };
        if owner != safe_scope {
            return Err(crate::i18n_error::code("ASSISTANT_GOAL_CROSS_ACCOUNT_DENIED"));
        }

        let changed = conn
            .execute(
                "UPDATE ordis_goals
                 SET status = ?1,
                     progress_summary = COALESCE(?2, progress_summary),
                     last_checked_ms = COALESCE(?3, last_checked_ms),
                     last_notified_ms = COALESCE(?4, last_notified_ms),
                     updated_at_ms = MAX(updated_at_ms, ?5)
                 WHERE id = ?6 AND account_scope = ?7",
                params![
                    safe_status,
                    safe_progress,
                    safe_checked,
                    safe_notified,
                    now_ms,
                    goal_id,
                    safe_scope,
                ],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        Ok(changed > 0)
    }

    pub fn goal_delete(&self, scope: Option<&str>, id: &str) -> Result<bool, String> {
        if !valid_id(id) {
            return Err(crate::i18n_error::code("ASSISTANT_GOAL_ID_INVALID"));
        }
        let safe_scope = sanitize_scope(scope);
        let conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        let changed = conn
            .execute(
                "DELETE FROM ordis_goals WHERE id = ?1 AND account_scope = ?2",
                params![id.trim(), safe_scope],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        Ok(changed > 0)
    }

    pub fn reembed_all_local_records(&self) -> Result<usize, String> {
        let mut conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        let tx = conn
            .transaction()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        let active_model = active_embed_model_id();

        tx.execute(
            "DELETE FROM ordis_memory_vectors
             WHERE model_id IN (?1, ?2, ?3)
               AND model_id != ?4",
            params![
                LEGACY_LOCAL_EMBED_MODEL_ID,
                LOCAL_EMBED_MODEL_ID,
                MULTILINGUAL_MODEL_ID,
                active_model,
            ],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;

        tx.execute(
            "DELETE FROM ordis_session_vectors
             WHERE model_id IN (?1, ?2, ?3)
               AND model_id != ?4",
            params![
                LEGACY_LOCAL_EMBED_MODEL_ID,
                LOCAL_EMBED_MODEL_ID,
                MULTILINGUAL_MODEL_ID,
                active_model,
            ],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;

        let memory_ids: Vec<String> = {
            let mut stmt = tx
                .prepare("SELECT id FROM ordis_memories")
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            let rows = stmt
                .query_map([], |r| r.get::<_, String>(0))
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            let mut ids = Vec::new();
            for r in rows {
                ids.push(
                    r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?,
                );
            }
            ids
        };
        for mem_id in &memory_ids {
            sync_memory_local_vector(&tx, mem_id)?;
        }

        let session_ids: Vec<String> = {
            let mut stmt = tx
                .prepare("SELECT id FROM assistant_sessions")
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            let rows = stmt
                .query_map([], |r| r.get::<_, String>(0))
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            let mut ids = Vec::new();
            for r in rows {
                ids.push(
                    r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?,
                );
            }
            ids
        };
        for sess_id in &session_ids {
            sync_session_local_vector(&tx, sess_id)?;
        }

        let episodes: Vec<(String, String, String, String, String)> = {
            let mut stmt = tx
                .prepare("SELECT id, kind, title, summary, entities_json FROM ordis_episodes")
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            let rows = stmt
                .query_map([], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
                })
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            let mut list = Vec::new();
            for r in rows {
                list.push(
                    r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?,
                );
            }
            list
        };
        for (ep_id, kind, title, summary, entities_json) in &episodes {
            let entities: Vec<String> = serde_json::from_str(entities_json).unwrap_or_default();
            let text = episode_embedding_text(kind, title, summary, &entities);
            let (ep_model, ep_vec) = embed_local_text_with_model(&text);
            let blob = encode_f32_le(&ep_vec);
            tx.execute(
                "UPDATE ordis_episodes SET vector_blob = ?1, vector_model = ?2 WHERE id = ?3",
                params![blob, ep_model, ep_id],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        }

        let style_reembedded = style_store::reembed_style_quotes(&tx, active_model)?;

        tx.commit()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        Ok(memory_ids.len() + episodes.len() + session_ids.len() + style_reembedded)
    }
}

fn sanitize_memory_category(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "preference" => "preference",
        "goal" => "goal",
        "playstyle" => "playstyle",
        "milestone" => "milestone",
        _ => "fact",
    }
}

fn sanitize_memory_type(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "episodic" => "episodic",
        "procedural" => "procedural",
        _ => "semantic",
    }
}

fn sanitize_episode_kind(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(32)
        .collect();
    if cleaned.is_empty() {
        "event".to_string()
    } else {
        cleaned
    }
}

fn sanitize_mood(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "happy" => "happy",
        "excited" => "excited",
        "concerned" => "concerned",
        "proud" => "proud",
        "glitched" => "glitched",
        "comforting" => "comforting",
        "sleepy" => "sleepy",
        _ => "idle",
    }
}

fn sanitize_glitch_intensity(raw: Option<&str>) -> &'static str {
    match raw.unwrap_or("classic").trim().to_ascii_lowercase().as_str() {
        "subtle" => "subtle",
        "off" => "off",
        _ => "classic",
    }
}

fn sanitize_goal_type(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "price_watch" => "price_watch",
        "farm_target" => "farm_target",
        "mastery_target" => "mastery_target",
        "craft_target" => "craft_target",
        _ => "custom",
    }
}

fn sanitize_goal_status(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "completed" => "completed",
        "paused" => "paused",
        "archived" => "archived",
        _ => "active",
    }
}

fn sanitize_goal_progress(raw: &str) -> String {
    raw.trim()
        .replace(['\r', '\n'], " ")
        .chars()
        .take(MAX_GOAL_PROGRESS_CHARS)
        .collect()
}

fn sanitize_goal_target_json(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_GOAL_TARGET_JSON_BYTES {
        return "{}".to_string();
    }
    if serde_json::from_str::<serde_json::Value>(trimmed).is_ok() {
        trimmed.to_string()
    } else {
        "{}".to_string()
    }
}

fn map_goal_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<OrdisGoalRecord> {
    Ok(OrdisGoalRecord {
        id: row.get(0)?,
        account_scope: row.get(1)?,
        title: row.get(2)?,
        goal_type: row.get(3)?,
        target_json: row.get(4)?,
        status: row.get(5)?,
        progress_summary: row.get(6)?,
        last_checked_ms: row.get(7)?,
        last_notified_ms: row.get(8)?,
        created_at_ms: row.get(9)?,
        updated_at_ms: row.get(10)?,
    })
}

fn map_memory_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<OrdisMemoryRecord> {
    let entities_raw: String = row.get::<_, Option<String>>(17)?.unwrap_or_default();
    let relations_raw: String = row.get::<_, Option<String>>(18)?.unwrap_or_default();
    let entities: Vec<String> = serde_json::from_str(&entities_raw).unwrap_or_default();
    let relations: Vec<MemoryRelationEdge> =
        serde_json::from_str(&relations_raw).unwrap_or_default();
    Ok(OrdisMemoryRecord {
        id: row.get(0)?,
        account_scope: row.get(1)?,
        category: row.get(2)?,
        content: row.get(3)?,
        importance: row.get(4)?,
        pinned: row.get::<_, i64>(5)? != 0,
        source: row.get(6)?,
        topic_key: row.get(7)?,
        confidence: row.get(8)?,
        seen_count: row.get(9)?,
        memory_type: row.get::<_, Option<String>>(10)?.unwrap_or_else(default_memory_type),
        valid_until_ms: row.get(11)?,
        superseded_by: row.get(12)?,
        recall_count: match row.get_ref(13)? {
            rusqlite::types::ValueRef::Integer(v) => v.clamp(0, MAX_RECALL_COUNT),
            rusqlite::types::ValueRef::Real(v) if v.is_finite() => {
                (v.clamp(0.0, MAX_RECALL_COUNT as f64)) as i64
            }
            _ => 0,
        },
        entities,
        relations,
        created_at_ms: row.get(14)?,
        updated_at_ms: row.get(15)?,
        last_used_at_ms: row.get(16)?,
    })
}

fn map_episode_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<OrdisEpisodeRecord> {
    let entities_json: String = row.get(5)?;
    let entities: Vec<String> = serde_json::from_str(&entities_json).unwrap_or_default();
    Ok(OrdisEpisodeRecord {
        id: row.get(0)?,
        account_scope: row.get(1)?,
        kind: row.get(2)?,
        title: row.get(3)?,
        summary: row.get(4)?,
        entities,
        importance: row.get(6)?,
        occurred_at_ms: row.get(7)?,
        created_at_ms: row.get(8)?,
    })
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
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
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
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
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
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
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
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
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
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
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
        let result = app
            .state::<AssistantSessionStore>()
            .upsert_turn(scope.as_deref(), &session, &messages);
        if result.is_ok() {
            let _ = app.emit(ASSISTANT_SESSIONS_UPDATED_EVENT, ());
        }
        result
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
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
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn assistant_session_rename(
    scope: Option<String>,
    session_id: String,
    title: String,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let result = app
            .state::<AssistantSessionStore>()
            .rename(scope.as_deref(), &session_id, &title);
        if matches!(result, Ok(true)) {
            let _ = app.emit(ASSISTANT_SESSIONS_UPDATED_EVENT, ());
        }
        result
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn assistant_session_pin(
    scope: Option<String>,
    session_id: String,
    pinned: bool,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let result = app
            .state::<AssistantSessionStore>()
            .set_pinned(scope.as_deref(), &session_id, pinned);
        if matches!(result, Ok(true)) {
            let _ = app.emit(ASSISTANT_SESSIONS_UPDATED_EVENT, ());
        }
        result
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn assistant_session_delete(
    scope: Option<String>,
    session_id: String,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let result = app
            .state::<AssistantSessionStore>()
            .delete(scope.as_deref(), &session_id);
        if matches!(result, Ok(true)) {
            let _ = app.emit(ASSISTANT_SESSIONS_UPDATED_EVENT, ());
        }
        result
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn assistant_session_truncate_from(
    scope: Option<String>,
    session_id: String,
    from_seq: i64,
    app: tauri::AppHandle,
) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let result = app.state::<AssistantSessionStore>().truncate_from(
            scope.as_deref(),
            &session_id,
            from_seq,
        );
        if result.is_ok() {
            let _ = app.emit(ASSISTANT_SESSIONS_UPDATED_EVENT, ());
        }
        result
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn assistant_memory_list(
    scope: Option<String>,
    limit: Option<u32>,
    query: Option<String>,
    app: tauri::AppHandle,
) -> Result<Vec<OrdisMemoryRecord>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("assistant_memory_list");
        app.state::<AssistantSessionStore>().memory_list(
            scope.as_deref(),
            limit.unwrap_or(100),
            query.as_deref(),
        )
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn assistant_memory_upsert(
    scope: Option<String>,
    memory: OrdisMemoryUpsertInput,
    app: tauri::AppHandle,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("assistant_memory_upsert");
        let result = app
            .state::<AssistantSessionStore>()
            .memory_upsert(scope.as_deref(), &memory);
        if result.is_ok() {
            let _ = app.emit(ORDIS_MEMORIES_UPDATED_EVENT, ());
        }
        result
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn assistant_memory_delete(
    scope: Option<String>,
    id: String,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("assistant_memory_delete");
        let result = app
            .state::<AssistantSessionStore>()
            .memory_delete(scope.as_deref(), &id);
        if matches!(result, Ok(true)) {
            let _ = app.emit(ORDIS_MEMORIES_UPDATED_EVENT, ());
        }
        result
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn assistant_memory_clear(
    scope: Option<String>,
    app: tauri::AppHandle,
) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("assistant_memory_clear");
        let result = app
            .state::<AssistantSessionStore>()
            .memory_clear(scope.as_deref());
        if result.is_ok() {
            let _ = app.emit(ORDIS_MEMORIES_UPDATED_EVENT, ());
        }
        result
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn assistant_memory_search_hybrid(
    scope: Option<String>,
    query: String,
    query_vector: Option<Vec<f32>>,
    model_id: Option<String>,
    limit: Option<u32>,
    include_expired: Option<bool>,
    touch_recalled: Option<bool>,
    app: tauri::AppHandle,
) -> Result<Vec<OrdisMemorySearchHit>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("assistant_memory_search_hybrid");
        app.state::<AssistantSessionStore>().memory_search_hybrid(
            scope.as_deref(),
            &query,
            query_vector.as_deref(),
            model_id.as_deref(),
            limit.unwrap_or(20),
            include_expired.unwrap_or(false),
            touch_recalled.unwrap_or(false),
        )
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn assistant_memory_touch(
    scope: Option<String>,
    ids: Vec<String>,
    now_ms: Option<i64>,
    app: tauri::AppHandle,
) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("assistant_memory_touch");
        app.state::<AssistantSessionStore>()
            .memory_touch(scope.as_deref(), &ids, now_ms)
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn assistant_memory_store_vector(
    scope: Option<String>,
    memory_id: String,
    model_id: String,
    vector: Vec<f32>,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("assistant_memory_store_vector");
        app.state::<AssistantSessionStore>().memory_store_vector(
            scope.as_deref(),
            &memory_id,
            &model_id,
            &vector,
        )
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn assistant_memory_supersede(
    scope: Option<String>,
    old_id: String,
    new_id: String,
    now_ms: Option<i64>,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("assistant_memory_supersede");
        let result = app.state::<AssistantSessionStore>().memory_supersede(
            scope.as_deref(),
            &old_id,
            &new_id,
            now_ms,
        );
        if matches!(result, Ok(true)) {
            let _ = app.emit(ORDIS_MEMORIES_UPDATED_EVENT, ());
        }
        result
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn assistant_session_search_hybrid(
    scope: Option<String>,
    query: String,
    query_vector: Option<Vec<f32>>,
    model_id: Option<String>,
    limit: Option<u32>,
    app: tauri::AppHandle,
) -> Result<Vec<OrdisSessionSearchHit>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("assistant_session_search_hybrid");
        app.state::<AssistantSessionStore>().session_search_hybrid(
            scope.as_deref(),
            &query,
            query_vector.as_deref(),
            model_id.as_deref(),
            limit.unwrap_or(10),
        )
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn assistant_episode_record(
    scope: Option<String>,
    episode: OrdisEpisodeInput,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("assistant_episode_record");
        app.state::<AssistantSessionStore>()
            .episode_record(scope.as_deref(), &episode)
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn assistant_episode_list(
    scope: Option<String>,
    limit: Option<u32>,
    since_ms: Option<i64>,
    kind: Option<String>,
    app: tauri::AppHandle,
) -> Result<Vec<OrdisEpisodeRecord>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("assistant_episode_list");
        app.state::<AssistantSessionStore>().episode_list(
            scope.as_deref(),
            limit.unwrap_or(50),
            since_ms,
            kind.as_deref(),
        )
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn assistant_episode_search(
    scope: Option<String>,
    query: String,
    limit: Option<u32>,
    app: tauri::AppHandle,
) -> Result<Vec<OrdisEpisodeSearchHit>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("assistant_episode_search");
        app.state::<AssistantSessionStore>().episode_search(
            scope.as_deref(),
            &query,
            limit.unwrap_or(10),
        )
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn assistant_episode_clear(
    scope: Option<String>,
    app: tauri::AppHandle,
) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("assistant_episode_clear");
        app.state::<AssistantSessionStore>()
            .episode_clear(scope.as_deref())
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn ordis_emotion_get(
    scope: Option<String>,
    app: tauri::AppHandle,
) -> Result<Option<OrdisEmotionRecord>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_emotion_get");
        app.state::<AssistantSessionStore>()
            .emotion_get(scope.as_deref())
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn ordis_emotion_save(
    scope: Option<String>,
    state: OrdisEmotionSaveInput,
    app: tauri::AppHandle,
) -> Result<OrdisEmotionRecord, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_emotion_save");
        let result = app
            .state::<AssistantSessionStore>()
            .emotion_save(scope.as_deref(), &state);
        if let Ok(ref saved) = result {
            let _ = app.emit(ORDIS_EMOTION_UPDATED_EVENT, saved);
        }
        result
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn assistant_goal_list(
    scope: Option<String>,
    status: Option<String>,
    limit: Option<u32>,
    app: tauri::AppHandle,
) -> Result<Vec<OrdisGoalRecord>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("assistant_goal_list");
        app.state::<AssistantSessionStore>().goal_list(
            scope.as_deref(),
            status.as_deref(),
            limit.unwrap_or(MAX_GOALS_PER_SCOPE as u32),
        )
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn assistant_goal_upsert(
    scope: Option<String>,
    goal: OrdisGoalUpsertInput,
    app: tauri::AppHandle,
) -> Result<OrdisGoalRecord, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("assistant_goal_upsert");
        let result = app
            .state::<AssistantSessionStore>()
            .goal_upsert(scope.as_deref(), &goal);
        if result.is_ok() {
            let _ = app.emit(ORDIS_GOALS_UPDATED_EVENT, ());
        }
        result
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn assistant_goal_update_status(
    scope: Option<String>,
    id: String,
    status: String,
    progress_summary: Option<String>,
    last_checked_ms: Option<i64>,
    last_notified_ms: Option<i64>,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("assistant_goal_update_status");
        let result = app.state::<AssistantSessionStore>().goal_update_status(
            scope.as_deref(),
            &id,
            &status,
            progress_summary.as_deref(),
            last_checked_ms,
            last_notified_ms,
        );
        if matches!(result, Ok(true)) {
            let _ = app.emit(ORDIS_GOALS_UPDATED_EVENT, ());
        }
        result
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn assistant_goal_delete(
    scope: Option<String>,
    id: String,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("assistant_goal_delete");
        let result = app
            .state::<AssistantSessionStore>()
            .goal_delete(scope.as_deref(), &id);
        if matches!(result, Ok(true)) {
            let _ = app.emit(ORDIS_GOALS_UPDATED_EVENT, ());
        }
        result
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

pub fn reembed_all_local_records(app: &tauri::AppHandle) -> Result<usize, String> {
    let updated = app
        .state::<AssistantSessionStore>()
        .reembed_all_local_records()?;
    let _ = app.emit(ORDIS_MEMORIES_UPDATED_EVENT, ());
    let _ = app.emit(ASSISTANT_SESSIONS_UPDATED_EVENT, ());
    Ok(updated)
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
        assert_eq!(hijack_err, "ERR::ASSISTANT_SESSION_CROSS_SESSION_DENIED");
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

    #[test]
    fn truncate_from_deletes_empty_ghost_session_and_respects_scope() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        let sess = SessionUpsertInput {
            id: "sess-ghost".into(),
            title: "首条重试会话".into(),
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
                    make_msg("g1", 1, "user", "你好"),
                    make_msg("g2", 2, "assistant", "你好，指挥官"),
                ],
            )
            .unwrap();

        // Cross-scope truncate must not touch acc-a's messages or session row.
        assert_eq!(store.truncate_from(Some("acc-b"), "sess-ghost", 1).unwrap(), 0);
        assert_eq!(
            store.load(Some("acc-a"), "sess-ghost").unwrap().unwrap().messages.len(),
            2
        );

        // Truncating all messages (from seq 1) removes both messages AND the empty ghost session row.
        assert_eq!(store.truncate_from(Some("acc-a"), "sess-ghost", 1).unwrap(), 2);
        assert!(store.load(Some("acc-a"), "sess-ghost").unwrap().is_none());
        assert!(store.list(Some("acc-a"), 20, None).unwrap().is_empty());
    }

    #[test]
    fn truncate_from_cross_account_keeps_owner_fts_and_vectors() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        let sess = SessionUpsertInput {
            id: "sess-empty-a".into(),
            title: "acc-a empty session".into(),
            pinned: Some(false),
            rolling_summary: None,
            summary_upto_seq: Some(0),
            created_at_ms: 1_000,
            updated_at_ms: 1_000,
        };
        store.upsert_turn(Some("acc-a"), &sess, &[]).unwrap();

        let index_counts = |store: &AssistantSessionStore| -> (i64, i64) {
            let conn = store.db.lock().unwrap();
            let fts: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM ordis_sessions_fts WHERE session_id = 'sess-empty-a' AND account_scope = 'acc-a'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            let vec: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM ordis_session_vectors WHERE session_id = 'sess-empty-a' AND account_scope = 'acc-a'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            (fts, vec)
        };
        let before = index_counts(&store);
        assert_eq!(before, (1, 1));

        assert_eq!(store.truncate_from(Some("acc-b"), "sess-empty-a", 0).unwrap(), 0);
        assert_eq!(index_counts(&store), before);
        assert_eq!(store.list(Some("acc-a"), 20, None).unwrap().len(), 1);
    }

    #[test]
    fn legacy_scope_migration_runs_once_per_scope() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        let full_scope = format!("acct-v1-{}", "a1b2c3d4".repeat(8));
        let legacy_scope = full_scope[..64].to_string();
        let insert_legacy = |id: &str| {
            let conn = store.db.lock().unwrap();
            conn.execute(
                "INSERT INTO assistant_sessions (id, account_scope, title, pinned, rolling_summary, summary_upto_seq, created_at_ms, updated_at_ms)
                 VALUES (?1, ?2, 'legacy', 0, NULL, 0, 1000, 1000)",
                params![id, legacy_scope],
            )
            .unwrap();
        };

        insert_legacy("sess-legacy-1");
        assert_eq!(store.list(Some(&full_scope), 20, None).unwrap().len(), 1);
        assert!(store.migrated_scopes.lock().unwrap().contains(&full_scope));

        insert_legacy("sess-legacy-2");
        let changes_before = store.db.lock().unwrap().total_changes();
        assert_eq!(store.list(Some(&full_scope), 20, None).unwrap().len(), 1);
        assert!(store.load(Some(&full_scope), "sess-legacy-2").unwrap().is_none());
        assert_eq!(store.db.lock().unwrap().total_changes(), changes_before);
        assert!(!store.migrated_scopes.lock().unwrap().contains("acc-short"));
        store.list(Some("acc-short"), 20, None).unwrap();
        assert!(!store.migrated_scopes.lock().unwrap().contains("acc-short"));
    }

    #[test]
    fn ordis_memories_and_emotion_round_trip_scope_isolation_and_pruning() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();

        store
            .memory_upsert(
                Some("acc-1"),
                &OrdisMemoryUpsertInput {
                    id: "mem-pinned".into(),
                    category: "preference".into(),
                    content: "指挥官喜欢用 Torid 紫卡清理钢铁防线".into(),
                    importance: Some(5),
                    pinned: Some(true),
                    source: Some("user".into()),
                    topic_key: Some("main_weapon".into()),
                    confidence: Some(0.95),
                    seen_count: Some(3),
                    memory_type: None,
                    valid_until_ms: None,
                    superseded_by: None,
                    recall_count: None,
                    created_at_ms: 100,
                    updated_at_ms: 100,
                    last_used_at_ms: Some(100),
                    ..Default::default()
                },
            )
            .unwrap();

        // Cross-account isolation
        assert!(store.memory_list(Some("acc-2"), 50, None).unwrap().is_empty());
        assert!(store
            .memory_upsert(
                Some("acc-2"),
                &OrdisMemoryUpsertInput {
                    id: "mem-pinned".into(),
                    category: "fact".into(),
                    content: "劫持测试".into(),
                    importance: Some(1),
                    pinned: Some(false),
                    source: None,
                    topic_key: None,
                    confidence: None,
                    seen_count: None,
                    memory_type: None,
                    valid_until_ms: None,
                    superseded_by: None,
                    recall_count: None,
                    created_at_ms: 200,
                    updated_at_ms: 200,
                    last_used_at_ms: None,
                    ..Default::default()
                },
            )
            .is_err());

        // Search and pruning cap at 200 unpinned + preserve pinned
        for idx in 0..205 {
            store
                .memory_upsert(
                    Some("acc-1"),
                    &OrdisMemoryUpsertInput {
                        id: format!("mem-auto-{idx:03}"),
                        category: "fact".into(),
                        content: format!("记录条目 #{idx}"),
                        importance: Some(2),
                        pinned: Some(false),
                        source: Some("agent".into()),
                        topic_key: None,
                        confidence: Some(0.75),
                        seen_count: Some(1),
                        memory_type: None,
                        valid_until_ms: None,
                        superseded_by: None,
                        recall_count: None,
                        created_at_ms: 1_000 + idx,
                        updated_at_ms: 1_000 + idx,
                        last_used_at_ms: None,
                        ..Default::default()
                    },
                )
                .unwrap();
        }
        let all_acc1 = store.memory_list(Some("acc-1"), 200, None).unwrap();
        assert_eq!(all_acc1.len(), 200);
        let pinned_row = all_acc1.iter().find(|m| m.id == "mem-pinned").unwrap();
        assert_eq!(pinned_row.topic_key.as_deref(), Some("main_weapon"));
        assert_eq!(pinned_row.confidence, Some(0.95));
        assert_eq!(pinned_row.seen_count, Some(3));
        let searched = store.memory_list(Some("acc-1"), 50, Some("Torid")).unwrap();
        assert_eq!(searched.len(), 1);
        let searched_by_topic = store.memory_list(Some("acc-1"), 50, Some("main_weapon")).unwrap();
        assert_eq!(searched_by_topic.len(), 1);
        assert!(store.memory_delete(Some("acc-1"), "mem-pinned").unwrap());
        assert!(store.memory_list(Some("acc-1"), 50, Some("Torid")).unwrap().is_empty());
        assert!(store.memory_clear(Some("acc-1")).unwrap() > 0);
        assert!(store.memory_list(Some("acc-1"), 50, None).unwrap().is_empty());

        // Emotion state persistence & clamping
        assert!(store.emotion_get(Some("acc-1")).unwrap().is_none());
        let saved = store
            .emotion_save(
                Some("acc-1"),
                &OrdisEmotionSaveInput {
                    mood: "proud".into(),
                    valence: 2.5,
                    energy: -0.2,
                    affinity: 1200,
                    total_turns: 42,
                    streak_days: 7,
                    last_interaction_day: Some("2026-12-04".into()),
                    last_interaction_ms: 1_700_000_000_000,
                    glitch_intensity: Some("subtle".into()),
                    updated_at_ms: 1_700_000_000_000,
                },
            )
            .unwrap();
        assert_eq!(saved.valence, 1.0);
        assert_eq!(saved.energy, 0.0);
        assert_eq!(saved.affinity, 1000);
        assert_eq!(saved.glitch_intensity, "subtle");
        let fetched = store.emotion_get(Some("acc-1")).unwrap().unwrap();
        assert_eq!(fetched.mood, "proud");
        assert_eq!(fetched.streak_days, 7);
        assert!(store.emotion_get(Some("acc-2")).unwrap().is_none());
    }

    fn make_memory_input(id: &str, category: &str, content: &str, ts: i64) -> OrdisMemoryUpsertInput {
        OrdisMemoryUpsertInput {
            id: id.into(),
            category: category.into(),
            content: content.into(),
            importance: Some(3),
            pinned: Some(false),
            source: Some("user".into()),
            topic_key: None,
            confidence: Some(0.9),
            seen_count: Some(1),
            memory_type: Some("semantic".into()),
            valid_until_ms: None,
            superseded_by: None,
            recall_count: None,
            created_at_ms: ts,
            updated_at_ms: ts,
            last_used_at_ms: Some(ts),
            ..Default::default()
        }
    }

    #[test]
    fn hybrid_memory_search_bilingual_paraphrase_touch_supersede_and_remote_vectors() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();

        let mut m_relic = make_memory_input("mem-relic", "goal", "周末准备开光辉核桃刷圣装部件", 10_000);
        m_relic.topic_key = Some("relic_plan".into());
        let m_crit = make_memory_input("mem-crit", "playstyle", "主武器习惯走双暴配卡输出流", 10_100);
        let m_rj = make_memory_input("mem-rj", "fact", "九重天航道星舰内源之力已满级", 10_200);

        store.memory_upsert(Some("acc-a"), &m_relic).unwrap();
        store.memory_upsert(Some("acc-a"), &m_crit).unwrap();
        store.memory_upsert(Some("acc-a"), &m_rj).unwrap();
        store
            .memory_upsert(
                Some("acc-b"),
                &make_memory_input("mem-b-relic", "goal", "acc-b relic farming goal", 10_300),
            )
            .unwrap();

        // Zero literal character overlap: "void fissure" retrieves Chinese "核桃" memory via dense vector
        let relic_hits = store
            .memory_search_hybrid(Some("acc-a"), "void fissure", None, None, 5, false, true)
            .unwrap();
        assert!(!relic_hits.is_empty());
        assert_eq!(relic_hits[0].record.id, "mem-relic");
        assert!(relic_hits[0].vector_score > 0.35);
        assert_eq!(relic_hits[0].match_source, "vector");
        assert_eq!(relic_hits[0].lexical_rank, None);
        assert_eq!(relic_hits[0].record.recall_count, 1);

        // Combined lexical (topic_key "relic_plan") + vector match yields "hybrid"
        let hybrid_hits = store
            .memory_search_hybrid(Some("acc-a"), "void fissure relic", None, None, 5, false, false)
            .unwrap();
        assert!(!hybrid_hits.is_empty());
        assert_eq!(hybrid_hits[0].record.id, "mem-relic");
        assert_eq!(hybrid_hits[0].match_source, "hybrid");
        assert_eq!(hybrid_hits[0].lexical_rank, Some(1));

        // Verify recall_count persisted in SQLite
        let listed = store.memory_list(Some("acc-a"), 20, None).unwrap();
        let persisted_relic = listed.iter().find(|m| m.id == "mem-relic").unwrap();
        assert_eq!(persisted_relic.recall_count, 1);

        // Explicit memory_touch increments recall_count and respects scope
        assert_eq!(
            store
                .memory_touch(Some("acc-a"), &["mem-relic".into(), "mem-b-relic".into()], Some(99_999))
                .unwrap(),
            1
        );
        let listed_after_touch = store.memory_list(Some("acc-a"), 20, None).unwrap();
        let touched = listed_after_touch.iter().find(|m| m.id == "mem-relic").unwrap();
        assert_eq!(touched.recall_count, 2);
        assert_eq!(touched.last_used_at_ms, 99_999);

        // Bilingual "crit build" retrieves "双暴配卡"
        let crit_hits = store
            .memory_search_hybrid(Some("acc-a"), "crit build", None, None, 5, false, false)
            .unwrap();
        assert!(!crit_hits.is_empty());
        assert_eq!(crit_hits[0].record.id, "mem-crit");
        assert!(crit_hits[0].vector_score > 0.35);

        // Remote vector storage enforces scope and validates vector
        assert!(store
            .memory_store_vector(Some("acc-b"), "mem-relic", "text-embedding-3-small", &[1.0, 0.0, 0.0, 0.0])
            .is_err());
        assert!(store
            .memory_store_vector(Some("acc-a"), "mem-relic", "text-embedding-3-small", &[])
            .is_err());
        assert!(store
            .memory_store_vector(Some("acc-a"), "mem-relic", "text-embedding-3-small", &[0.0, 1.0, 0.0, 0.0])
            .unwrap());
        assert!(store
            .memory_store_vector(Some("acc-a"), "mem-rj", "text-embedding-3-small", &[1.0, 0.0, 0.0, 0.0])
            .unwrap());

        let remote_hits = store
            .memory_search_hybrid(
                Some("acc-a"),
                "unrelated query",
                Some(&[1.0, 0.0, 0.0, 0.0]),
                Some("text-embedding-3-small"),
                5,
                false,
                false,
            )
            .unwrap();
        assert!(!remote_hits.is_empty());
        assert_eq!(remote_hits[0].record.id, "mem-rj");
        assert!((remote_hits[0].vector_score - 1.0).abs() < 1e-4);

        // Supersede excludes expired memory by default and exposes it with include_expired=true
        let mut m_relic_v2 = make_memory_input("mem-relic-v2", "goal", "改刷钢铁之路高波不砸核桃了", 20_000);
        m_relic_v2.memory_type = Some("procedural".into());
        store.memory_upsert(Some("acc-a"), &m_relic_v2).unwrap();

        assert!(store
            .memory_supersede(Some("acc-b"), "mem-relic", "mem-relic-v2", Some(1_000))
            .is_err());
        assert!(store
            .memory_supersede(Some("acc-a"), "mem-relic", "mem-relic-v2", Some(1_000))
            .unwrap());

        let active_only = store
            .memory_search_hybrid(Some("acc-a"), "void fissure relic", None, None, 10, false, false)
            .unwrap();
        assert!(!active_only.iter().any(|h| h.record.id == "mem-relic"));

        let with_expired = store
            .memory_search_hybrid(Some("acc-a"), "void fissure relic", None, None, 10, true, false)
            .unwrap();
        let old_hit = with_expired.iter().find(|h| h.record.id == "mem-relic").unwrap();
        assert_eq!(old_hit.record.valid_until_ms, Some(1_000));
        assert_eq!(old_hit.record.superseded_by.as_deref(), Some("mem-relic-v2"));
    }

    #[test]
    fn legacy_db_migration_and_local_vector_backfill_are_idempotent() {
        let dir = std::env::temp_dir().join(format!(
            "ordis-mem-migrate-test-{}",
            current_unix_ms()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("legacy.sqlite3");

        // Create legacy pre-migration DB without new columns or vector/episode tables
        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(
                "CREATE TABLE assistant_sessions (
                     id TEXT PRIMARY KEY,
                     account_scope TEXT NOT NULL,
                     title TEXT NOT NULL,
                     pinned INTEGER NOT NULL DEFAULT 0,
                     rolling_summary TEXT,
                     summary_upto_seq INTEGER NOT NULL DEFAULT 0,
                     created_at_ms INTEGER NOT NULL,
                     updated_at_ms INTEGER NOT NULL
                 );
                 CREATE TABLE assistant_messages (
                     id TEXT PRIMARY KEY,
                     session_id TEXT NOT NULL,
                     seq INTEGER NOT NULL,
                     role TEXT NOT NULL,
                     content TEXT NOT NULL,
                     reasoning TEXT,
                     error_json TEXT,
                     tools_json TEXT,
                     cards_json TEXT,
                     memory_json TEXT,
                     telemetry_json TEXT,
                     created_at_ms INTEGER NOT NULL
                 );
                 CREATE TABLE ordis_memories (
                     id TEXT PRIMARY KEY,
                     account_scope TEXT NOT NULL,
                     category TEXT NOT NULL,
                     content TEXT NOT NULL,
                     importance INTEGER NOT NULL DEFAULT 3,
                     pinned INTEGER NOT NULL DEFAULT 0,
                     source TEXT NOT NULL DEFAULT 'user',
                     created_at_ms INTEGER NOT NULL,
                     updated_at_ms INTEGER NOT NULL,
                     last_used_at_ms INTEGER NOT NULL
                 );
                 INSERT INTO assistant_sessions VALUES ('s-old', 'acc-mig', '旧对话', 0, NULL, 0, 1000, 1000);
                 INSERT INTO assistant_messages (id, session_id, seq, role, content, created_at_ms)
                     VALUES ('m-old', 's-old', 1, 'user', '我想攒白金倒卖紫卡', 1001);
                 INSERT INTO ordis_memories VALUES ('mem-old', 'acc-mig', 'goal', '刷阿耶换光辉核桃', 4, 0, 'user', 1000, 1000, 1000);",
            )
            .unwrap();
        }

        // Opening twice must migrate + backfill cleanly and idempotently
        let store1 = AssistantSessionStore::open(&db_path).unwrap();
        drop(store1);
        let store2 = AssistantSessionStore::open(&db_path).unwrap();

        let mem_hits = store2
            .memory_search_hybrid(Some("acc-mig"), "relic resurgence", None, None, 5, false, false)
            .unwrap();
        assert_eq!(mem_hits.len(), 1);
        assert_eq!(mem_hits[0].record.id, "mem-old");
        assert_eq!(mem_hits[0].record.memory_type, "semantic");
        assert_eq!(mem_hits[0].record.recall_count, 0);

        let sess_hits = store2
            .session_search_hybrid(Some("acc-mig"), "platinum riven trade", None, None, 5)
            .unwrap();
        assert_eq!(sess_hits.len(), 1);
        assert_eq!(sess_hits[0].session_id, "s-old");
        assert!(sess_hits[0].snippet.contains("白金"));

        drop(store2);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn hybrid_session_search_extracts_message_snippet_and_syncs_on_delete() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();

        let long_prefix = "这是一段很长的背景寒暄内容，用来测试摘要窗口提取逻辑是否会精确定位到匹配片段而不是只截断标题。".repeat(3);
        let msg_body = format!("{long_prefix} 重点建议：托里德灵化在钢铁生存里优先走病毒切割配卡搭配暴击词条。");

        store
            .upsert_turn(
                Some("acc-s"),
                &SessionUpsertInput {
                    id: "sess-build".into(),
                    title: "随便聊聊".into(),
                    pinned: Some(false),
                    rolling_summary: None,
                    summary_upto_seq: Some(0),
                    created_at_ms: 1_000,
                    updated_at_ms: 2_000,
                },
                &[
                    make_msg("m1", 1, "user", "帮我看下配卡思路"),
                    make_msg("m2", 2, "assistant", &msg_body),
                ],
            )
            .unwrap();

        let hits = store
            .session_search_hybrid(Some("acc-s"), "病毒切割", None, None, 5)
            .unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].session_id, "sess-build");
        assert_eq!(hits[0].message_count, 2);
        assert!(hits[0].snippet.contains("病毒切割"), "snippet was: {}", hits[0].snippet);
        assert!(hits[0].snippet.chars().count() <= SESSION_SNIPPET_CHARS + 6);

        // Zero-overlap English query still finds the Chinese session via vector search
        let sem_hits = store
            .session_search_hybrid(Some("acc-s"), "steel path viral slash crit build", None, None, 5)
            .unwrap();
        assert_eq!(sem_hits.len(), 1);
        assert_eq!(sem_hits[0].session_id, "sess-build");
        assert!(sem_hits[0].vector_score > 0.35);

        assert!(store.delete(Some("acc-s"), "sess-build").unwrap());
        assert!(store
            .session_search_hybrid(Some("acc-s"), "病毒切割", None, None, 5)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn episodes_round_trip_scope_isolation_search_and_500_cap() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();

        assert!(store
            .episode_record(
                Some("acc-e1"),
                &OrdisEpisodeInput {
                    id: "ep-1".into(),
                    kind: "trade_milestone".into(),
                    title: "大单出货极品紫卡".into(),
                    summary: "在集市以 1200 白金成功卖出托里德双暴紫卡".into(),
                    entities: vec!["Torid".into(), "Riven".into()],
                    importance: Some(5),
                    occurred_at_ms: 50_000,
                    created_at_ms: Some(50_000),
                },
            )
            .unwrap());

        // Cross-account overwrite denied
        assert!(store
            .episode_record(
                Some("acc-e2"),
                &OrdisEpisodeInput {
                    id: "ep-1".into(),
                    kind: "hijack".into(),
                    title: "bad".into(),
                    summary: "bad".into(),
                    entities: vec![],
                    importance: Some(1),
                    occurred_at_ms: 60_000,
                    created_at_ms: None,
                },
            )
            .is_err());

        // Semantic episode search with zero overlap
        let ep_hits = store
            .episode_search(Some("acc-e1"), "platinum market riven sale", 5)
            .unwrap();
        assert_eq!(ep_hits.len(), 1);
        assert_eq!(ep_hits[0].episode.id, "ep-1");
        assert_eq!(ep_hits[0].episode.entities, vec!["Torid", "Riven"]);
        assert!(ep_hits[0].vector_score > 0.35);

        // List with since_ms and kind filters
        assert_eq!(
            store
                .episode_list(Some("acc-e1"), 20, Some(40_000), Some("trade_milestone"))
                .unwrap()
                .len(),
            1
        );
        assert!(store
            .episode_list(Some("acc-e1"), 20, Some(60_000), None)
            .unwrap()
            .is_empty());

        // Cap at 500 newest episodes per scope
        for idx in 0..515i64 {
            store
                .episode_record(
                    Some("acc-cap"),
                    &OrdisEpisodeInput {
                        id: format!("ep-cap-{idx:04}"),
                        kind: "turn".into(),
                        title: format!("事件 #{idx}"),
                        summary: format!("第 {idx} 次常规记录"),
                        entities: vec![],
                        importance: Some(2),
                        occurred_at_ms: 100_000 + idx,
                        created_at_ms: Some(100_000 + idx),
                    },
                )
                .unwrap();
        }
        let capped = store.episode_list(Some("acc-cap"), 500, None, None).unwrap();
        assert_eq!(capped.len(), 500);
        assert_eq!(capped[0].id, "ep-cap-0514");
        assert_eq!(capped[499].id, "ep-cap-0015");

        assert_eq!(store.episode_clear(Some("acc-cap")).unwrap(), 500);
        assert!(store.episode_list(Some("acc-cap"), 50, None, None).unwrap().is_empty());
        // Other scope untouched
        assert_eq!(store.episode_list(Some("acc-e1"), 50, None, None).unwrap().len(), 1);
    }

    #[test]
    fn goals_round_trip_validation_scope_isolation_and_60_cap() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();

        // Validation errors use exact i18n codes
        assert_eq!(
            store
                .goal_upsert(
                    Some("acc-g1"),
                    &OrdisGoalUpsertInput {
                        id: "bad id with spaces".into(),
                        title: "Valid".into(),
                        ..Default::default()
                    },
                )
                .unwrap_err(),
            crate::i18n_error::code("ASSISTANT_GOAL_ID_INVALID")
        );
        assert_eq!(
            store
                .goal_upsert(
                    Some("acc-g1"),
                    &OrdisGoalUpsertInput {
                        id: "goal-empty".into(),
                        title: "   \n ".into(),
                        ..Default::default()
                    },
                )
                .unwrap_err(),
            crate::i18n_error::code("ASSISTANT_GOAL_EMPTY")
        );

        // Minimal camelCase JSON deserializes cleanly with defaults
        let parsed_input: OrdisGoalUpsertInput = serde_json::from_str(
            r#"{"id":"goal-1","title":"Rhino Prime 降价提醒","goalType":"price_watch","targetJson":"{\"itemSlug\":\"rhino_prime_set\",\"maxPlat\":120}","progressSummary":null}"#,
        )
        .unwrap();
        let saved = store.goal_upsert(Some("acc-g1"), &parsed_input).unwrap();
        assert_eq!(saved.id, "goal-1");
        assert_eq!(saved.account_scope, "acc-g1");
        assert_eq!(saved.goal_type, "price_watch");
        assert_eq!(saved.status, "active");
        assert!(saved.created_at_ms > 0);
        assert!(saved.updated_at_ms > 0);

        // Cross-account upsert & update_status denied
        assert_eq!(
            store
                .goal_upsert(
                    Some("acc-g2"),
                    &OrdisGoalUpsertInput {
                        id: "goal-1".into(),
                        title: "Hijack".into(),
                        ..Default::default()
                    },
                )
                .unwrap_err(),
            crate::i18n_error::code("ASSISTANT_GOAL_CROSS_ACCOUNT_DENIED")
        );
        assert_eq!(
            store
                .goal_update_status(Some("acc-g2"), "goal-1", "completed", None, None, None)
                .unwrap_err(),
            crate::i18n_error::code("ASSISTANT_GOAL_CROSS_ACCOUNT_DENIED")
        );
        // Cross-account delete leaves owner's row untouched
        assert!(!store.goal_delete(Some("acc-g2"), "goal-1").unwrap());

        // Update status & metadata
        assert!(store
            .goal_update_status(
                Some("acc-g1"),
                "goal-1",
                "paused",
                Some("当前最低 135p"),
                Some(50_000),
                Some(50_500),
            )
            .unwrap());
        let paused = store.goal_list(Some("acc-g1"), Some("paused"), 60).unwrap();
        assert_eq!(paused.len(), 1);
        assert_eq!(paused[0].progress_summary, "当前最低 135p");
        assert_eq!(paused[0].last_checked_ms, 50_000);
        assert_eq!(paused[0].last_notified_ms, 50_500);
        assert!(store.goal_list(Some("acc-g1"), Some("active"), 60).unwrap().is_empty());
        assert!(!store
            .goal_update_status(Some("acc-g1"), "goal-missing", "completed", None, None, None)
            .unwrap());

        // Cap at 60 goals per scope
        for idx in 0..65i64 {
            store
                .goal_upsert(
                    Some("acc-cap"),
                    &OrdisGoalUpsertInput {
                        id: format!("g-cap-{idx:03}"),
                        title: format!("目标 #{idx}"),
                        goal_type: "farm_target".into(),
                        target_json: "{}".into(),
                        status: "active".into(),
                        progress_summary: String::new(),
                        last_checked_ms: 0,
                        last_notified_ms: 0,
                        created_at_ms: 10_000 + idx,
                        updated_at_ms: 10_000 + idx,
                    },
                )
                .unwrap();
        }
        let capped = store.goal_list(Some("acc-cap"), None, 100).unwrap();
        assert_eq!(capped.len(), 60);
        assert_eq!(capped[0].id, "g-cap-064");
        assert_eq!(capped[59].id, "g-cap-005");

        assert!(store.goal_delete(Some("acc-g1"), "goal-1").unwrap());
        assert!(store.goal_list(Some("acc-g1"), None, 60).unwrap().is_empty());
    }

    #[test]
    fn reembed_all_local_records_migrates_local_models_and_preserves_remote_vectors() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        store
            .memory_upsert(
                Some("acc-re"),
                &OrdisMemoryUpsertInput {
                    id: "mem-life-1".into(),
                    category: "fact".into(),
                    content: "期末考挂科了心情很差".into(),
                    importance: Some(4),
                    pinned: Some(false),
                    source: Some("user".into()),
                    topic_key: Some("exam_mood".into()),
                    confidence: Some(0.9),
                    seen_count: Some(1),
                    memory_type: None,
                    valid_until_ms: None,
                    superseded_by: None,
                    recall_count: None,
                    created_at_ms: 1_000,
                    updated_at_ms: 1_000,
                    last_used_at_ms: Some(1_000),
                    ..Default::default()
                },
            )
            .unwrap();

        let mut remote_vec = vec![0.0_f32; 8];
        remote_vec[0] = 0.6;
        remote_vec[1] = 0.8;
        assert!(store
            .memory_store_vector(Some("acc-re"), "mem-life-1", "text-embedding-3-small", &remote_vec)
            .unwrap());

        store
            .episode_record(
                Some("acc-re"),
                &OrdisEpisodeInput {
                    id: "ep-life-1".into(),
                    kind: "chat".into(),
                    title: "备考夜聊".into(),
                    summary: "最近学业压力好大".into(),
                    entities: vec!["期末考".into()],
                    importance: Some(4),
                    occurred_at_ms: 2_000,
                    created_at_ms: Some(2_000),
                },
            )
            .unwrap();

        // Companion query retrieves both memory and episode under local-hybrid-v2
        let mem_hits = store
            .memory_search_hybrid(Some("acc-re"), "最近学业压力好大", None, None, 5, false, false)
            .unwrap();
        assert_eq!(mem_hits.len(), 1);
        assert!(mem_hits[0].vector_score >= 0.35);

        let ep_hits = store
            .episode_search(Some("acc-re"), "期末考挂科了心情很差", 5)
            .unwrap();
        assert_eq!(ep_hits.len(), 1);
        assert!(ep_hits[0].vector_score >= 0.35);

        // Install synthetic neural model and verify reembed_all_local_records switches model_id
        let mut row0 = [0.0_f32; LOCAL_EMBED_DIM];
        let mut row1 = [0.0_f32; LOCAL_EMBED_DIM];
        let mut row2 = [0.0_f32; LOCAL_EMBED_DIM];
        row0[0] = 1.0;
        row1[3] = 1.0;
        row2[3] = 0.95;
        row2[4] = 0.31;
        let mut raw_data = Vec::new();
        for r in [&row0, &row1, &row2] {
            for &v in r {
                raw_data.extend_from_slice(&v.to_le_bytes());
            }
        }
        let header = serde_json::to_vec(&serde_json::json!({
            "embeddings": {
                "dtype": "F32",
                "shape": [3, LOCAL_EMBED_DIM],
                "data_offsets": [0, raw_data.len()],
            }
        }))
        .unwrap();
        let mut st_bytes = Vec::new();
        st_bytes.extend_from_slice(&(header.len() as u64).to_le_bytes());
        st_bytes.extend_from_slice(&header);
        st_bytes.extend_from_slice(&raw_data);

        let tok_bytes = serde_json::to_vec(&serde_json::json!({
            "model": {
                "type": "Unigram",
                "unk_id": 0,
                "vocab": [
                    ["<unk>", 0.0],
                    ["期末", -1.0],
                    ["学业", -1.0]
                ]
            }
        }))
        .unwrap();

        {
            let _guard =
                crate::semantic_embed::install_test_neural_model_guard(&st_bytes, &tok_bytes)
                    .unwrap();
            assert_eq!(active_embed_model_id(), MULTILINGUAL_MODEL_ID);
            let count = store.reembed_all_local_records().unwrap();
            assert_eq!(count, 2);

            let conn = store.db.lock().unwrap();
            let models: Vec<String> = conn
                .prepare("SELECT model_id FROM ordis_memory_vectors WHERE memory_id = 'mem-life-1' ORDER BY model_id")
                .unwrap()
                .query_map([], |r| r.get(0))
                .unwrap()
                .filter_map(Result::ok)
                .collect();
            assert_eq!(models, vec![MULTILINGUAL_MODEL_ID.to_string(), "text-embedding-3-small".to_string()]);
            let ep_model: String = conn
                .query_row("SELECT vector_model FROM ordis_episodes WHERE id = 'ep-life-1'", [], |r| r.get(0))
                .unwrap();
            assert_eq!(ep_model, MULTILINGUAL_MODEL_ID);
        }

        // Unloading neural model and re-embedding switches back to local-hybrid-v2 and preserves remote vector
        assert_eq!(active_embed_model_id(), LOCAL_EMBED_MODEL_ID);
        assert_eq!(store.reembed_all_local_records().unwrap(), 2);
        let conn = store.db.lock().unwrap();
        let models_after: Vec<String> = conn
            .prepare("SELECT model_id FROM ordis_memory_vectors WHERE memory_id = 'mem-life-1' ORDER BY model_id")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .filter_map(Result::ok)
            .collect();
        assert_eq!(models_after, vec![LOCAL_EMBED_MODEL_ID.to_string(), "text-embedding-3-small".to_string()]);
    }

    #[test]
    fn entity_relation_graph_expands_one_hop_associative_memory_recall() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        store
            .memory_upsert(
                Some("acc-graph"),
                &OrdisMemoryUpsertInput {
                    id: "mem-wisp".into(),
                    category: "playstyle".into(),
                    content: "Wisp Prime is configured for Eidolon hunts withSquadMateAlpha".into(),
                    entities: Some(vec!["Wisp Prime".into(), "SquadMateAlpha".into()]),
                    relations: Some(vec![MemoryRelationEdge {
                        source: "Wisp Prime".into(),
                        relation: "squad_partner".into(),
                        target: "SquadMateAlpha".into(),
                    }]),
                    created_at_ms: 1000,
                    updated_at_ms: 1000,
                    ..Default::default()
                },
            )
            .unwrap();
        store
            .memory_upsert(
                Some("acc-graph"),
                &OrdisMemoryUpsertInput {
                    id: "mem-partner-pref".into(),
                    category: "fact".into(),
                    content: "SquadMateAlpha always brings Volt shields and Zenith".into(),
                    entities: Some(vec!["SquadMateAlpha".into(), "Volt".into()]),
                    relations: Some(vec![MemoryRelationEdge {
                        source: "SquadMateAlpha".into(),
                        relation: "plays_frame".into(),
                        target: "Volt".into(),
                    }]),
                    created_at_ms: 1100,
                    updated_at_ms: 1100,
                    ..Default::default()
                },
            )
            .unwrap();

        let hits = store
            .memory_search_hybrid(Some("acc-graph"), "Wisp Prime", None, None, 5, false, false)
            .unwrap();
        let ids: Vec<&str> = hits.iter().map(|h| h.record.id.as_str()).collect();
        assert!(ids.contains(&"mem-wisp"));
        assert!(
            ids.contains(&"mem-partner-pref"),
            "1-hop entity relation should recall partner memory: {ids:?}"
        );
    }

    #[test]
    fn core_slot_memory_upsert_deduplicates_per_account_scope_in_sqlite() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();

        store
            .memory_upsert(
                Some("acc-1"),
                &OrdisMemoryUpsertInput {
                    id: "mem-core-persona-1".into(),
                    category: "preference".into(),
                    content: "Keep replies concise and tactical".into(),
                    importance: Some(5),
                    pinned: Some(true),
                    source: Some("agent".into()),
                    topic_key: Some("core:persona".into()),
                    recall_count: Some(4),
                    created_at_ms: 1000,
                    updated_at_ms: 1000,
                    ..Default::default()
                },
            )
            .unwrap();

        // Separate account's core:persona must remain isolated.
        store
            .memory_upsert(
                Some("acc-2"),
                &OrdisMemoryUpsertInput {
                    id: "mem-core-persona-acc2".into(),
                    category: "preference".into(),
                    content: "Playful cephalon banter".into(),
                    importance: Some(5),
                    pinned: Some(true),
                    source: Some("agent".into()),
                    topic_key: Some("core:persona".into()),
                    created_at_ms: 1100,
                    updated_at_ms: 1100,
                    ..Default::default()
                },
            )
            .unwrap();

        // Upsert the same core:persona slot with a new id.
        store
            .memory_upsert(
                Some("acc-1"),
                &OrdisMemoryUpsertInput {
                    id: "mem-core-persona-2".into(),
                    category: "preference".into(),
                    content: "Prefer concise bullet points with math".into(),
                    importance: Some(5),
                    pinned: Some(true),
                    source: Some("agent".into()),
                    topic_key: Some("core:persona".into()),
                    recall_count: Some(1),
                    created_at_ms: 2000,
                    updated_at_ms: 2000,
                    ..Default::default()
                },
            )
            .unwrap();

        // Content marker [core:operator_bond] without explicit topic_key must infer and deduplicate too.
        store
            .memory_upsert(
                Some("acc-1"),
                &OrdisMemoryUpsertInput {
                    id: "mem-core-bond-1".into(),
                    category: "milestone".into(),
                    content: "[core:operator_bond] Early orbiter rapport".into(),
                    importance: Some(5),
                    pinned: Some(true),
                    topic_key: None,
                    created_at_ms: 1500,
                    updated_at_ms: 1500,
                    ..Default::default()
                },
            )
            .unwrap();
        store
            .memory_upsert(
                Some("acc-1"),
                &OrdisMemoryUpsertInput {
                    id: "mem-core-bond-2".into(),
                    category: "milestone".into(),
                    content: "Long-time trusted co-pilot".into(),
                    importance: Some(5),
                    pinned: Some(true),
                    topic_key: Some("core:operator_bond".into()),
                    created_at_ms: 2500,
                    updated_at_ms: 2500,
                    ..Default::default()
                },
            )
            .unwrap();

        let acc1 = store.memory_list(Some("acc-1"), 50, None).unwrap();
        let active_persona_rows: Vec<&OrdisMemoryRecord> = acc1
            .iter()
            .filter(|m| {
                m.topic_key.as_deref() == Some("core:persona")
                    && m.valid_until_ms.is_none()
                    && m.superseded_by.is_none()
            })
            .collect();
        assert_eq!(active_persona_rows.len(), 1);
        assert_eq!(active_persona_rows[0].id, "mem-core-persona-2");
        assert_eq!(active_persona_rows[0].created_at_ms, 1000);
        assert_eq!(active_persona_rows[0].recall_count, 4);

        let old_persona = acc1.iter().find(|m| m.id == "mem-core-persona-1").unwrap();
        assert_eq!(
            old_persona.superseded_by.as_deref(),
            Some("mem-core-persona-2")
        );
        assert_eq!(old_persona.valid_until_ms, Some(2000));

        let active_bond_rows: Vec<&OrdisMemoryRecord> = acc1
            .iter()
            .filter(|m| {
                m.topic_key.as_deref() == Some("core:operator_bond")
                    && m.valid_until_ms.is_none()
                    && m.superseded_by.is_none()
            })
            .collect();
        assert_eq!(active_bond_rows.len(), 1);
        assert_eq!(active_bond_rows[0].id, "mem-core-bond-2");
        assert_eq!(active_bond_rows[0].created_at_ms, 1500);

        // Superseded core rows remain excluded from active search while preserving supersede history.
        let active_hits = store
            .memory_search_hybrid(Some("acc-1"), "concise tactical", None, None, 10, false, false)
            .unwrap();
        assert!(!active_hits.iter().any(|h| h.record.id == "mem-core-persona-1"));
        assert!(store
            .memory_supersede(Some("acc-1"), "mem-core-persona-1", "mem-core-persona-2", Some(2600))
            .unwrap());

        let acc2 = store.memory_list(Some("acc-2"), 50, None).unwrap();
        assert_eq!(acc2.len(), 1);
        assert_eq!(acc2[0].id, "mem-core-persona-acc2");
    }

    #[test]
    fn infer_core_slot_handles_multibyte_utf8_bracket_tags_without_panic() {
        assert_eq!(infer_core_slot_from_content("[偏好] 喜欢近战"), None);
        assert_eq!(infer_core_slot_from_content("[核心偏好] 常用战甲"), None);
        assert_eq!(infer_core_slot_from_content("[喜欢] 测试"), None);
        assert_eq!(
            infer_core_slot_from_content("[CORE:persona] 简洁回复"),
            Some("core:persona".to_string())
        );

        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        store
            .memory_upsert(
                Some("acc-utf8"),
                &OrdisMemoryUpsertInput {
                    id: "mem-zh-tag".into(),
                    category: "preference".into(),
                    content: "[偏好] 喜欢近战".into(),
                    created_at_ms: 1000,
                    updated_at_ms: 1000,
                    ..Default::default()
                },
            )
            .unwrap();
        let rows = store.memory_list(Some("acc-utf8"), 10, None).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].topic_key, None);
        assert_eq!(rows[0].content, "[偏好] 喜欢近战");
    }

    #[test]
    fn with_paused_connection_reopens_cleanly_on_ok_and_error() {
        let dir = std::env::temp_dir().join(format!(
            "tennoledger-assistant-pause-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        let store = AssistantSessionStore::open_in_dir(&dir).unwrap();
        store
            .upsert_turn(
                Some("acc-pause"),
                &SessionUpsertInput {
                    id: "sess-1".into(),
                    title: "Before Pause".into(),
                    pinned: None,
                    rolling_summary: None,
                    summary_upto_seq: None,
                    created_at_ms: 1000,
                    updated_at_ms: 1000,
                },
                &[],
            )
            .unwrap();

        let err = store
            .with_paused_connection(|| Err::<(), String>("simulated restore error".into()))
            .unwrap_err();
        assert_eq!(err, "simulated restore error");

        let sessions = store.list(Some("acc-pause"), 10, None).unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].title, "Before Pause");

        drop(store);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn memory_upsert_clears_topic_key_when_set_to_none() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        store
            .memory_upsert(
                Some("acc-1"),
                &OrdisMemoryUpsertInput {
                    id: "mem-topic-clear".into(),
                    category: "preference".into(),
                    content: "主玩毒妈".into(),
                    importance: Some(4),
                    pinned: Some(false),
                    source: Some("agent".into()),
                    topic_key: Some("main_frame".into()),
                    created_at_ms: 1000,
                    updated_at_ms: 1000,
                    ..Default::default()
                },
            )
            .unwrap();

        let before = store.memory_list(Some("acc-1"), 20, None).unwrap();
        assert_eq!(before.len(), 1);
        assert_eq!(before[0].topic_key.as_deref(), Some("main_frame"));

        store
            .memory_upsert(
                Some("acc-1"),
                &OrdisMemoryUpsertInput {
                    id: "mem-topic-clear".into(),
                    category: "preference".into(),
                    content: "喜欢周日刷仲裁".into(),
                    importance: Some(4),
                    pinned: Some(false),
                    source: Some("manual".into()),
                    topic_key: None,
                    created_at_ms: 1000,
                    updated_at_ms: 2000,
                    ..Default::default()
                },
            )
            .unwrap();

        let after = store.memory_list(Some("acc-1"), 20, None).unwrap();
        assert_eq!(after.len(), 1);
        assert_eq!(after[0].content, "喜欢周日刷仲裁");
        assert_eq!(after[0].source, "manual");
        assert_eq!(after[0].topic_key, None);
        assert!(store
            .memory_list(Some("acc-1"), 20, Some("main_frame"))
            .unwrap()
            .is_empty());
    }

    #[test]
    fn fts5_sanitizes_nul_and_matches_short_cjk_multitoken_and_invalidates_remote_vectors() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        store
            .upsert_turn(
                Some("acc-fts"),
                &SessionUpsertInput {
                    id: "sess-cjk".into(),
                    title: "配卡记录".into(),
                    pinned: Some(false),
                    rolling_summary: None,
                    summary_upto_seq: None,
                    created_at_ms: 1000,
                    updated_at_ms: 2000,
                },
                &[PersistedMessage {
                    id: "m1".into(),
                    seq: 1,
                    role: "user".into(),
                    content: "洗了一张双暴紫卡，暴击率很高".into(),
                    reasoning: None,
                    error_json: None,
                    tools_json: None,
                    cards_json: None,
                    memory_json: None,
                    telemetry_json: None,
                    created_at_ms: 1500,
                }],
            )
            .unwrap();

        assert!(store.list(Some("acc-fts"), 20, Some("foo\0bar")).is_ok());
        assert!(store.memory_list(Some("acc-fts"), 20, Some("foo\0bar")).is_ok());

        let hits = store
            .session_search_hybrid(Some("acc-fts"), "紫卡 暴击", None, None, 5)
            .unwrap();
        assert!(hits.iter().any(|h| h.session_id == "sess-cjk" && h.match_source != "vector"));

        store
            .memory_upsert(
                Some("acc-fts"),
                &OrdisMemoryUpsertInput {
                    id: "mem-vec-1".into(),
                    category: "preference".into(),
                    content: "I main Saryn Prime".into(),
                    importance: Some(4),
                    pinned: Some(false),
                    source: Some("manual".into()),
                    created_at_ms: 1000,
                    updated_at_ms: 1000,
                    ..Default::default()
                },
            )
            .unwrap();
        store
            .memory_store_vector(
                Some("acc-fts"),
                "mem-vec-1",
                "text-embedding-3-small",
                &[1.0, 0.0, 0.0, 0.0],
            )
            .unwrap();

        store
            .memory_upsert(
                Some("acc-fts"),
                &OrdisMemoryUpsertInput {
                    id: "mem-vec-1".into(),
                    category: "preference".into(),
                    content: "I stopped playing Saryn, now only Volt".into(),
                    importance: Some(4),
                    pinned: Some(false),
                    source: Some("manual".into()),
                    created_at_ms: 1000,
                    updated_at_ms: 2000,
                    ..Default::default()
                },
            )
            .unwrap();

        let remaining_remote: i64 = store
            .db
            .lock()
            .unwrap()
            .query_row(
                "SELECT COUNT(*) FROM ordis_memory_vectors WHERE memory_id = 'mem-vec-1' AND model_id = 'text-embedding-3-small'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(remaining_remote, 0);
    }

    #[test]
    fn episode_search_recomputes_when_vector_model_mismatches() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        store
            .episode_record(
                Some("acc-ep"),
                &OrdisEpisodeInput {
                    id: "ep-1".into(),
                    kind: "mission".into(),
                    title: "Steel Path Zariman Void Cascade".into(),
                    summary: "Farmed Zariman arcane cascade rotation".into(),
                    entities: vec!["Zariman".into()],
                    importance: Some(4),
                    occurred_at_ms: 1000,
                    created_at_ms: Some(1000),
                },
            )
            .unwrap();
        let mut wrong_vec = vec![0.0_f32; LOCAL_EMBED_DIM];
        wrong_vec[0] = 1.0;
        {
            let conn = store.db.lock().unwrap();
            conn.execute(
                "UPDATE ordis_episodes SET vector_blob = ?1, vector_model = 'stale-other-model' WHERE id = 'ep-1'",
                params![encode_f32_le(&wrong_vec)],
            )
            .unwrap();
        }
        let hits = store
            .episode_search(Some("acc-ep"), "Steel Path Zariman Void Cascade", 5)
            .unwrap();
        assert_eq!(hits.len(), 1);
        assert!(hits[0].vector_score > 0.5, "got {}", hits[0].vector_score);
    }

    #[test]
    fn memory_search_hybrid_does_not_mix_256d_remote_query_with_local_fallback() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        store
            .memory_upsert(
                Some("acc-rem"),
                &OrdisMemoryUpsertInput {
                    id: "mem-rem-1".into(),
                    category: "fact".into(),
                    content: "Alpha remote embedded entry".into(),
                    importance: Some(4),
                    created_at_ms: 1000,
                    updated_at_ms: 1000,
                    ..Default::default()
                },
            )
            .unwrap();
        store
            .memory_upsert(
                Some("acc-rem"),
                &OrdisMemoryUpsertInput {
                    id: "mem-rem-2".into(),
                    category: "fact".into(),
                    content: "Beta missing remote vector".into(),
                    importance: Some(4),
                    created_at_ms: 1000,
                    updated_at_ms: 1000,
                    ..Default::default()
                },
            )
            .unwrap();
        let (_, query_vec) = embed_local_text_with_model("fact Beta missing remote vector");
        let mut orth = vec![0.0_f32; LOCAL_EMBED_DIM];
        orth[0] = 1.0;
        store
            .memory_store_vector(Some("acc-rem"), "mem-rem-1", "openai-256d", &orth)
            .unwrap();

        let hits = store
            .memory_search_hybrid(
                Some("acc-rem"),
                "unrelated query",
                Some(&query_vec),
                Some("openai-256d"),
                10,
                false,
                false,
            )
            .unwrap();
        let missing = hits.iter().find(|h| h.record.id == "mem-rem-2");
        assert!(
            missing.map_or(true, |h| h.vector_score == 0.0),
            "256d remote query must not fall back to local hash embeddings"
        );
    }

    #[test]
    fn goal_memory_and_episode_upserts_never_self_evict_at_cap_and_core_handles_real_recall() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        for i in 0..MAX_GOALS_PER_SCOPE {
            store
                .goal_upsert(
                    Some("acc-cap"),
                    &OrdisGoalUpsertInput {
                        id: format!("g-{i}"),
                        title: format!("Active goal {i}"),
                        goal_type: "custom".into(),
                        target_json: "{}".into(),
                        status: "active".into(),
                        progress_summary: String::new(),
                        last_checked_ms: 0,
                        last_notified_ms: 0,
                        created_at_ms: 1000 + i,
                        updated_at_ms: 1000 + i,
                    },
                )
                .unwrap();
        }
        let paused = store
            .goal_upsert(
                Some("acc-cap"),
                &OrdisGoalUpsertInput {
                    id: "g-new-paused".into(),
                    title: "Paused goal".into(),
                    goal_type: "custom".into(),
                    target_json: "{}".into(),
                    status: "paused".into(),
                    progress_summary: String::new(),
                    last_checked_ms: 0,
                    last_notified_ms: 0,
                    created_at_ms: 5000,
                    updated_at_ms: 5000,
                },
            )
            .unwrap();
        assert_eq!(paused.id, "g-new-paused");
        let goals = store.goal_list(Some("acc-cap"), None, 100).unwrap();
        assert_eq!(goals.len() as i64, MAX_GOALS_PER_SCOPE);
        assert!(goals.iter().any(|g| g.id == "g-new-paused"));

        // Core slot with legacy REAL recall_count must not crash memory_upsert.
        store
            .memory_upsert(
                Some("acc-real"),
                &OrdisMemoryUpsertInput {
                    id: "mem-real-1".into(),
                    category: "preference".into(),
                    content: "Volt".into(),
                    topic_key: Some("core:main_warframe".into()),
                    created_at_ms: 1000,
                    updated_at_ms: 1000,
                    ..Default::default()
                },
            )
            .unwrap();
        {
            let conn = store.db.lock().unwrap();
            conn.execute(
                "UPDATE ordis_memories SET recall_count = 1.5e20 WHERE id = 'mem-real-1'",
                [],
            )
            .unwrap();
        }
        store
            .memory_upsert(
                Some("acc-real"),
                &OrdisMemoryUpsertInput {
                    id: "mem-real-2".into(),
                    category: "preference".into(),
                    content: "Wisp".into(),
                    topic_key: Some("core:main_warframe".into()),
                    created_at_ms: 2000,
                    updated_at_ms: 2000,
                    ..Default::default()
                },
            )
            .unwrap();
        let mems = store.memory_list(Some("acc-real"), 10, None).unwrap();
        let newest = mems.iter().find(|m| m.id == "mem-real-2").unwrap();
        assert_eq!(newest.recall_count, MAX_RECALL_COUNT);
    }

    #[test]
    fn fts_and_like_search_index_memory_entities_and_session_rolling_summary() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        store
            .memory_upsert(
                Some("acc-parity"),
                &OrdisMemoryUpsertInput {
                    id: "mem-ent-1".into(),
                    category: "fact".into(),
                    content: "Builds endgame gear".into(),
                    entities: Some(vec!["Kullervo".into()]),
                    created_at_ms: 1000,
                    updated_at_ms: 1000,
                    ..Default::default()
                },
            )
            .unwrap();
        let found_mems = store
            .memory_list(Some("acc-parity"), 10, Some("Kullervo"))
            .unwrap();
        assert_eq!(found_mems.len(), 1);

        store
            .upsert_turn(
                Some("acc-parity"),
                &SessionUpsertInput {
                    id: "sess-sum-1".into(),
                    title: "Daily chat".into(),
                    pinned: Some(false),
                    rolling_summary: Some("Discussed Archimedea loadout and XY".into()),
                    summary_upto_seq: Some(1),
                    created_at_ms: 1000,
                    updated_at_ms: 1000,
                },
                &[],
            )
            .unwrap();
        let by_fts = store
            .list(Some("acc-parity"), 10, Some("Archimedea"))
            .unwrap();
        assert_eq!(by_fts.len(), 1);
        let by_short_like = store
            .session_search_hybrid(Some("acc-parity"), "XY", None, None, 10)
            .unwrap();
        assert_eq!(by_short_like.len(), 1);
    }
}
