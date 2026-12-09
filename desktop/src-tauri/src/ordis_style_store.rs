use super::{
    build_fts5_trigram_query, sanitize_scope, AssistantSessionStore, RRF_K, VECTOR_MATCH_THRESHOLD,
};
use crate::semantic_embed::{
    cosine_similarity, decode_f32_le, embed_local_text_with_model, encode_f32_le, l2_norm,
    rrf_fuse, LEGACY_LOCAL_EMBED_MODEL_ID, LOCAL_EMBED_MODEL_ID, MULTILINGUAL_MODEL_ID,
};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager};

pub const ORDIS_STYLE_UPDATED_EVENT: &str = "ordis-style-updated";
pub const GLOBAL_STYLE_SCOPE: &str = "__global__";
const MAX_QUOTES_PER_BUCKET: i64 = 500;
const MAX_STYLE_SCOPE_LEN: usize = 96;
const MAX_QUOTE_CHARS: usize = 360;
const NEAR_DEDUP_COSINE_THRESHOLD: f32 = 0.92;

fn validate_style_scope_strict(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > MAX_STYLE_SCOPE_LEN
        || trimmed == GLOBAL_STYLE_SCOPE
        || !trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err(crate::i18n_error::code("ACCOUNT_SCOPE_INVALID"));
    }
    Ok(trimmed.to_string())
}

fn resolve_style_scope_checked(
    active_scope: Option<&str>,
    explicit_scope: Option<&str>,
) -> Result<String, String> {
    let active = active_scope
        .ok_or_else(|| crate::i18n_error::code("ACCOUNT_SCOPE_INVALID"))
        .and_then(validate_style_scope_strict)?;
    if let Some(raw) = explicit_scope {
        let requested = validate_style_scope_strict(raw)?;
        if requested != active {
            return Err(crate::i18n_error::code("ACCOUNT_SCOPE_MISMATCH"));
        }
    }
    Ok(active)
}

fn resolve_style_scope(
    app: &tauri::AppHandle,
    explicit_scope: Option<&str>,
) -> Result<String, String> {
    let active = crate::active_account_scope(app);
    resolve_style_scope_checked(active.as_deref(), explicit_scope)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StyleProfileOverrideRecord {
    pub profile_id: String,
    pub account_scope: String,
    pub display_name: String,
    pub lang: String,
    pub style_dna_version: String,
    pub voice_rules_text: String,
    pub anti_slop_json: String,
    pub enable_style_rag: bool,
    pub observer_enabled: bool,
    pub observer_speaker: Option<String>,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StyleProfileUpsertInput {
    pub profile_id: String,
    pub display_name: String,
    pub lang: String,
    #[serde(default)]
    pub style_dna_version: Option<String>,
    pub voice_rules_text: String,
    #[serde(default)]
    pub anti_slop_json: Option<String>,
    #[serde(default)]
    pub enable_style_rag: Option<bool>,
    #[serde(default)]
    pub observer_enabled: Option<bool>,
    #[serde(default)]
    pub observer_speaker: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StyleQuoteRecord {
    pub id: String,
    pub account_scope: String,
    pub style_profile_id: String,
    pub lang: String,
    pub source: String,
    pub raw_text: String,
    pub clean_text: String,
    pub glitch_span: Option<String>,
    pub rhetoric_pattern: String,
    pub scene_tag: String,
    pub mood_tag: String,
    pub cadence_chars: i64,
    pub has_glitch: bool,
    pub ocr_confidence: Option<f64>,
    pub quality_score: f64,
    pub seen_count: i64,
    pub enabled: bool,
    pub user_pinned: bool,
    pub content_hash: String,
    pub first_seen_at_ms: i64,
    pub last_seen_at_ms: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StyleQuoteUpsertInput {
    #[serde(default)]
    pub id: Option<String>,
    pub style_profile_id: String,
    pub lang: String,
    pub source: String,
    pub raw_text: String,
    #[serde(default)]
    pub clean_text: Option<String>,
    #[serde(default)]
    pub glitch_span: Option<String>,
    #[serde(default)]
    pub rhetoric_pattern: Option<String>,
    #[serde(default)]
    pub scene_tag: Option<String>,
    #[serde(default)]
    pub mood_tag: Option<String>,
    #[serde(default)]
    pub ocr_confidence: Option<f64>,
    #[serde(default)]
    pub quality_score: Option<f64>,
    #[serde(default)]
    pub enabled: Option<bool>,
    #[serde(default)]
    pub user_pinned: Option<bool>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StyleQuoteUpdateInput {
    #[serde(default)]
    pub enabled: Option<bool>,
    #[serde(default)]
    pub user_pinned: Option<bool>,
    #[serde(default)]
    pub scene_tag: Option<String>,
    #[serde(default)]
    pub rhetoric_pattern: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StyleQuoteSearchHit {
    pub quote: StyleQuoteRecord,
    pub score: f64,
    pub vector_score: f64,
    pub match_source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StyleReflectionRecord {
    pub id: String,
    pub account_scope: String,
    pub style_profile_id: String,
    pub lang: String,
    pub style_dna_version: String,
    pub observed_quote_count: i64,
    pub evaluated_reply_count: i64,
    pub metrics_json: String,
    pub ai_slop_findings_json: String,
    pub proposed_rules_json: String,
    pub status: String,
    pub created_at_ms: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StyleReflectionSaveInput {
    #[serde(default)]
    pub id: Option<String>,
    pub style_profile_id: String,
    pub lang: String,
    pub style_dna_version: String,
    pub observed_quote_count: i64,
    pub evaluated_reply_count: i64,
    pub metrics_json: String,
    pub ai_slop_findings_json: String,
    pub proposed_rules_json: String,
    #[serde(default)]
    pub status: Option<String>,
}

fn style_now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn normalize_profile_id(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(48)
        .collect();
    if cleaned.is_empty() {
        "ordis".to_string()
    } else {
        cleaned
    }
}

fn normalize_lang(raw: &str) -> String {
    if raw.trim().eq_ignore_ascii_case("en") {
        "en".to_string()
    } else {
        "zh".to_string()
    }
}

fn normalize_source(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "seed" => "seed".to_string(),
        "curated" => "curated".to_string(),
        _ => "observed".to_string(),
    }
}

fn normalize_rhetoric(raw: Option<&str>) -> String {
    match raw.unwrap_or("deadpan").trim() {
        "polite_to_violent_flip"
        | "dad_pun"
        | "overprotective"
        | "self_deprecating_glitch"
        | "lore_slip"
        | "deadpan" => raw.unwrap_or("deadpan").trim().to_string(),
        _ => "deadpan".to_string(),
    }
}

fn normalize_scene(raw: Option<&str>) -> String {
    match raw.unwrap_or("orbiter_idle").trim() {
        "orbiter_idle"
        | "foundry"
        | "arsenal"
        | "mission_return"
        | "defeat_comfort"
        | "market_trade"
        | "rare_drop"
        | "quest_lore" => raw.unwrap_or("orbiter_idle").trim().to_string(),
        _ => "orbiter_idle".to_string(),
    }
}

fn normalize_mood(raw: Option<&str>) -> String {
    match raw.unwrap_or("idle").trim() {
        "idle" | "happy" | "excited" | "concerned" | "proud" | "glitched" | "comforting"
        | "sleepy" => raw.unwrap_or("idle").trim().to_string(),
        _ => "idle".to_string(),
    }
}

fn sanitize_quote_text(raw: &str) -> String {
    let stripped: String = raw
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let collapsed = stripped
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let without_prefix = collapsed
        .strip_prefix("ORDIS:")
        .or_else(|| collapsed.strip_prefix("Ordis:"))
        .or_else(|| collapsed.strip_prefix("ORDIS："))
        .or_else(|| collapsed.strip_prefix("Ordis："))
        .unwrap_or(&collapsed)
        .trim();
    without_prefix.chars().take(MAX_QUOTE_CHARS).collect()
}

fn count_cadence_chars(text: &str) -> i64 {
    text.chars()
        .filter(|c| c.is_alphanumeric() || ('\u{4e00}'..='\u{9fff}').contains(c))
        .count() as i64
}

fn compute_content_hash(profile_id: &str, lang: &str, clean_text: &str) -> String {
    let norm: String = clean_text
        .to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric() || ('\u{4e00}'..='\u{9fff}').contains(c))
        .collect();
    let mut hasher = Sha256::new();
    hasher.update(profile_id.as_bytes());
    hasher.update(b"|");
    hasher.update(lang.as_bytes());
    hasher.update(b"|");
    hasher.update(norm.as_bytes());
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(32);
    for b in &digest[..16] {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{:02x}", b);
    }
    hex
}

fn map_quote_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<StyleQuoteRecord> {
    Ok(StyleQuoteRecord {
        id: row.get(0)?,
        account_scope: row.get(1)?,
        style_profile_id: row.get(2)?,
        lang: row.get(3)?,
        source: row.get(4)?,
        raw_text: row.get(5)?,
        clean_text: row.get(6)?,
        glitch_span: row.get(7)?,
        rhetoric_pattern: row.get(8)?,
        scene_tag: row.get(9)?,
        mood_tag: row.get(10)?,
        cadence_chars: row.get(11)?,
        has_glitch: row.get::<_, i64>(12)? != 0,
        ocr_confidence: row.get(13)?,
        quality_score: row.get(14)?,
        seen_count: row.get(15)?,
        enabled: row.get::<_, i64>(16)? != 0,
        user_pinned: row.get::<_, i64>(17)? != 0,
        content_hash: row.get(18)?,
        first_seen_at_ms: row.get(19)?,
        last_seen_at_ms: row.get(20)?,
    })
}

fn table_pk_columns(conn: &Connection, table: &str) -> Result<Vec<String>, String> {
    let sql = format!("PRAGMA table_info(\"{table}\")");
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, i64>(5)?, r.get::<_, String>(1)?)))
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
    let mut pks: Vec<(i64, String)> = Vec::new();
    for row in rows {
        let (pk, name) =
            row.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
        if pk > 0 {
            pks.push((pk, name));
        }
    }
    pks.sort_by_key(|(pk, _)| *pk);
    Ok(pks.into_iter().map(|(_, name)| name).collect())
}

fn table_has_column(conn: &Connection, table: &str, col: &str) -> Result<bool, String> {
    let sql = format!("PRAGMA table_info(\"{table}\")");
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(1))
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
    for row in rows {
        if row.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))? == col {
            return Ok(true);
        }
    }
    Ok(false)
}

fn index_first_column(conn: &Connection, index_name: &str) -> Result<Option<String>, String> {
    let sql = format!("PRAGMA index_info(\"{index_name}\")");
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
    let mut rows = stmt
        .query([])
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
    if let Some(row) = rows
        .next()
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?
    {
        return row
            .get::<_, Option<String>>(2)
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e));
    }
    Ok(None)
}

pub(super) fn init_style_tables(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS ordis_style_profiles (
             profile_id       TEXT NOT NULL,
             account_scope    TEXT NOT NULL DEFAULT '__global__',
             display_name     TEXT NOT NULL,
             lang             TEXT NOT NULL,
             style_dna_version TEXT NOT NULL DEFAULT 'v1.0',
             voice_rules_text TEXT NOT NULL,
             anti_slop_json   TEXT NOT NULL DEFAULT '[]',
             enable_style_rag INTEGER NOT NULL DEFAULT 1,
             observer_enabled INTEGER NOT NULL DEFAULT 0,
             observer_speaker TEXT,
             updated_at_ms    INTEGER NOT NULL,
             PRIMARY KEY (profile_id, account_scope, lang)
         );

         CREATE TABLE IF NOT EXISTS ordis_style_quotes (
             id               TEXT NOT NULL,
             account_scope    TEXT NOT NULL,
             style_profile_id TEXT NOT NULL DEFAULT 'ordis',
             lang             TEXT NOT NULL,
             source           TEXT NOT NULL,
             raw_text         TEXT NOT NULL,
             clean_text       TEXT NOT NULL,
             glitch_span      TEXT,
             rhetoric_pattern TEXT NOT NULL DEFAULT 'deadpan',
             scene_tag        TEXT NOT NULL DEFAULT 'orbiter_idle',
             mood_tag         TEXT NOT NULL DEFAULT 'idle',
             cadence_chars    INTEGER NOT NULL DEFAULT 0,
             has_glitch       INTEGER NOT NULL DEFAULT 0,
             ocr_confidence   REAL,
             quality_score    REAL NOT NULL DEFAULT 0.8,
             seen_count       INTEGER NOT NULL DEFAULT 1,
             enabled          INTEGER NOT NULL DEFAULT 1,
             user_pinned      INTEGER NOT NULL DEFAULT 0,
             content_hash     TEXT NOT NULL,
             first_seen_at_ms INTEGER NOT NULL,
             last_seen_at_ms  INTEGER NOT NULL,
             PRIMARY KEY (account_scope, id),
             UNIQUE(account_scope, style_profile_id, lang, content_hash)
         );

         CREATE TABLE IF NOT EXISTS ordis_style_quote_vectors (
             account_scope TEXT NOT NULL,
             quote_id      TEXT NOT NULL,
             model_id      TEXT NOT NULL,
             dim           INTEGER NOT NULL,
             vector_blob   BLOB NOT NULL,
             vector_norm   REAL NOT NULL,
             updated_at_ms INTEGER NOT NULL,
             PRIMARY KEY (account_scope, quote_id, model_id),
             FOREIGN KEY (account_scope, quote_id)
                 REFERENCES ordis_style_quotes(account_scope, id) ON DELETE CASCADE
         );

         CREATE VIRTUAL TABLE IF NOT EXISTS ordis_style_quotes_fts USING fts5(
             account_scope UNINDEXED,
             quote_id UNINDEXED,
             style_profile_id UNINDEXED,
             lang UNINDEXED,
             clean_text,
             scene_tag,
             rhetoric_pattern,
             tokenize='trigram'
         );

         CREATE TABLE IF NOT EXISTS ordis_style_seed_overrides (
             account_scope    TEXT NOT NULL,
             quote_id         TEXT NOT NULL,
             deleted          INTEGER NOT NULL DEFAULT 0,
             enabled          INTEGER,
             user_pinned      INTEGER,
             scene_tag        TEXT,
             rhetoric_pattern TEXT,
             updated_at_ms    INTEGER NOT NULL,
             PRIMARY KEY (account_scope, quote_id)
         );

         CREATE TABLE IF NOT EXISTS ordis_style_reflections (
             id                    TEXT NOT NULL,
             account_scope         TEXT NOT NULL,
             style_profile_id      TEXT NOT NULL DEFAULT 'ordis',
             lang                  TEXT NOT NULL,
             style_dna_version     TEXT NOT NULL,
             observed_quote_count  INTEGER NOT NULL,
             evaluated_reply_count INTEGER NOT NULL,
             metrics_json          TEXT NOT NULL,
             ai_slop_findings_json TEXT NOT NULL,
             proposed_rules_json   TEXT NOT NULL,
             status                TEXT NOT NULL DEFAULT 'draft',
             created_at_ms         INTEGER NOT NULL,
             PRIMARY KEY (account_scope, id)
         );",
    )
    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;

    let quotes_pk = table_pk_columns(conn, "ordis_style_quotes")?;
    let vectors_has_scope = table_has_column(conn, "ordis_style_quote_vectors", "account_scope")?;
    let fts_has_scope = table_has_column(conn, "ordis_style_quotes_fts", "account_scope")?;
    let reflections_pk = table_pk_columns(conn, "ordis_style_reflections")?;

    let expected_pk = vec!["account_scope".to_string(), "id".to_string()];
    let quotes_need_migration = quotes_pk != expected_pk || !vectors_has_scope;
    let fts_needs_migration = quotes_need_migration || !fts_has_scope;
    let reflections_need_migration = reflections_pk != expected_pk;

    if quotes_need_migration || fts_needs_migration || reflections_need_migration {
        let fk_was_on: i64 = conn
            .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
            .unwrap_or(1);
        conn.execute_batch("PRAGMA foreign_keys = OFF;")
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_MIGRATION_FAILED", e))?;

        let migration_res = (|| -> Result<(), String> {
            let tx = conn
                .unchecked_transaction()
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;

            if quotes_need_migration {
                tx.execute_batch(
                    "DROP TABLE IF EXISTS ordis_style_quotes_new;
                     DROP TABLE IF EXISTS ordis_style_quote_vectors_new;

                     CREATE TABLE ordis_style_quotes_new (
                         id               TEXT NOT NULL,
                         account_scope    TEXT NOT NULL,
                         style_profile_id TEXT NOT NULL DEFAULT 'ordis',
                         lang             TEXT NOT NULL,
                         source           TEXT NOT NULL,
                         raw_text         TEXT NOT NULL,
                         clean_text       TEXT NOT NULL,
                         glitch_span      TEXT,
                         rhetoric_pattern TEXT NOT NULL DEFAULT 'deadpan',
                         scene_tag        TEXT NOT NULL DEFAULT 'orbiter_idle',
                         mood_tag         TEXT NOT NULL DEFAULT 'idle',
                         cadence_chars    INTEGER NOT NULL DEFAULT 0,
                         has_glitch       INTEGER NOT NULL DEFAULT 0,
                         ocr_confidence   REAL,
                         quality_score    REAL NOT NULL DEFAULT 0.8,
                         seen_count       INTEGER NOT NULL DEFAULT 1,
                         enabled          INTEGER NOT NULL DEFAULT 1,
                         user_pinned      INTEGER NOT NULL DEFAULT 0,
                         content_hash     TEXT NOT NULL,
                         first_seen_at_ms INTEGER NOT NULL,
                         last_seen_at_ms  INTEGER NOT NULL,
                         PRIMARY KEY (account_scope, id),
                         UNIQUE(account_scope, style_profile_id, lang, content_hash)
                     );

                     INSERT INTO ordis_style_quotes_new (
                         id, account_scope, style_profile_id, lang, source, raw_text, clean_text,
                         glitch_span, rhetoric_pattern, scene_tag, mood_tag, cadence_chars,
                         has_glitch, ocr_confidence, quality_score, seen_count, enabled,
                         user_pinned, content_hash, first_seen_at_ms, last_seen_at_ms
                     )
                     SELECT
                         id, account_scope, style_profile_id, lang, source, raw_text, clean_text,
                         glitch_span, rhetoric_pattern, scene_tag, mood_tag, cadence_chars,
                         has_glitch, ocr_confidence, quality_score, seen_count, enabled,
                         user_pinned, content_hash, first_seen_at_ms, last_seen_at_ms
                     FROM ordis_style_quotes;

                     CREATE TABLE ordis_style_quote_vectors_new (
                         account_scope TEXT NOT NULL,
                         quote_id      TEXT NOT NULL,
                         model_id      TEXT NOT NULL,
                         dim           INTEGER NOT NULL,
                         vector_blob   BLOB NOT NULL,
                         vector_norm   REAL NOT NULL,
                         updated_at_ms INTEGER NOT NULL,
                         PRIMARY KEY (account_scope, quote_id, model_id),
                         FOREIGN KEY (account_scope, quote_id)
                             REFERENCES ordis_style_quotes(account_scope, id) ON DELETE CASCADE
                     );",
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_MIGRATION_FAILED", e))?;

                if vectors_has_scope {
                    tx.execute_batch(
                        "INSERT INTO ordis_style_quote_vectors_new (
                             account_scope, quote_id, model_id, dim, vector_blob, vector_norm, updated_at_ms
                         )
                         SELECT
                             v.account_scope, v.quote_id, v.model_id, v.dim, v.vector_blob, v.vector_norm, v.updated_at_ms
                         FROM ordis_style_quote_vectors v
                         JOIN ordis_style_quotes_new q
                           ON q.account_scope = v.account_scope AND q.id = v.quote_id;",
                    )
                    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_MIGRATION_FAILED", e))?;
                } else {
                    tx.execute_batch(
                        "INSERT INTO ordis_style_quote_vectors_new (
                             account_scope, quote_id, model_id, dim, vector_blob, vector_norm, updated_at_ms
                         )
                         SELECT
                             q.account_scope, v.quote_id, v.model_id, v.dim, v.vector_blob, v.vector_norm, v.updated_at_ms
                         FROM ordis_style_quote_vectors v
                         JOIN ordis_style_quotes_new q
                           ON q.id = v.quote_id;",
                    )
                    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_MIGRATION_FAILED", e))?;
                }

                tx.execute_batch(
                    "DROP TABLE ordis_style_quote_vectors;
                     DROP TABLE ordis_style_quotes;
                     ALTER TABLE ordis_style_quotes_new RENAME TO ordis_style_quotes;
                     ALTER TABLE ordis_style_quote_vectors_new RENAME TO ordis_style_quote_vectors;",
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_MIGRATION_FAILED", e))?;
            }

            if fts_needs_migration {
                tx.execute_batch(
                    "DROP TABLE IF EXISTS ordis_style_quotes_fts;

                     CREATE VIRTUAL TABLE ordis_style_quotes_fts USING fts5(
                         account_scope UNINDEXED,
                         quote_id UNINDEXED,
                         style_profile_id UNINDEXED,
                         lang UNINDEXED,
                         clean_text,
                         scene_tag,
                         rhetoric_pattern,
                         tokenize='trigram'
                     );

                     INSERT INTO ordis_style_quotes_fts (
                         account_scope, quote_id, style_profile_id, lang,
                         clean_text, scene_tag, rhetoric_pattern
                     )
                     SELECT
                         account_scope, id, style_profile_id, lang,
                         clean_text, scene_tag, rhetoric_pattern
                     FROM ordis_style_quotes;",
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_MIGRATION_FAILED", e))?;
            }

            if reflections_need_migration {
                tx.execute_batch(
                    "DROP TABLE IF EXISTS ordis_style_reflections_new;

                     CREATE TABLE ordis_style_reflections_new (
                         id                    TEXT NOT NULL,
                         account_scope         TEXT NOT NULL,
                         style_profile_id      TEXT NOT NULL DEFAULT 'ordis',
                         lang                  TEXT NOT NULL,
                         style_dna_version     TEXT NOT NULL,
                         observed_quote_count  INTEGER NOT NULL,
                         evaluated_reply_count INTEGER NOT NULL,
                         metrics_json          TEXT NOT NULL,
                         ai_slop_findings_json TEXT NOT NULL,
                         proposed_rules_json   TEXT NOT NULL,
                         status                TEXT NOT NULL DEFAULT 'draft',
                         created_at_ms         INTEGER NOT NULL,
                         PRIMARY KEY (account_scope, id)
                     );

                     INSERT INTO ordis_style_reflections_new (
                         id, account_scope, style_profile_id, lang, style_dna_version,
                         observed_quote_count, evaluated_reply_count, metrics_json,
                         ai_slop_findings_json, proposed_rules_json, status, created_at_ms
                     )
                     SELECT
                         id, account_scope, style_profile_id, lang, style_dna_version,
                         observed_quote_count, evaluated_reply_count, metrics_json,
                         ai_slop_findings_json, proposed_rules_json, status, created_at_ms
                     FROM ordis_style_reflections;

                     DROP TABLE ordis_style_reflections;
                     ALTER TABLE ordis_style_reflections_new RENAME TO ordis_style_reflections;",
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_MIGRATION_FAILED", e))?;
            }

            tx.commit()
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
            Ok(())
        })();

        if fk_was_on != 0 {
            let _ = conn.execute_batch("PRAGMA foreign_keys = ON;");
        }
        migration_res?;
    }

    if index_first_column(conn, "idx_ordis_style_quotes_lookup")?.as_deref() != Some("account_scope")
    {
        conn.execute_batch("DROP INDEX IF EXISTS idx_ordis_style_quotes_lookup;")
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
    }
    conn.execute_batch(
        "CREATE INDEX IF NOT EXISTS idx_ordis_style_quotes_lookup
             ON ordis_style_quotes(account_scope, style_profile_id, lang, enabled, scene_tag, mood_tag);
         CREATE INDEX IF NOT EXISTS idx_ordis_style_reflections_lookup
             ON ordis_style_reflections(account_scope, style_profile_id, lang, created_at_ms DESC);
         INSERT OR IGNORE INTO ordis_style_seed_overrides (
             account_scope, quote_id, deleted, enabled, user_pinned, scene_tag, rhetoric_pattern, updated_at_ms
         )
         SELECT account_scope, id, 1, 0, 0, NULL, NULL, last_seen_at_ms
         FROM ordis_style_quotes
         WHERE account_scope != '__global__' AND source = 'tombstone';
         INSERT OR IGNORE INTO ordis_style_seed_overrides (
             account_scope, quote_id, deleted, enabled, user_pinned, scene_tag, rhetoric_pattern, updated_at_ms
         )
         SELECT account_scope, id, 0, enabled, user_pinned, scene_tag, rhetoric_pattern, last_seen_at_ms
         FROM ordis_style_quotes
         WHERE account_scope != '__global__' AND source = 'seed';
         DELETE FROM ordis_style_quotes_fts
         WHERE account_scope != '__global__'
           AND EXISTS (
               SELECT 1 FROM ordis_style_quotes q
               WHERE q.account_scope = ordis_style_quotes_fts.account_scope
                 AND q.id = ordis_style_quotes_fts.quote_id
                 AND q.source IN ('seed', 'tombstone')
           );
         DELETE FROM ordis_style_quote_vectors
         WHERE account_scope != '__global__'
           AND EXISTS (
               SELECT 1 FROM ordis_style_quotes q
               WHERE q.account_scope = ordis_style_quote_vectors.account_scope
                 AND q.id = ordis_style_quote_vectors.quote_id
                 AND q.source IN ('seed', 'tombstone')
           );
         DELETE FROM ordis_style_quotes
         WHERE account_scope != '__global__' AND source IN ('seed', 'tombstone');",
    )
    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_INIT_FAILED", e))?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn sync_style_quote_fts_and_vector(
    conn: &Connection,
    account_scope: &str,
    quote_id: &str,
    style_profile_id: &str,
    lang: &str,
    clean_text: &str,
    scene_tag: &str,
    rhetoric_pattern: &str,
    now_ms: i64,
) -> Result<(), String> {
    conn.execute(
        "DELETE FROM ordis_style_quotes_fts WHERE account_scope = ?1 AND quote_id = ?2",
        params![account_scope, quote_id],
    )
    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
    conn.execute(
        "INSERT INTO ordis_style_quotes_fts (
             account_scope, quote_id, style_profile_id, lang, clean_text, scene_tag, rhetoric_pattern
         )
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            account_scope,
            quote_id,
            style_profile_id,
            lang,
            clean_text,
            scene_tag,
            rhetoric_pattern
        ],
    )
    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;

    let embed_input = format!("{} {} {}", clean_text, scene_tag, rhetoric_pattern);
    let (model_id, vec) = embed_local_text_with_model(&embed_input);
    let norm = l2_norm(&vec) as f64;
    let blob = encode_f32_le(&vec);
    conn.execute(
        "INSERT INTO ordis_style_quote_vectors
             (account_scope, quote_id, model_id, dim, vector_blob, vector_norm, updated_at_ms)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(account_scope, quote_id, model_id) DO UPDATE SET
             dim = excluded.dim,
             vector_blob = excluded.vector_blob,
             vector_norm = excluded.vector_norm,
             updated_at_ms = excluded.updated_at_ms",
        params![
            account_scope,
            quote_id,
            model_id,
            vec.len() as i64,
            blob,
            norm,
            now_ms
        ],
    )
    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
    Ok(())
}

pub(super) fn reembed_style_quotes(tx: &Transaction<'_>, active_model: &str) -> Result<usize, String> {
    tx.execute(
        "DELETE FROM ordis_style_quote_vectors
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

    let rows: Vec<(String, String, String, String, String, String, String)> = {
        let mut stmt = tx
            .prepare(
                "SELECT account_scope, id, style_profile_id, lang, clean_text, scene_tag, rhetoric_pattern
                 FROM ordis_style_quotes
                 WHERE source != 'tombstone'",
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        let mapped = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, String>(6)?,
                ))
            })
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        let mut out = Vec::new();
        for item in mapped {
            out.push(item.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?);
        }
        out
    };

    let now_ms = style_now_ms();
    for (account_scope, id, profile_id, lang, clean_text, scene_tag, rhetoric_pattern) in &rows {
        sync_style_quote_fts_and_vector(
            tx,
            account_scope,
            id,
            profile_id,
            lang,
            clean_text,
            scene_tag,
            rhetoric_pattern,
            now_ms,
        )?;
    }
    Ok(rows.len())
}

fn find_near_duplicate_observed(
    conn: &Connection,
    account_scope: &str,
    style_profile_id: &str,
    lang: &str,
    model_id: &str,
    candidate_vec: &[f32],
    candidate_norm: f32,
) -> Result<Option<(String, Option<f64>, i64)>, String> {
    if candidate_norm <= 1e-6 {
        return Ok(None);
    }
    let mut stmt = conn
        .prepare(
            "SELECT q.id, q.ocr_confidence, q.cadence_chars, v.vector_blob, v.vector_norm
             FROM ordis_style_quotes q
             JOIN ordis_style_quote_vectors v
               ON v.account_scope = q.account_scope AND v.quote_id = q.id AND v.model_id = ?4
             WHERE q.account_scope = ?1
               AND q.style_profile_id = ?2
               AND q.lang = ?3
               AND q.source = 'observed'",
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
    let rows = stmt
        .query_map(params![account_scope, style_profile_id, lang, model_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, Option<f64>>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, Vec<u8>>(3)?,
                r.get::<_, f64>(4)? as f32,
            ))
        })
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;

    let mut best: Option<(f32, String, Option<f64>, i64)> = None;
    for row in rows {
        let (id, conf, chars, blob, _norm) =
            row.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        let vec = decode_f32_le(&blob);
        if !vec.is_empty() {
            let sim = cosine_similarity(candidate_vec, &vec);
            if sim >= NEAR_DEDUP_COSINE_THRESHOLD {
                if best.as_ref().map(|b| sim > b.0).unwrap_or(true) {
                    best = Some((sim, id, conf, chars));
                }
            }
        }
    }
    Ok(best.map(|(_, id, conf, chars)| (id, conf, chars)))
}

fn upsert_style_quote_inner_with_cap(
    conn: &Connection,
    scope: &str,
    input: &StyleQuoteUpsertInput,
    allow_global_seed: bool,
    max_per_bucket: i64,
) -> Result<StyleQuoteRecord, String> {
    let style_profile_id = normalize_profile_id(&input.style_profile_id);
    let lang = normalize_lang(&input.lang);
    let source = normalize_source(&input.source);
    let effective_scope = if source == "seed" {
        if !allow_global_seed {
            return Err(crate::i18n_error::code("ACCOUNT_SCOPE_INVALID"));
        }
        GLOBAL_STYLE_SCOPE.to_string()
    } else {
        if scope == GLOBAL_STYLE_SCOPE {
            return Err(crate::i18n_error::code("ACCOUNT_SCOPE_INVALID"));
        }
        scope.to_string()
    };

    let raw_text = sanitize_quote_text(&input.raw_text);
    let clean_text = sanitize_quote_text(input.clean_text.as_deref().unwrap_or(&raw_text));
    if clean_text.chars().count() < 4 {
        return Err(crate::i18n_error::code("ASSISTANT_STYLE_QUOTE_INVALID"));
    }

    let glitch_span = input
        .glitch_span
        .as_deref()
        .map(sanitize_quote_text)
        .filter(|s| !s.is_empty());
    let has_glitch = glitch_span.is_some();
    let rhetoric_pattern = normalize_rhetoric(input.rhetoric_pattern.as_deref());
    let scene_tag = normalize_scene(input.scene_tag.as_deref());
    let mood_tag = normalize_mood(input.mood_tag.as_deref());
    let cadence_chars = count_cadence_chars(&clean_text);
    let quality_score = input
        .quality_score
        .unwrap_or(if source == "seed" { 0.92 } else { 0.8 })
        .clamp(0.0, 1.0);
    let enabled = input.enabled.unwrap_or(true);
    let user_pinned = input.user_pinned.unwrap_or(false);
    let content_hash = compute_content_hash(&style_profile_id, &lang, &clean_text);
    let now_ms = style_now_ms();

    let existing_id: Option<String> = conn
        .query_row(
            "SELECT id FROM ordis_style_quotes
             WHERE account_scope = ?1 AND style_profile_id = ?2 AND lang = ?3 AND content_hash = ?4",
            params![effective_scope, style_profile_id, lang, content_hash],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;

    if let Some(ex_id) = existing_id {
        if source != "seed" {
            conn.execute(
                "UPDATE ordis_style_quotes
                 SET seen_count = seen_count + 1,
                     last_seen_at_ms = ?3,
                     ocr_confidence = CASE
                         WHEN ?4 IS NULL THEN ocr_confidence
                         WHEN ocr_confidence IS NULL THEN ?4
                         ELSE MAX(ocr_confidence, ?4)
                     END
                 WHERE account_scope = ?1 AND id = ?2",
                params![effective_scope, ex_id, now_ms, input.ocr_confidence],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        }
        return conn
            .query_row(
                "SELECT id, account_scope, style_profile_id, lang, source, raw_text, clean_text,
                        glitch_span, rhetoric_pattern, scene_tag, mood_tag, cadence_chars,
                        has_glitch, ocr_confidence, quality_score, seen_count, enabled,
                        user_pinned, content_hash, first_seen_at_ms, last_seen_at_ms
                 FROM ordis_style_quotes
                 WHERE account_scope = ?1 AND id = ?2",
                params![effective_scope, ex_id],
                map_quote_row,
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e));
    }

    if source == "observed" {
        let embed_input = format!("{} {} {}", clean_text, scene_tag, rhetoric_pattern);
        let (model_id, cand_vec) = embed_local_text_with_model(&embed_input);
        let cand_norm = l2_norm(&cand_vec);
        if let Some((dup_id, prev_conf, prev_chars)) = find_near_duplicate_observed(
            conn,
            &effective_scope,
            &style_profile_id,
            &lang,
            model_id,
            &cand_vec,
            cand_norm,
        )? {
            let better_text = match (input.ocr_confidence, prev_conf) {
                (Some(new_c), Some(old_c)) => {
                    new_c > old_c + 0.02 || (new_c >= old_c && cadence_chars > prev_chars)
                }
                (Some(_), None) => true,
                _ => cadence_chars > prev_chars,
            };
            if better_text {
                conn.execute(
                    "UPDATE ordis_style_quotes
                     SET raw_text = ?3,
                         clean_text = ?4,
                         glitch_span = ?5,
                         has_glitch = ?6,
                         cadence_chars = ?7,
                         ocr_confidence = CASE
                             WHEN ?8 IS NULL THEN ocr_confidence
                             WHEN ocr_confidence IS NULL THEN ?8
                             ELSE MAX(ocr_confidence, ?8)
                         END,
                         seen_count = seen_count + 1,
                         last_seen_at_ms = ?9,
                         content_hash = ?10,
                         scene_tag = ?11,
                         rhetoric_pattern = ?12,
                         mood_tag = ?13
                     WHERE account_scope = ?1 AND id = ?2",
                    params![
                        effective_scope,
                        dup_id,
                        raw_text,
                        clean_text,
                        glitch_span,
                        if has_glitch { 1 } else { 0 },
                        cadence_chars,
                        input.ocr_confidence,
                        now_ms,
                        content_hash,
                        scene_tag,
                        rhetoric_pattern,
                        mood_tag,
                    ],
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
                sync_style_quote_fts_and_vector(
                    conn,
                    &effective_scope,
                    &dup_id,
                    &style_profile_id,
                    &lang,
                    &clean_text,
                    &scene_tag,
                    &rhetoric_pattern,
                    now_ms,
                )?;
            } else {
                conn.execute(
                    "UPDATE ordis_style_quotes
                     SET seen_count = seen_count + 1, last_seen_at_ms = ?3
                     WHERE account_scope = ?1 AND id = ?2",
                    params![effective_scope, dup_id, now_ms],
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
            }
            return conn
                .query_row(
                    "SELECT id, account_scope, style_profile_id, lang, source, raw_text, clean_text,
                            glitch_span, rhetoric_pattern, scene_tag, mood_tag, cadence_chars,
                            has_glitch, ocr_confidence, quality_score, seen_count, enabled,
                            user_pinned, content_hash, first_seen_at_ms, last_seen_at_ms
                     FROM ordis_style_quotes
                     WHERE account_scope = ?1 AND id = ?2",
                    params![effective_scope, dup_id],
                    map_quote_row,
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e));
        }
    }

    let id = input
        .id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 96)
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| format!("sq_{}", &content_hash[..12]));

    conn.execute(
        "INSERT INTO ordis_style_quotes (
             id, account_scope, style_profile_id, lang, source, raw_text, clean_text,
             glitch_span, rhetoric_pattern, scene_tag, mood_tag, cadence_chars,
             has_glitch, ocr_confidence, quality_score, seen_count, enabled,
             user_pinned, content_hash, first_seen_at_ms, last_seen_at_ms
         ) VALUES (
             ?1, ?2, ?3, ?4, ?5, ?6, ?7,
             ?8, ?9, ?10, ?11, ?12,
             ?13, ?14, ?15, 1, ?16,
             ?17, ?18, ?19, ?19
         )
         ON CONFLICT(account_scope, id) DO UPDATE SET
             style_profile_id = excluded.style_profile_id,
             lang = excluded.lang,
             source = excluded.source,
             raw_text = excluded.raw_text,
             clean_text = excluded.clean_text,
             glitch_span = excluded.glitch_span,
             rhetoric_pattern = excluded.rhetoric_pattern,
             scene_tag = excluded.scene_tag,
             mood_tag = excluded.mood_tag,
             cadence_chars = excluded.cadence_chars,
             has_glitch = excluded.has_glitch,
             ocr_confidence = COALESCE(excluded.ocr_confidence, ordis_style_quotes.ocr_confidence),
             quality_score = excluded.quality_score,
             seen_count = ordis_style_quotes.seen_count + 1,
             enabled = excluded.enabled,
             user_pinned = excluded.user_pinned,
             content_hash = excluded.content_hash,
             last_seen_at_ms = excluded.last_seen_at_ms",
        params![
            id,
            effective_scope,
            style_profile_id,
            lang,
            source,
            raw_text,
            clean_text,
            glitch_span,
            rhetoric_pattern,
            scene_tag,
            mood_tag,
            cadence_chars,
            if has_glitch { 1 } else { 0 },
            input.ocr_confidence,
            quality_score,
            if enabled { 1 } else { 0 },
            if user_pinned { 1 } else { 0 },
            content_hash,
            now_ms,
        ],
    )
    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;

    sync_style_quote_fts_and_vector(
        conn,
        &effective_scope,
        &id,
        &style_profile_id,
        &lang,
        &clean_text,
        &scene_tag,
        &rhetoric_pattern,
        now_ms,
    )?;

    let saved = conn
        .query_row(
            "SELECT id, account_scope, style_profile_id, lang, source, raw_text, clean_text,
                    glitch_span, rhetoric_pattern, scene_tag, mood_tag, cadence_chars,
                    has_glitch, ocr_confidence, quality_score, seen_count, enabled,
                    user_pinned, content_hash, first_seen_at_ms, last_seen_at_ms
             FROM ordis_style_quotes
             WHERE account_scope = ?1 AND id = ?2",
            params![effective_scope, id],
            map_quote_row,
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;

    if source != "seed" {
        let keep_other = max_per_bucket.saturating_sub(1);
        let evicted_ids: Vec<String> = {
            let mut stmt = conn
                .prepare(
                    "SELECT id FROM ordis_style_quotes
                     WHERE account_scope = ?1
                       AND style_profile_id = ?2
                       AND lang = ?3
                       AND source NOT IN ('seed', 'tombstone')
                       AND id != ?5
                     ORDER BY user_pinned DESC, seen_count DESC, quality_score DESC, last_seen_at_ms DESC
                     LIMIT -1 OFFSET ?4",
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            let rows = stmt
                .query_map(
                    params![effective_scope, style_profile_id, lang, keep_other, &id],
                    |r| r.get::<_, String>(0),
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            let mut ids = Vec::new();
            for row in rows {
                ids.push(
                    row.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?,
                );
            }
            ids
        };
        for evicted_id in evicted_ids {
            conn.execute(
                "DELETE FROM ordis_style_quotes WHERE account_scope = ?1 AND id = ?2",
                params![effective_scope, evicted_id],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
            conn.execute(
                "DELETE FROM ordis_style_quotes_fts WHERE account_scope = ?1 AND quote_id = ?2",
                params![effective_scope, evicted_id],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
            conn.execute(
                "DELETE FROM ordis_style_quote_vectors WHERE account_scope = ?1 AND quote_id = ?2",
                params![effective_scope, evicted_id],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        }
    }

    Ok(saved)
}

fn upsert_style_quote_inner(
    conn: &Connection,
    scope: &str,
    input: &StyleQuoteUpsertInput,
    allow_global_seed: bool,
) -> Result<StyleQuoteRecord, String> {
    upsert_style_quote_inner_with_cap(conn, scope, input, allow_global_seed, MAX_QUOTES_PER_BUCKET)
}

impl AssistantSessionStore {
    pub fn style_profile_get(
        &self,
        scope: Option<&str>,
        profile_id: &str,
        lang: &str,
    ) -> Result<Option<StyleProfileOverrideRecord>, String> {
        let safe_scope = sanitize_scope(scope);
        let safe_profile = normalize_profile_id(profile_id);
        let safe_lang = normalize_lang(lang);
        let conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        conn.query_row(
            "SELECT profile_id, account_scope, display_name, lang, style_dna_version,
                    voice_rules_text, anti_slop_json, enable_style_rag, observer_enabled,
                    observer_speaker, updated_at_ms
             FROM ordis_style_profiles
             WHERE profile_id = ?1
               AND lang = ?2
               AND account_scope IN (?3, ?4)
             ORDER BY CASE WHEN account_scope = ?3 THEN 0 ELSE 1 END ASC
             LIMIT 1",
            params![safe_profile, safe_lang, safe_scope, GLOBAL_STYLE_SCOPE],
            |r| {
                Ok(StyleProfileOverrideRecord {
                    profile_id: r.get(0)?,
                    account_scope: r.get(1)?,
                    display_name: r.get(2)?,
                    lang: r.get(3)?,
                    style_dna_version: r.get(4)?,
                    voice_rules_text: r.get(5)?,
                    anti_slop_json: r.get(6)?,
                    enable_style_rag: r.get::<_, i64>(7)? != 0,
                    observer_enabled: r.get::<_, i64>(8)? != 0,
                    observer_speaker: r.get(9)?,
                    updated_at_ms: r.get(10)?,
                })
            },
        )
        .optional()
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))
    }

    pub fn style_profile_upsert(
        &self,
        scope: Option<&str>,
        input: &StyleProfileUpsertInput,
    ) -> Result<StyleProfileOverrideRecord, String> {
        let safe_scope = sanitize_scope(scope);
        if safe_scope == GLOBAL_STYLE_SCOPE {
            return Err(crate::i18n_error::code("ACCOUNT_SCOPE_INVALID"));
        }
        let safe_profile = normalize_profile_id(&input.profile_id);
        let safe_lang = normalize_lang(&input.lang);
        let display_name: String = input.display_name.trim().chars().take(80).collect();
        let version: String = input
            .style_dna_version
            .as_deref()
            .unwrap_or("v1.0")
            .trim()
            .chars()
            .take(32)
            .collect();
        let rules: String = input.voice_rules_text.trim().chars().take(4000).collect();
        let anti_slop = input
            .anti_slop_json
            .as_deref()
            .unwrap_or("[]")
            .trim()
            .to_string();
        let enable_rag = input.enable_style_rag.unwrap_or(safe_profile != "concise");
        let observer_enabled = input.observer_enabled.unwrap_or(false);
        let observer_speaker = input
            .observer_speaker
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(48).collect::<String>());
        let now_ms = style_now_ms();

        let conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        conn.execute(
            "INSERT INTO ordis_style_profiles (
                 profile_id, account_scope, display_name, lang, style_dna_version,
                 voice_rules_text, anti_slop_json, enable_style_rag, observer_enabled,
                 observer_speaker, updated_at_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
             ON CONFLICT(profile_id, account_scope, lang) DO UPDATE SET
                 display_name = excluded.display_name,
                 style_dna_version = excluded.style_dna_version,
                 voice_rules_text = excluded.voice_rules_text,
                 anti_slop_json = excluded.anti_slop_json,
                 enable_style_rag = excluded.enable_style_rag,
                 observer_enabled = excluded.observer_enabled,
                 observer_speaker = excluded.observer_speaker,
                 updated_at_ms = excluded.updated_at_ms",
            params![
                safe_profile,
                safe_scope,
                display_name,
                safe_lang,
                version,
                rules,
                anti_slop,
                if enable_rag { 1 } else { 0 },
                if observer_enabled { 1 } else { 0 },
                observer_speaker,
                now_ms,
            ],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;

        Ok(StyleProfileOverrideRecord {
            profile_id: safe_profile,
            account_scope: safe_scope,
            display_name,
            lang: safe_lang,
            style_dna_version: version,
            voice_rules_text: rules,
            anti_slop_json: anti_slop,
            enable_style_rag: enable_rag,
            observer_enabled,
            observer_speaker,
            updated_at_ms: now_ms,
        })
    }

    pub fn style_quote_seed_batch(
        &self,
        scope: Option<&str>,
        inputs: &[StyleQuoteUpsertInput],
    ) -> Result<usize, String> {
        let safe_scope = sanitize_scope(scope);
        let mut conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        let mut tx = conn
            .transaction()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        let mut count = 0usize;
        for item in inputs.iter().take(200) {
            let sp = tx
                .savepoint()
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
            if upsert_style_quote_inner(&sp, &safe_scope, item, true).is_ok() {
                sp.commit()
                    .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
                count += 1;
            }
        }
        tx.commit()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        Ok(count)
    }

    pub fn style_quote_upsert(
        &self,
        scope: Option<&str>,
        input: &StyleQuoteUpsertInput,
    ) -> Result<StyleQuoteRecord, String> {
        let safe_scope = sanitize_scope(scope);
        let mut conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        let tx = conn
            .transaction()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        let saved = upsert_style_quote_inner(&tx, &safe_scope, input, false)?;
        tx.commit()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        Ok(saved)
    }

    pub fn style_quote_search(
        &self,
        scope: Option<&str>,
        style_profile_id: &str,
        lang: &str,
        query: &str,
        preferred_scene: Option<&str>,
        preferred_mood: Option<&str>,
        limit: u32,
    ) -> Result<Vec<StyleQuoteSearchHit>, String> {
        let safe_scope = sanitize_scope(scope);
        let safe_profile = normalize_profile_id(style_profile_id);
        let safe_lang = normalize_lang(lang);
        let cap = limit.clamp(1, 20) as usize;
        let conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;

        let mut quotes_by_key: HashMap<(String, String), StyleQuoteRecord> = HashMap::new();
        {
            let mut stmt = conn
                .prepare(
                "SELECT q.id, q.account_scope, q.style_profile_id, q.lang, q.source, q.raw_text, q.clean_text,
                        q.glitch_span,
                        COALESCE(ov.rhetoric_pattern, q.rhetoric_pattern),
                        COALESCE(ov.scene_tag, q.scene_tag),
                        q.mood_tag, q.cadence_chars,
                        q.has_glitch, q.ocr_confidence, q.quality_score, q.seen_count,
                        COALESCE(ov.enabled, q.enabled),
                        COALESCE(ov.user_pinned, q.user_pinned),
                        q.content_hash, q.first_seen_at_ms, q.last_seen_at_ms
                 FROM ordis_style_quotes q
                 LEFT JOIN ordis_style_seed_overrides ov
                   ON ov.account_scope = ?1
                  AND ov.quote_id = q.id
                  AND q.account_scope = ?2
                  AND ?1 != ?2
                 WHERE q.account_scope IN (?1, ?2)
                   AND q.style_profile_id = ?3
                   AND q.lang = ?4
                   AND q.source != 'tombstone'
                   AND COALESCE(ov.deleted, 0) = 0
                   AND COALESCE(ov.enabled, q.enabled) = 1",
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            let rows = stmt
                .query_map(
                    params![safe_scope, GLOBAL_STYLE_SCOPE, safe_profile, safe_lang],
                    map_quote_row,
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            for r in rows {
                let q =
                    r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                quotes_by_key.insert((q.account_scope.clone(), q.id.clone()), q);
            }
        }

        if quotes_by_key.is_empty() {
            return Ok(Vec::new());
        }

        let (model_id, query_vec) = embed_local_text_with_model(query);
        let query_norm = l2_norm(&query_vec);
        let mut vec_ranked: Vec<((String, String), f32)> = Vec::new();
        let mut vec_scores: HashMap<(String, String), f32> = HashMap::new();
        if query_norm > 1e-6 {
            let mut stmt = conn
                .prepare(
                    "SELECT v.account_scope, v.quote_id, v.vector_blob, v.vector_norm
                     FROM ordis_style_quote_vectors v
                     JOIN ordis_style_quotes q
                       ON q.account_scope = v.account_scope AND q.id = v.quote_id
                     WHERE q.account_scope IN (?1, ?2)
                       AND q.style_profile_id = ?3
                       AND q.lang = ?4
                       AND q.enabled = 1
                       AND v.model_id = ?5",
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            let rows = stmt
                .query_map(
                    params![safe_scope, GLOBAL_STYLE_SCOPE, safe_profile, safe_lang, model_id],
                    |r| {
                        Ok((
                            r.get::<_, String>(0)?,
                            r.get::<_, String>(1)?,
                            r.get::<_, Vec<u8>>(2)?,
                            r.get::<_, f64>(3)? as f32,
                        ))
                    },
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            for row in rows {
                let (qscope, qid, blob, _norm) =
                    row.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
                let key = (qscope, qid);
                if !quotes_by_key.contains_key(&key) {
                    continue;
                }
                let vec = decode_f32_le(&blob);
                if !vec.is_empty() {
                    let sim = cosine_similarity(&query_vec, &vec);
                    if (sim as f64) >= VECTOR_MATCH_THRESHOLD {
                        vec_scores.insert(key.clone(), sim);
                        vec_ranked.push((key, sim));
                    }
                }
            }
            vec_ranked.sort_by(|a, b| b.1.total_cmp(&a.1));
        }

        let mut fts_ranked: Vec<(String, String)> = Vec::new();
        if let Some(fts_query) = build_fts5_trigram_query(query) {
            if let Ok(mut stmt) = conn.prepare(
                "SELECT account_scope, quote_id
                 FROM ordis_style_quotes_fts
                 WHERE ordis_style_quotes_fts MATCH ?1
                   AND account_scope IN (?2, ?3)
                   AND style_profile_id = ?4
                   AND lang = ?5
                 ORDER BY bm25(ordis_style_quotes_fts) ASC
                 LIMIT 24",
            ) {
                if let Ok(rows) = stmt.query_map(
                    params![
                        fts_query,
                        safe_scope,
                        GLOBAL_STYLE_SCOPE,
                        safe_profile,
                        safe_lang
                    ],
                    |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
                ) {
                    for key in rows.flatten() {
                        if quotes_by_key.contains_key(&key) {
                            fts_ranked.push(key);
                        }
                    }
                }
            }
        }

        let vec_rank_map: HashMap<(&str, &str), usize> = vec_ranked
            .iter()
            .take(24)
            .enumerate()
            .map(|(idx, ((s, id), _))| ((s.as_str(), id.as_str()), idx + 1))
            .collect();
        let fts_rank_map: HashMap<(&str, &str), usize> = fts_ranked
            .iter()
            .enumerate()
            .map(|(idx, (s, id))| ((s.as_str(), id.as_str()), idx + 1))
            .collect();

        let mut scored: Vec<StyleQuoteSearchHit> = Vec::with_capacity(quotes_by_key.len());
        for (key, quote) in quotes_by_key {
            let lookup = (key.0.as_str(), key.1.as_str());
            let v_rank = vec_rank_map.get(&lookup).copied();
            let f_rank = fts_rank_map.get(&lookup).copied();
            let base_rrf = rrf_fuse(f_rank, v_rank, RRF_K) as f64;
            let v_score = vec_scores.get(&key).copied().unwrap_or(0.0) as f64;
            let mut bonus = quote.quality_score * 0.015;
            if quote.user_pinned {
                bonus += 0.012;
            }
            if quote.source == "observed" {
                bonus += 0.006;
            }
            if let Some(scene) = preferred_scene {
                if quote.scene_tag == scene {
                    bonus += 0.025;
                }
            }
            if let Some(mood) = preferred_mood {
                if quote.mood_tag == mood {
                    bonus += 0.012;
                }
            }
            let match_source = match (v_rank.is_some(), f_rank.is_some()) {
                (true, true) => "hybrid",
                (true, false) => "vector",
                (false, true) => "fts",
                (false, false) => "fallback",
            };
            scored.push(StyleQuoteSearchHit {
                quote,
                score: base_rrf + bonus + v_score * 0.02,
                vector_score: v_score,
                match_source: match_source.to_string(),
            });
        }

        scored.sort_by(|a, b| {
            b.score
                .total_cmp(&a.score)
                .then_with(|| b.quote.seen_count.cmp(&a.quote.seen_count))
        });
        scored.truncate(cap);
        Ok(scored)
    }

    pub fn style_quote_list(
        &self,
        scope: Option<&str>,
        style_profile_id: &str,
        lang: &str,
        source: Option<&str>,
        limit: u32,
    ) -> Result<Vec<StyleQuoteRecord>, String> {
        let safe_scope = sanitize_scope(scope);
        let safe_profile = normalize_profile_id(style_profile_id);
        let safe_lang = normalize_lang(lang);
        let cap = limit.clamp(1, 500) as i64;
        let conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;

        let mut out = Vec::new();
        if let Some(src) = source.map(str::trim).filter(|s| !s.is_empty()) {
            let mut stmt = conn
                .prepare(
                    "SELECT q.id, q.account_scope, q.style_profile_id, q.lang, q.source, q.raw_text, q.clean_text,
                            q.glitch_span,
                            COALESCE(ov.rhetoric_pattern, q.rhetoric_pattern),
                            COALESCE(ov.scene_tag, q.scene_tag),
                            q.mood_tag, q.cadence_chars,
                            q.has_glitch, q.ocr_confidence, q.quality_score, q.seen_count,
                            COALESCE(ov.enabled, q.enabled),
                            COALESCE(ov.user_pinned, q.user_pinned),
                            q.content_hash, q.first_seen_at_ms, q.last_seen_at_ms
                     FROM ordis_style_quotes q
                     LEFT JOIN ordis_style_seed_overrides ov
                       ON ov.account_scope = ?1
                      AND ov.quote_id = q.id
                      AND q.account_scope = ?2
                      AND ?1 != ?2
                     WHERE q.account_scope IN (?1, ?2)
                       AND q.style_profile_id = ?3
                       AND q.lang = ?4
                       AND q.source = ?5
                       AND q.source != 'tombstone'
                       AND COALESCE(ov.deleted, 0) = 0
                     ORDER BY COALESCE(ov.user_pinned, q.user_pinned) DESC, q.seen_count DESC, q.last_seen_at_ms DESC
                     LIMIT ?6",
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            let rows = stmt
                .query_map(
                    params![safe_scope, GLOBAL_STYLE_SCOPE, safe_profile, safe_lang, src, cap],
                    map_quote_row,
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            for r in rows {
                out.push(r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?);
            }
        } else {
            let mut stmt = conn
                .prepare(
                    "SELECT q.id, q.account_scope, q.style_profile_id, q.lang, q.source, q.raw_text, q.clean_text,
                            q.glitch_span,
                            COALESCE(ov.rhetoric_pattern, q.rhetoric_pattern),
                            COALESCE(ov.scene_tag, q.scene_tag),
                            q.mood_tag, q.cadence_chars,
                            q.has_glitch, q.ocr_confidence, q.quality_score, q.seen_count,
                            COALESCE(ov.enabled, q.enabled),
                            COALESCE(ov.user_pinned, q.user_pinned),
                            q.content_hash, q.first_seen_at_ms, q.last_seen_at_ms
                     FROM ordis_style_quotes q
                     LEFT JOIN ordis_style_seed_overrides ov
                       ON ov.account_scope = ?1
                      AND ov.quote_id = q.id
                      AND q.account_scope = ?2
                      AND ?1 != ?2
                     WHERE q.account_scope IN (?1, ?2)
                       AND q.style_profile_id = ?3
                       AND q.lang = ?4
                       AND q.source != 'tombstone'
                       AND COALESCE(ov.deleted, 0) = 0
                     ORDER BY COALESCE(ov.user_pinned, q.user_pinned) DESC,
                              CASE WHEN q.source = 'observed' THEN 0 WHEN q.source = 'curated' THEN 1 ELSE 2 END ASC,
                              q.seen_count DESC, q.last_seen_at_ms DESC
                     LIMIT ?5",
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            let rows = stmt
                .query_map(
                    params![safe_scope, GLOBAL_STYLE_SCOPE, safe_profile, safe_lang, cap],
                    map_quote_row,
                )
                .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
            for r in rows {
                out.push(r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?);
            }
        }
        Ok(out)
    }

    pub fn style_quote_update(
        &self,
        scope: Option<&str>,
        id: &str,
        update: &StyleQuoteUpdateInput,
    ) -> Result<bool, String> {
        let safe_scope = sanitize_scope(scope);
        let mut conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        let tx = conn
            .transaction()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        let existing: Option<(StyleQuoteRecord, bool)> = tx
            .query_row(
                "SELECT q.id, q.account_scope, q.style_profile_id, q.lang, q.source, q.raw_text, q.clean_text,
                        q.glitch_span,
                        COALESCE(ov.rhetoric_pattern, q.rhetoric_pattern),
                        COALESCE(ov.scene_tag, q.scene_tag),
                        q.mood_tag, q.cadence_chars,
                        q.has_glitch, q.ocr_confidence, q.quality_score, q.seen_count,
                        COALESCE(ov.enabled, q.enabled),
                        COALESCE(ov.user_pinned, q.user_pinned),
                        q.content_hash, q.first_seen_at_ms, q.last_seen_at_ms,
                        COALESCE(ov.deleted, 0)
                 FROM ordis_style_quotes q
                 LEFT JOIN ordis_style_seed_overrides ov
                   ON ov.account_scope = ?2
                  AND ov.quote_id = q.id
                  AND q.account_scope = ?3
                  AND ?2 != ?3
                 WHERE q.id = ?1 AND q.account_scope IN (?2, ?3)
                 ORDER BY CASE WHEN q.account_scope = ?2 THEN 0 ELSE 1 END ASC
                 LIMIT 1",
                params![id, safe_scope, GLOBAL_STYLE_SCOPE],
                |r| Ok((map_quote_row(r)?, r.get::<_, i64>(21)? != 0)),
            )
            .optional()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        let Some((prev, deleted)) = existing else {
            return Ok(false);
        };
        if prev.source == "tombstone" || deleted {
            return Ok(false);
        }
        let next_enabled = update.enabled.unwrap_or(prev.enabled);
        let next_pinned = update.user_pinned.unwrap_or(prev.user_pinned);
        let next_scene = update
            .scene_tag
            .as_deref()
            .map(|s| normalize_scene(Some(s)))
            .unwrap_or_else(|| prev.scene_tag.clone());
        let next_rhetoric = update
            .rhetoric_pattern
            .as_deref()
            .map(|r| normalize_rhetoric(Some(r)))
            .unwrap_or_else(|| prev.rhetoric_pattern.clone());
        let index_fields_changed =
            next_scene != prev.scene_tag || next_rhetoric != prev.rhetoric_pattern;
        let is_global_override =
            prev.account_scope == GLOBAL_STYLE_SCOPE && safe_scope != GLOBAL_STYLE_SCOPE;
        let changed = if is_global_override {
            tx.execute(
                "INSERT INTO ordis_style_seed_overrides (
                    account_scope, quote_id, deleted, enabled, user_pinned, scene_tag, rhetoric_pattern, updated_at_ms
                 ) VALUES (?1, ?2, 0, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT(account_scope, quote_id) DO UPDATE SET
                    deleted = 0,
                    enabled = excluded.enabled,
                    user_pinned = excluded.user_pinned,
                    scene_tag = excluded.scene_tag,
                    rhetoric_pattern = excluded.rhetoric_pattern,
                    updated_at_ms = excluded.updated_at_ms",
                params![
                    safe_scope,
                    prev.id,
                    if next_enabled { 1 } else { 0 },
                    if next_pinned { 1 } else { 0 },
                    next_scene,
                    next_rhetoric,
                    style_now_ms(),
                ],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?
        } else {
            tx.execute(
                "UPDATE ordis_style_quotes
                 SET enabled = ?3, user_pinned = ?4, scene_tag = ?5, rhetoric_pattern = ?6
                 WHERE account_scope = ?1 AND id = ?2",
                params![
                    prev.account_scope,
                    prev.id,
                    if next_enabled { 1 } else { 0 },
                    if next_pinned { 1 } else { 0 },
                    next_scene,
                    next_rhetoric,
                ],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?
        };
        if changed > 0 && !is_global_override && index_fields_changed {
            sync_style_quote_fts_and_vector(
                &tx,
                &prev.account_scope,
                &prev.id,
                &prev.style_profile_id,
                &prev.lang,
                &prev.clean_text,
                &next_scene,
                &next_rhetoric,
                style_now_ms(),
            )?;
        }
        tx.commit()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        Ok(changed > 0)
    }

    pub fn style_quote_delete(&self, scope: Option<&str>, id: &str) -> Result<bool, String> {
        let safe_scope = sanitize_scope(scope);
        let mut conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        let tx = conn
            .transaction()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        let existing: Option<(StyleQuoteRecord, bool)> = tx
            .query_row(
                "SELECT q.id, q.account_scope, q.style_profile_id, q.lang, q.source, q.raw_text, q.clean_text,
                        q.glitch_span, q.rhetoric_pattern, q.scene_tag, q.mood_tag, q.cadence_chars,
                        q.has_glitch, q.ocr_confidence, q.quality_score, q.seen_count, q.enabled,
                        q.user_pinned, q.content_hash, q.first_seen_at_ms, q.last_seen_at_ms,
                        COALESCE(ov.deleted, 0)
                 FROM ordis_style_quotes q
                 LEFT JOIN ordis_style_seed_overrides ov
                   ON ov.account_scope = ?2
                  AND ov.quote_id = q.id
                  AND q.account_scope = ?3
                  AND ?2 != ?3
                 WHERE q.id = ?1 AND q.account_scope IN (?2, ?3)
                 ORDER BY CASE WHEN q.account_scope = ?2 THEN 0 ELSE 1 END ASC
                 LIMIT 1",
                params![id, safe_scope, GLOBAL_STYLE_SCOPE],
                |r| Ok((map_quote_row(r)?, r.get::<_, i64>(21)? != 0)),
            )
            .optional()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        let Some((target, already_deleted)) = existing else {
            return Ok(false);
        };
        if target.source == "tombstone" || already_deleted {
            return Ok(false);
        }
        let shadow_global =
            safe_scope != GLOBAL_STYLE_SCOPE && target.account_scope == GLOBAL_STYLE_SCOPE;
        let changed = if shadow_global {
            tx.execute(
                "INSERT INTO ordis_style_seed_overrides (
                    account_scope, quote_id, deleted, enabled, user_pinned, scene_tag, rhetoric_pattern, updated_at_ms
                 ) VALUES (?1, ?2, 1, 0, 0, NULL, NULL, ?3)
                 ON CONFLICT(account_scope, quote_id) DO UPDATE SET
                    deleted = 1,
                    enabled = 0,
                    user_pinned = 0,
                    updated_at_ms = excluded.updated_at_ms",
                params![safe_scope, id, style_now_ms()],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?
        } else {
            tx.execute(
                "DELETE FROM ordis_style_quotes
                 WHERE account_scope = ?1 AND id = ?2",
                params![target.account_scope, id],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?
        };
        if changed > 0 && !shadow_global {
            tx.execute(
                "DELETE FROM ordis_style_quotes_fts WHERE account_scope = ?1 AND quote_id = ?2",
                params![target.account_scope, id],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
            tx.execute(
                "DELETE FROM ordis_style_quote_vectors WHERE account_scope = ?1 AND quote_id = ?2",
                params![target.account_scope, id],
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;
        }
        tx.commit()
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_TX_FAILED", e))?;
        Ok(changed > 0)
    }

    pub fn style_reflection_save(
        &self,
        scope: Option<&str>,
        input: &StyleReflectionSaveInput,
    ) -> Result<StyleReflectionRecord, String> {
        let safe_scope = sanitize_scope(scope);
        if safe_scope == GLOBAL_STYLE_SCOPE {
            return Err(crate::i18n_error::code("ACCOUNT_SCOPE_INVALID"));
        }
        let safe_profile = normalize_profile_id(&input.style_profile_id);
        let safe_lang = normalize_lang(&input.lang);
        let now_ms = style_now_ms();
        let id = input
            .id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty() && s.len() <= 96)
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| format!("sr_{}_{}", safe_profile, now_ms));
        let status = match input.status.as_deref().unwrap_or("draft").trim() {
            "applied" => "applied",
            "dismissed" => "dismissed",
            _ => "draft",
        }
        .to_string();

        let conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        conn.execute(
            "INSERT INTO ordis_style_reflections (
                 id, account_scope, style_profile_id, lang, style_dna_version,
                 observed_quote_count, evaluated_reply_count, metrics_json,
                 ai_slop_findings_json, proposed_rules_json, status, created_at_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
             ON CONFLICT(account_scope, id) DO UPDATE SET
                 style_profile_id = excluded.style_profile_id,
                 lang = excluded.lang,
                 style_dna_version = excluded.style_dna_version,
                 observed_quote_count = excluded.observed_quote_count,
                 evaluated_reply_count = excluded.evaluated_reply_count,
                 metrics_json = excluded.metrics_json,
                 ai_slop_findings_json = excluded.ai_slop_findings_json,
                 proposed_rules_json = excluded.proposed_rules_json,
                 status = excluded.status",
            params![
                id,
                safe_scope,
                safe_profile,
                safe_lang,
                input.style_dna_version.trim(),
                input.observed_quote_count.max(0),
                input.evaluated_reply_count.max(0),
                input.metrics_json,
                input.ai_slop_findings_json,
                input.proposed_rules_json,
                status,
                now_ms,
            ],
        )
        .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_WRITE_FAILED", e))?;

        let saved_created_at_ms = conn
            .query_row(
                "SELECT created_at_ms FROM ordis_style_reflections WHERE account_scope = ?1 AND id = ?2",
                params![safe_scope, id],
                |r| r.get::<_, i64>(0),
            )
            .unwrap_or(now_ms);

        Ok(StyleReflectionRecord {
            id,
            account_scope: safe_scope,
            style_profile_id: safe_profile,
            lang: safe_lang,
            style_dna_version: input.style_dna_version.trim().to_string(),
            observed_quote_count: input.observed_quote_count.max(0),
            evaluated_reply_count: input.evaluated_reply_count.max(0),
            metrics_json: input.metrics_json.clone(),
            ai_slop_findings_json: input.ai_slop_findings_json.clone(),
            proposed_rules_json: input.proposed_rules_json.clone(),
            status,
            created_at_ms: saved_created_at_ms,
        })
    }

    pub fn style_reflection_list(
        &self,
        scope: Option<&str>,
        style_profile_id: &str,
        lang: &str,
        limit: u32,
    ) -> Result<Vec<StyleReflectionRecord>, String> {
        let safe_scope = sanitize_scope(scope);
        let safe_profile = normalize_profile_id(style_profile_id);
        let safe_lang = normalize_lang(lang);
        let cap = limit.clamp(1, 50) as i64;
        let conn = self
            .db
            .lock()
            .map_err(|_| crate::i18n_error::code("ASSISTANT_DB_LOCK_FAILED"))?;
        let mut stmt = conn
            .prepare(
                "SELECT id, account_scope, style_profile_id, lang, style_dna_version,
                        observed_quote_count, evaluated_reply_count, metrics_json,
                        ai_slop_findings_json, proposed_rules_json, status, created_at_ms
                 FROM ordis_style_reflections
                 WHERE account_scope = ?1
                   AND style_profile_id = ?2
                   AND lang = ?3
                 ORDER BY created_at_ms DESC
                 LIMIT ?4",
            )
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        let rows = stmt
            .query_map(params![safe_scope, safe_profile, safe_lang, cap], |r| {
                Ok(StyleReflectionRecord {
                    id: r.get(0)?,
                    account_scope: r.get(1)?,
                    style_profile_id: r.get(2)?,
                    lang: r.get(3)?,
                    style_dna_version: r.get(4)?,
                    observed_quote_count: r.get(5)?,
                    evaluated_reply_count: r.get(6)?,
                    metrics_json: r.get(7)?,
                    ai_slop_findings_json: r.get(8)?,
                    proposed_rules_json: r.get(9)?,
                    status: r.get(10)?,
                    created_at_ms: r.get(11)?,
                })
            })
            .map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| crate::i18n_error::with_detail("ASSISTANT_DB_READ_FAILED", e))?);
        }
        Ok(out)
    }
}

#[tauri::command]
pub async fn ordis_style_profile_get(
    scope: Option<String>,
    profile_id: String,
    lang: String,
    app: tauri::AppHandle,
) -> Result<Option<StyleProfileOverrideRecord>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_style_profile_get");
        let resolved_scope = resolve_style_scope(&app, scope.as_deref())?;
        app.state::<AssistantSessionStore>()
            .style_profile_get(Some(&resolved_scope), &profile_id, &lang)
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn ordis_style_profile_upsert(
    scope: Option<String>,
    profile: StyleProfileUpsertInput,
    app: tauri::AppHandle,
) -> Result<StyleProfileOverrideRecord, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_style_profile_upsert");
        let resolved_scope = resolve_style_scope(&app, scope.as_deref())?;
        let res = app
            .state::<AssistantSessionStore>()
            .style_profile_upsert(Some(&resolved_scope), &profile);
        if res.is_ok() {
            let _ = app.emit(ORDIS_STYLE_UPDATED_EVENT, ());
        }
        res
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn ordis_style_seed_quotes(
    scope: Option<String>,
    quotes: Vec<StyleQuoteUpsertInput>,
    app: tauri::AppHandle,
) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_style_seed_quotes");
        let resolved_scope = resolve_style_scope(&app, scope.as_deref())?;
        app.state::<AssistantSessionStore>()
            .style_quote_seed_batch(Some(&resolved_scope), &quotes)
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn ordis_style_upsert_quote(
    scope: Option<String>,
    quote: StyleQuoteUpsertInput,
    app: tauri::AppHandle,
) -> Result<StyleQuoteRecord, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_style_upsert_quote");
        let resolved_scope = resolve_style_scope(&app, scope.as_deref())?;
        let res = app
            .state::<AssistantSessionStore>()
            .style_quote_upsert(Some(&resolved_scope), &quote);
        if res.is_ok() {
            let _ = app.emit(ORDIS_STYLE_UPDATED_EVENT, ());
        }
        res
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn ordis_style_search_quotes(
    scope: Option<String>,
    style_profile_id: String,
    lang: String,
    query: String,
    preferred_scene: Option<String>,
    preferred_mood: Option<String>,
    limit: Option<u32>,
    app: tauri::AppHandle,
) -> Result<Vec<StyleQuoteSearchHit>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_style_search_quotes");
        let resolved_scope = resolve_style_scope(&app, scope.as_deref())?;
        app.state::<AssistantSessionStore>().style_quote_search(
            Some(&resolved_scope),
            &style_profile_id,
            &lang,
            &query,
            preferred_scene.as_deref(),
            preferred_mood.as_deref(),
            limit.unwrap_or(6),
        )
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn ordis_style_list_quotes(
    scope: Option<String>,
    style_profile_id: String,
    lang: String,
    source: Option<String>,
    limit: Option<u32>,
    app: tauri::AppHandle,
) -> Result<Vec<StyleQuoteRecord>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_style_list_quotes");
        let resolved_scope = resolve_style_scope(&app, scope.as_deref())?;
        app.state::<AssistantSessionStore>().style_quote_list(
            Some(&resolved_scope),
            &style_profile_id,
            &lang,
            source.as_deref(),
            limit.unwrap_or(200),
        )
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn ordis_style_update_quote(
    scope: Option<String>,
    id: String,
    update: StyleQuoteUpdateInput,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_style_update_quote");
        let resolved_scope = resolve_style_scope(&app, scope.as_deref())?;
        let res = app
            .state::<AssistantSessionStore>()
            .style_quote_update(Some(&resolved_scope), &id, &update);
        if matches!(res, Ok(true)) {
            let _ = app.emit(ORDIS_STYLE_UPDATED_EVENT, ());
        }
        res
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn ordis_style_delete_quote(
    scope: Option<String>,
    id: String,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_style_delete_quote");
        let resolved_scope = resolve_style_scope(&app, scope.as_deref())?;
        let res = app
            .state::<AssistantSessionStore>()
            .style_quote_delete(Some(&resolved_scope), &id);
        if matches!(res, Ok(true)) {
            let _ = app.emit(ORDIS_STYLE_UPDATED_EVENT, ());
        }
        res
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn ordis_style_reflection_save(
    scope: Option<String>,
    reflection: StyleReflectionSaveInput,
    app: tauri::AppHandle,
) -> Result<StyleReflectionRecord, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_style_reflection_save");
        let resolved_scope = resolve_style_scope(&app, scope.as_deref())?;
        app.state::<AssistantSessionStore>()
            .style_reflection_save(Some(&resolved_scope), &reflection)
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[tauri::command]
pub async fn ordis_style_reflection_list(
    scope: Option<String>,
    style_profile_id: String,
    lang: String,
    limit: Option<u32>,
    app: tauri::AppHandle,
) -> Result<Vec<StyleReflectionRecord>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_style_reflection_list");
        let resolved_scope = resolve_style_scope(&app, scope.as_deref())?;
        app.state::<AssistantSessionStore>().style_reflection_list(
            Some(&resolved_scope),
            &style_profile_id,
            &lang,
            limit.unwrap_or(20),
        )
    })
    .await
    .map_err(|_| crate::i18n_error::code("ASSISTANT_SESSION_TASK_FAILED"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::semantic_embed::{active_embed_model_id, embed_local_text};
    use std::path::Path;

    fn sample_quote(id: Option<&str>, source: &str, text: &str, scene: &str) -> StyleQuoteUpsertInput {
        StyleQuoteUpsertInput {
            id: id.map(ToOwned::to_owned),
            style_profile_id: "ordis".into(),
            lang: "zh".into(),
            source: source.into(),
            raw_text: text.into(),
            clean_text: None,
            glitch_span: None,
            rhetoric_pattern: Some("overprotective".into()),
            scene_tag: Some(scene.into()),
            mood_tag: Some("comforting".into()),
            ocr_confidence: if source == "observed" { Some(0.91) } else { None },
            quality_score: None,
            enabled: Some(true),
            user_pinned: Some(false),
        }
    }

    #[test]
    fn style_profile_and_quote_seed_search_round_trip() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        let saved = store
            .style_profile_upsert(
                Some("acc-1"),
                &StyleProfileUpsertInput {
                    profile_id: "ordis".into(),
                    display_name: "中枢 Ordis".into(),
                    lang: "zh".into(),
                    style_dna_version: Some("v1.1".into()),
                    voice_rules_text: "保持冷面护主节奏".into(),
                    anti_slop_json: Some("[\"很高兴为您\"]".into()),
                    enable_style_rag: Some(true),
                    observer_enabled: Some(true),
                    observer_speaker: Some("ordis".into()),
                },
            )
            .unwrap();
        assert_eq!(saved.style_dna_version, "v1.1");
        let loaded = store
            .style_profile_get(Some("acc-1"), "ordis", "zh")
            .unwrap()
            .unwrap();
        assert_eq!(loaded.observer_speaker.as_deref(), Some("ordis"));

        let seeds = vec![
            sample_quote(
                Some("seed_1"),
                "seed",
                "指挥官，铸造厂里的装备已经完工了，Ordis 差点先试穿。",
                "foundry",
            ),
            sample_quote(
                Some("seed_2"),
                "seed",
                "失手一次不算什么，指挥官，先歇口气。",
                "defeat_comfort",
            ),
        ];
        assert_eq!(store.style_quote_seed_batch(Some("acc-1"), &seeds).unwrap(), 2);
        assert_eq!(store.style_quote_seed_batch(Some("acc-1"), &seeds).unwrap(), 2);

        let listed = store
            .style_quote_list(Some("acc-1"), "ordis", "zh", None, 20)
            .unwrap();
        assert_eq!(listed.len(), 2);

        let hits = store
            .style_quote_search(
                Some("acc-1"),
                "ordis",
                "zh",
                "铸造厂装备完工",
                Some("foundry"),
                None,
                2,
            )
            .unwrap();
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0].quote.id, "seed_1");

        assert!(store
            .style_quote_update(
                Some("acc-1"),
                "seed_1",
                &StyleQuoteUpdateInput {
                    enabled: Some(false),
                    user_pinned: None,
                    scene_tag: None,
                    rhetoric_pattern: None,
                },
            )
            .unwrap());
        let after_disable = store
            .style_quote_search(Some("acc-1"), "ordis", "zh", "铸造厂", Some("foundry"), None, 2)
            .unwrap();
        assert_eq!(after_disable.len(), 1);
        assert_eq!(after_disable[0].quote.id, "seed_2");
    }

    #[test]
    fn observed_quotes_dedup_exact_and_near_ocr_variants() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        let first = store
            .style_quote_upsert(
                Some("acc-2"),
                &sample_quote(
                    None,
                    "observed",
                    "ORDIS: 指挥官，请务必平安无事地返回轨道舱。",
                    "mission_return",
                ),
            )
            .unwrap();
        assert_eq!(first.seen_count, 1);
        assert!(!first.clean_text.starts_with("ORDIS:"));

        let exact_again = store
            .style_quote_upsert(
                Some("acc-2"),
                &sample_quote(
                    None,
                    "observed",
                    "指挥官，请务必平安无事地返回轨道舱！",
                    "mission_return",
                ),
            )
            .unwrap();
        assert_eq!(exact_again.id, first.id);
        assert_eq!(exact_again.seen_count, 2);

        let all = store
            .style_quote_list(Some("acc-2"), "ordis", "zh", Some("observed"), 20)
            .unwrap();
        assert_eq!(all.len(), 1);
    }

    #[test]
    fn style_reflection_save_and_list() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        let saved = store
            .style_reflection_save(
                Some("acc-3"),
                &StyleReflectionSaveInput {
                    id: None,
                    style_profile_id: "ordis".into(),
                    lang: "zh".into(),
                    style_dna_version: "v1.0".into(),
                    observed_quote_count: 18,
                    evaluated_reply_count: 25,
                    metrics_json: "{\"aiSlopReplyRate\":0.04}".into(),
                    ai_slop_findings_json: "[]".into(),
                    proposed_rules_json: "[\"保持短句\"]".into(),
                    status: None,
                },
            )
            .unwrap();
        assert_eq!(saved.status, "draft");
        let list = store
            .style_reflection_list(Some("acc-3"), "ordis", "zh", 10)
            .unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, saved.id);
    }

    #[test]
    fn idempotent_migration_upgrades_legacy_single_pk_tables_preserving_all_rows_and_fks() {
        let dir = std::env::temp_dir().join(format!(
            "tennoledger-style-migrate-{}-{}",
            std::process::id(),
            style_now_ms()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("legacy-style.sqlite3");

        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(
                "PRAGMA foreign_keys = ON;
                 CREATE TABLE ordis_style_quotes (
                     id               TEXT PRIMARY KEY,
                     account_scope    TEXT NOT NULL,
                     style_profile_id TEXT NOT NULL DEFAULT 'ordis',
                     lang             TEXT NOT NULL,
                     source           TEXT NOT NULL,
                     raw_text         TEXT NOT NULL,
                     clean_text       TEXT NOT NULL,
                     glitch_span      TEXT,
                     rhetoric_pattern TEXT NOT NULL DEFAULT 'deadpan',
                     scene_tag        TEXT NOT NULL DEFAULT 'orbiter_idle',
                     mood_tag         TEXT NOT NULL DEFAULT 'idle',
                     cadence_chars    INTEGER NOT NULL DEFAULT 0,
                     has_glitch       INTEGER NOT NULL DEFAULT 0,
                     ocr_confidence   REAL,
                     quality_score    REAL NOT NULL DEFAULT 0.8,
                     seen_count       INTEGER NOT NULL DEFAULT 1,
                     enabled          INTEGER NOT NULL DEFAULT 1,
                     user_pinned      INTEGER NOT NULL DEFAULT 0,
                     content_hash     TEXT NOT NULL,
                     first_seen_at_ms INTEGER NOT NULL,
                     last_seen_at_ms  INTEGER NOT NULL,
                     UNIQUE(account_scope, style_profile_id, lang, content_hash)
                 );
                 CREATE INDEX idx_ordis_style_quotes_lookup
                     ON ordis_style_quotes(style_profile_id, lang, enabled, scene_tag, mood_tag);
                 CREATE TABLE ordis_style_quote_vectors (
                     quote_id      TEXT NOT NULL,
                     model_id      TEXT NOT NULL,
                     dim           INTEGER NOT NULL,
                     vector_blob   BLOB NOT NULL,
                     vector_norm   REAL NOT NULL,
                     updated_at_ms INTEGER NOT NULL,
                     PRIMARY KEY (quote_id, model_id),
                     FOREIGN KEY (quote_id) REFERENCES ordis_style_quotes(id) ON DELETE CASCADE
                 );
                 CREATE VIRTUAL TABLE ordis_style_quotes_fts USING fts5(
                     quote_id UNINDEXED,
                     style_profile_id UNINDEXED,
                     lang UNINDEXED,
                     clean_text,
                     scene_tag,
                     rhetoric_pattern,
                     tokenize='trigram'
                 );
                 CREATE TABLE ordis_style_reflections (
                     id                    TEXT PRIMARY KEY,
                     account_scope         TEXT NOT NULL,
                     style_profile_id      TEXT NOT NULL DEFAULT 'ordis',
                     lang                  TEXT NOT NULL,
                     style_dna_version     TEXT NOT NULL,
                     observed_quote_count  INTEGER NOT NULL,
                     evaluated_reply_count INTEGER NOT NULL,
                     metrics_json          TEXT NOT NULL,
                     ai_slop_findings_json TEXT NOT NULL,
                     proposed_rules_json   TEXT NOT NULL,
                     status                TEXT NOT NULL DEFAULT 'draft',
                     created_at_ms         INTEGER NOT NULL
                 );",
            )
            .unwrap();

            let text_a = "指挥官，旧版铸造厂语录必须完整迁移。";
            let hash_a = compute_content_hash("ordis", "zh", text_a);
            let vec_a = embed_local_text(&format!("{text_a} foundry overprotective"));
            let norm_a = l2_norm(&vec_a) as f64;
            let blob_a = encode_f32_le(&vec_a);
            let model_id = active_embed_model_id();

            conn.execute(
                "INSERT INTO ordis_style_quotes (
                     id, account_scope, style_profile_id, lang, source, raw_text, clean_text,
                     glitch_span, rhetoric_pattern, scene_tag, mood_tag, cadence_chars,
                     has_glitch, ocr_confidence, quality_score, seen_count, enabled,
                     user_pinned, content_hash, first_seen_at_ms, last_seen_at_ms
                 ) VALUES (?1, 'acc-legacy', 'ordis', 'zh', 'observed', ?2, ?2, NULL,
                     'overprotective', 'foundry', 'proud', 16, 0, 0.9, 0.85, 3, 1, 1, ?3, 1000, 2000)",
                params!["legacy_q1", text_a, hash_a],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO ordis_style_quote_vectors (
                     quote_id, model_id, dim, vector_blob, vector_norm, updated_at_ms
                 ) VALUES ('legacy_q1', ?1, ?2, ?3, ?4, 2000)",
                params![model_id, vec_a.len() as i64, blob_a, norm_a],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO ordis_style_quotes_fts (
                     quote_id, style_profile_id, lang, clean_text, scene_tag, rhetoric_pattern
                 ) VALUES ('legacy_q1', 'ordis', 'zh', ?1, 'foundry', 'overprotective')",
                params![text_a],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO ordis_style_reflections (
                     id, account_scope, style_profile_id, lang, style_dna_version,
                     observed_quote_count, evaluated_reply_count, metrics_json,
                     ai_slop_findings_json, proposed_rules_json, status, created_at_ms
                 ) VALUES ('legacy_r1', 'acc-legacy', 'ordis', 'zh', 'v1.0', 5, 8, '{}', '[]', '[]', 'applied', 1500)",
                [],
            )
            .unwrap();

            // Run migration twice to prove strict idempotency.
            init_style_tables(&conn).unwrap();
            init_style_tables(&conn).unwrap();

            assert_eq!(
                table_pk_columns(&conn, "ordis_style_quotes").unwrap(),
                vec!["account_scope".to_string(), "id".to_string()]
            );
            assert_eq!(
                table_pk_columns(&conn, "ordis_style_reflections").unwrap(),
                vec!["account_scope".to_string(), "id".to_string()]
            );
            assert!(table_has_column(&conn, "ordis_style_quote_vectors", "account_scope").unwrap());
            assert!(table_has_column(&conn, "ordis_style_quotes_fts", "account_scope").unwrap());
            assert_eq!(
                index_first_column(&conn, "idx_ordis_style_quotes_lookup").unwrap().as_deref(),
                Some("account_scope")
            );
            let fk_violations: i64 = conn
                .prepare("PRAGMA foreign_key_check")
                .unwrap()
                .query_map([], |_| Ok(1i64))
                .unwrap()
                .count() as i64;
            assert_eq!(fk_violations, 0);
        }

        // Open via AssistantSessionStore and verify all migrated rows, vectors, FTS, and reflections survived.
        let store = AssistantSessionStore::open(&db_path).unwrap();
        let listed = store
            .style_quote_list(Some("acc-legacy"), "ordis", "zh", None, 20)
            .unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, "legacy_q1");
        assert_eq!(listed[0].seen_count, 3);

        let hits = store
            .style_quote_search(Some("acc-legacy"), "ordis", "zh", "旧版铸造厂语录", Some("foundry"), None, 5)
            .unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].quote.id, "legacy_q1");
        assert!(hits[0].match_source == "hybrid" || hits[0].match_source == "fts");

        let refs = store
            .style_reflection_list(Some("acc-legacy"), "ordis", "zh", 10)
            .unwrap();
        assert_eq!(refs.len(), 1);
        assert_eq!(refs[0].id, "legacy_r1");
        assert_eq!(refs[0].status, "applied");

        drop(store);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn cross_account_colliding_quotes_and_reflections_stay_isolated() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        let shared_text = "指挥官，所有战甲系统已校准完毕，请随时出发。";

        // Seed global, Account A, and Account B with identical text (auto-ID) and explicit colliding IDs.
        assert_eq!(
            store
                .style_quote_seed_batch(
                    Some("acc-a"),
                    &[sample_quote(None, "seed", shared_text, "arsenal")]
                )
                .unwrap(),
            1
        );
        let auto_a = store
            .style_quote_upsert(
                Some("acc-a"),
                &sample_quote(None, "curated", shared_text, "arsenal"),
            )
            .unwrap();
        let auto_b = store
            .style_quote_upsert(
                Some("acc-b"),
                &sample_quote(None, "observed", shared_text, "arsenal"),
            )
            .unwrap();
        assert_eq!(auto_a.id, auto_b.id);
        assert_eq!(auto_a.account_scope, "acc-a");
        assert_eq!(auto_b.account_scope, "acc-b");

        let explicit_a = store
            .style_quote_upsert(
                Some("acc-a"),
                &sample_quote(Some("shared_custom_id"), "curated", "甲号账户专属台词记录。", "foundry"),
            )
            .unwrap();
        let explicit_b = store
            .style_quote_upsert(
                Some("acc-b"),
                &sample_quote(Some("shared_custom_id"), "curated", "乙号账户专属台词记录。", "foundry"),
            )
            .unwrap();
        assert_eq!(explicit_a.id, "shared_custom_id");
        assert_eq!(explicit_b.id, "shared_custom_id");

        let list_a = store.style_quote_list(Some("acc-a"), "ordis", "zh", None, 20).unwrap();
        let list_b = store.style_quote_list(Some("acc-b"), "ordis", "zh", None, 20).unwrap();
        // Each account sees global seed + its own auto_id + its own explicit_id = 3 rows.
        assert_eq!(list_a.len(), 3);
        assert_eq!(list_b.len(), 3);
        assert!(list_a.iter().any(|q| q.account_scope == GLOBAL_STYLE_SCOPE));
        assert!(list_a.iter().any(|q| q.account_scope == "acc-a" && q.clean_text.contains("甲号")));
        assert!(!list_a.iter().any(|q| q.clean_text.contains("乙号")));
        assert!(list_b.iter().any(|q| q.account_scope == "acc-b" && q.clean_text.contains("乙号")));
        assert!(!list_b.iter().any(|q| q.clean_text.contains("甲号")));

        // Deleting Account A's colliding ID must not delete Account B's row or vector.
        assert!(store.style_quote_delete(Some("acc-a"), "shared_custom_id").unwrap());
        let list_b_after = store.style_quote_list(Some("acc-b"), "ordis", "zh", None, 20).unwrap();
        assert!(list_b_after.iter().any(|q| q.id == "shared_custom_id" && q.clean_text.contains("乙号")));

        // Reflections with identical explicit ID stay isolated across accounts.
        let refl = |status: &str| StyleReflectionSaveInput {
            id: Some("refl_shared".into()),
            style_profile_id: "ordis".into(),
            lang: "zh".into(),
            style_dna_version: "v1.0".into(),
            observed_quote_count: 10,
            evaluated_reply_count: 12,
            metrics_json: "{}".into(),
            ai_slop_findings_json: "[]".into(),
            proposed_rules_json: "[]".into(),
            status: Some(status.into()),
        };
        store.style_reflection_save(Some("acc-a"), &refl("applied")).unwrap();
        store.style_reflection_save(Some("acc-b"), &refl("dismissed")).unwrap();
        let refs_a = store.style_reflection_list(Some("acc-a"), "ordis", "zh", 10).unwrap();
        let refs_b = store.style_reflection_list(Some("acc-b"), "ordis", "zh", 10).unwrap();
        assert_eq!(refs_a.len(), 1);
        assert_eq!(refs_a[0].status, "applied");
        assert_eq!(refs_b.len(), 1);
        assert_eq!(refs_b[0].status, "dismissed");
    }

    #[test]
    fn retention_eviction_and_quote_update_sync_fts_and_vectors() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        {
            let mut conn = store.db.lock().unwrap();
            let tx = conn.transaction().unwrap();
            for (id, text, quality) in [
                ("evict_2", "第三条低分临时语录，应当被淘汰。", 0.20),
                ("evict_0", "第一条高分核心语录，永远保留。", 0.99),
                ("evict_1", "第二条中分稳定语录，保持启用。", 0.85),
            ] {
                let mut input = sample_quote(Some(id), "curated", text, "foundry");
                input.quality_score = Some(quality);
                upsert_style_quote_inner_with_cap(&tx, "acc-evict", &input, false, 2).unwrap();
            }
            tx.commit().unwrap();

            let fts_evicted: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM ordis_style_quotes_fts WHERE account_scope = 'acc-evict' AND quote_id = 'evict_2'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            let vec_evicted: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM ordis_style_quote_vectors WHERE account_scope = 'acc-evict' AND quote_id = 'evict_2'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(fts_evicted, 0, "evicted quote must be purged from FTS5");
            assert_eq!(vec_evicted, 0, "evicted quote must be purged from vectors");
        }

        // Updating scene_tag and rhetoric_pattern transactionally re-syncs FTS5 & vectors.
        assert!(store
            .style_quote_update(
                Some("acc-evict"),
                "evict_0",
                &StyleQuoteUpdateInput {
                    enabled: None,
                    user_pinned: None,
                    scene_tag: Some("rare_drop".into()),
                    rhetoric_pattern: Some("lore_slip".into()),
                },
            )
            .unwrap());

        let conn = store.db.lock().unwrap();
        let new_tag_hits: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM ordis_style_quotes_fts WHERE ordis_style_quotes_fts MATCH 'rare_drop' AND account_scope = 'acc-evict' AND quote_id = 'evict_0'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let old_tag_hits: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM ordis_style_quotes_fts WHERE ordis_style_quotes_fts MATCH 'foundry' AND account_scope = 'acc-evict' AND quote_id = 'evict_0'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(new_tag_hits, 1);
        assert_eq!(old_tag_hits, 0);
    }

    #[test]
    fn active_scope_guard_rejects_mismatch_invalid_and_global_writes() {
        let active = "acct-v1-aaaa1111bbbb2222";
        let other = "acct-v1-cccc3333dddd4444";

        assert_eq!(resolve_style_scope_checked(Some(active), None).unwrap(), active);
        assert_eq!(resolve_style_scope_checked(Some(active), Some(active)).unwrap(), active);
        assert_eq!(
            resolve_style_scope_checked(Some(active), Some(other)).unwrap_err(),
            crate::i18n_error::code("ACCOUNT_SCOPE_MISMATCH")
        );
        for invalid in ["", "   ", GLOBAL_STYLE_SCOPE, "../escape", "bad scope"] {
            assert_eq!(
                resolve_style_scope_checked(Some(active), Some(invalid)).unwrap_err(),
                crate::i18n_error::code("ACCOUNT_SCOPE_INVALID"),
                "expected invalid scope rejection for {invalid:?}"
            );
        }
        assert_eq!(
            resolve_style_scope_checked(None, None).unwrap_err(),
            crate::i18n_error::code("ACCOUNT_SCOPE_INVALID")
        );

        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        assert_eq!(
            store
                .style_quote_upsert(
                    Some(active),
                    &sample_quote(None, "seed", "尝试通过普通写入接口污染全局种子。", "foundry"),
                )
                .unwrap_err(),
            crate::i18n_error::code("ACCOUNT_SCOPE_INVALID")
        );
        assert_eq!(
            store
                .style_quote_upsert(
                    Some(GLOBAL_STYLE_SCOPE),
                    &sample_quote(None, "curated", "尝试直接写入全局作用域。", "foundry"),
                )
                .unwrap_err(),
            crate::i18n_error::code("ACCOUNT_SCOPE_INVALID")
        );
    }

    #[test]
    fn account_a_mutating_or_deleting_global_seed_must_not_affect_account_b() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        store
            .style_quote_seed_batch(
                Some("acct-a"),
                &[sample_quote(
                    Some("seed_iso_1"),
                    "seed",
                    "指挥官，铸造厂完工了。",
                    "foundry",
                )],
            )
            .unwrap();
        assert!(store
            .style_quote_update(
                Some("acct-a"),
                "seed_iso_1",
                &StyleQuoteUpdateInput {
                    enabled: Some(true),
                    user_pinned: Some(true),
                    scene_tag: None,
                    rhetoric_pattern: None,
                },
            )
            .unwrap());
        let b_after_update = store
            .style_quote_list(Some("acct-b"), "ordis", "zh", None, 20)
            .unwrap();
        let b_seed = b_after_update.iter().find(|q| q.id == "seed_iso_1").unwrap();
        assert!(!b_seed.user_pinned);

        assert!(store.style_quote_delete(Some("acct-a"), "seed_iso_1").unwrap());
        let a_after_delete = store
            .style_quote_list(Some("acct-a"), "ordis", "zh", None, 20)
            .unwrap();
        assert!(!a_after_delete.iter().any(|q| q.id == "seed_iso_1"));

        let b_after_delete = store
            .style_quote_list(Some("acct-b"), "ordis", "zh", None, 20)
            .unwrap();
        assert!(b_after_delete
            .iter()
            .any(|q| q.id == "seed_iso_1" && q.enabled));
    }

    #[test]
    fn upsert_never_evicts_just_inserted_quote_when_bucket_is_full() {
        let store = AssistantSessionStore::open(std::path::Path::new(":memory:")).unwrap();
        let conn = store.db.lock().unwrap();
        for (id, text, quality) in [
            ("q-hi-1", "指挥官，第一条高分语录。", 0.99),
            ("q-hi-2", "指挥官，第二条高分语录。", 0.98),
        ] {
            let mut input = sample_quote(Some(id), "observed", text, "orbiter");
            input.quality_score = Some(quality);
            input.user_pinned = Some(true);
            upsert_style_quote_inner_with_cap(&conn, "acc-cap", &input, false, 2).unwrap();
        }
        let mut incoming = sample_quote(Some("q-new-3"), "observed", "指挥官，新观察到的语录。", "orbiter");
        incoming.quality_score = Some(0.50);
        incoming.user_pinned = Some(false);
        let saved = upsert_style_quote_inner_with_cap(&conn, "acc-cap", &incoming, false, 2).unwrap();
        assert_eq!(saved.id, "q-new-3");

        let exists: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM ordis_style_quotes WHERE account_scope = 'acc-cap' AND id = 'q-new-3'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(exists, 1);
        let total: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM ordis_style_quotes WHERE account_scope = 'acc-cap'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(total, 2);
    }

    #[test]
    fn global_seed_override_never_conflicts_with_account_quote_or_swallows_upserts() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        let text = "指挥官，您的铸造厂刚刚完成了一项制造任务。";
        store
            .style_quote_seed_batch(
                Some("acc-1"),
                &[sample_quote(Some("seed_dup_1"), "seed", text, "foundry")],
            )
            .unwrap();
        let observed = store
            .style_quote_upsert(
                Some("acc-1"),
                &sample_quote(Some("obs_dup_1"), "observed", text, "foundry"),
            )
            .unwrap();
        assert_eq!(observed.source, "observed");
        assert!(store
            .style_quote_update(
                Some("acc-1"),
                "seed_dup_1",
                &StyleQuoteUpdateInput {
                    enabled: Some(false),
                    user_pinned: Some(true),
                    scene_tag: Some("rare_drop".into()),
                    rhetoric_pattern: None,
                },
            )
            .unwrap());

        let text2 = "指挥官，新的虚空遗物开启结果已记录。";
        store
            .style_quote_seed_batch(
                Some("acc-1"),
                &[sample_quote(Some("seed_dup_2"), "seed", text2, "relic")],
            )
            .unwrap();
        assert!(store
            .style_quote_update(
                Some("acc-1"),
                "seed_dup_2",
                &StyleQuoteUpdateInput {
                    enabled: Some(false),
                    user_pinned: None,
                    scene_tag: None,
                    rhetoric_pattern: None,
                },
            )
            .unwrap());
        let curated = store
            .style_quote_upsert(
                Some("acc-1"),
                &sample_quote(Some("cur_dup_2"), "curated", text2, "relic"),
            )
            .unwrap();
        assert_eq!(curated.source, "curated");
        assert!(curated.enabled);
    }

    #[test]
    fn deleted_global_seed_survives_bucket_eviction_reembed_and_does_not_crowd_vector_search() {
        let store = AssistantSessionStore::open(Path::new(":memory:")).unwrap();
        let mut seeds = Vec::new();
        for i in 0..26 {
            seeds.push(sample_quote(
                Some(&format!("seed_del_{i}")),
                "seed",
                &format!("指挥官，铸造厂核心提示第 {i} 号已就绪。"),
                "foundry",
            ));
        }
        store.style_quote_seed_batch(Some("acc-t"), &seeds).unwrap();
        for i in 0..25 {
            assert!(store
                .style_quote_delete(Some("acc-t"), &format!("seed_del_{i}"))
                .unwrap());
        }
        {
            let conn = store.db.lock().unwrap();
            for i in 0..4 {
                let input = sample_quote(
                    Some(&format!("obs_ev_{i}")),
                    "observed",
                    &format!("指挥官，铸造厂专属记录第 {i} 条。"),
                    "foundry",
                );
                upsert_style_quote_inner_with_cap(&conn, "acc-t", &input, false, 2).unwrap();
            }
        }
        let listed = store
            .style_quote_list(Some("acc-t"), "ordis", "zh", None, 100)
            .unwrap();
        assert!(!listed.iter().any(|q| q.id == "seed_del_0"));
        assert!(listed.iter().any(|q| q.id == "seed_del_25"));

        let hits = store
            .style_quote_search(
                Some("acc-t"),
                "ordis",
                "zh",
                "指挥官，铸造厂核心提示",
                Some("foundry"),
                None,
                5,
            )
            .unwrap();
        assert!(!hits.is_empty());
        assert!(hits.iter().all(|h| !h.quote.id.starts_with("seed_del_") || h.quote.id == "seed_del_25"));
    }
}
