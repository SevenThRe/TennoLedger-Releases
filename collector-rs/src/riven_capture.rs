//! Bounded, stateless Riven OCR parsing; no screenshot, inventory or network access.
//! Exact port of `collector/riven_capture.py`.

use crate::relic::{casefold, fuzzy_match_aliases};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::Path;
use std::sync::OnceLock;
use unicode_normalization::UnicodeNormalization;

pub const MAX_BLOCKS: usize = 512;
pub const MAX_TEXT: usize = 180;
pub const MIN_CONFIDENCE: f64 = 0.85;

const PRIME_ONLY_RIVEN_BASES: &[(&str, &[&str])] = &[
    ("reaperprime", &["Reaper", "收割者"]),
    ("euphonaprime", &["Euphona", "悦音"]),
    ("gotvaprime", &["Gotva", "骨葬"]),
];

const UI_JUNK_SUFFIXES: &[&str] = &[
    "keep",
    "accept",
    "cycle",
    "reroll",
    "rank",
    "level",
    "equipped",
    "owned",
    "mod",
    "riven",
    "保留",
    "接受",
    "保留旧属性",
    "接受新属性",
    "保留舊屬性",
    "接受新屬性",
    "洗练",
    "洗炼",
    "重洗",
    "重构",
    "已装备",
    "已擁有",
    "已拥有",
    "段位",
    "等级",
    "等級",
    "裂罅",
    "紫卡",
];

fn private_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)https?://|www\.|\b(?:session|token|authorization|bearer|cookie|password|accountid|whisper|wts|wtb)\b|[\w.+-]+@[\w.-]+")
            .expect("valid private regex")
    })
}

fn stat_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)^([+\-−]|[x×])\s*(\d+(?:[.,]\d+)?)\s*(?:(%)|([ms])\s+|)\s*(.+)$")
            .expect("valid stat regex")
    })
}

fn stat_numeric_g_pct_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^([+\-x×]\s*\d*(?:[.,]\d*)?)g(%)").expect("valid g pct regex"))
}

fn stat_numeric_l_pct_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^([+\-x×]\s*\d*(?:[.,]\d*)?)l(%)").expect("valid l pct regex"))
}

fn stat_label_t0_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)\bt0(\s)").expect("valid t0 regex"))
}

fn stat_suffix_note_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?i)\s*[(（]\s*(?:[x×]\s*2\s+for\s+(?:heavy\s+attacks|bows)|(?:重[击擊](?:[时時])?|[对對]?弓(?:箭|[类類]武器)?(?:[时時])?)[为為]\s*2\s*倍)\s*[)）]\s*$",
        )
        .expect("valid suffix note regex")
    })
}

fn slug_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[a-z0-9_/-]{1,80}$").expect("valid slug regex"))
}

fn ts_labels_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?s)const labels[^=]*=\s*(\{.*?\});").expect("valid ts labels regex"))
}

struct MetadataPatterns {
    mastery_level: Vec<Regex>,
    rank: Vec<Regex>,
    rerolls: Vec<Regex>,
}

fn metadata_patterns() -> &'static MetadataPatterns {
    static PATS: OnceLock<MetadataPatterns> = OnceLock::new();
    PATS.get_or_init(|| MetadataPatterns {
        mastery_level: vec![
            Regex::new(r"(?i)(?:\bMR|Mastery(?:\s*Rank)?|段位(?:需求|要求)?|需求段位)\s*[:：]?\s*(\d{1,3})")
                .unwrap(),
            Regex::new(r"(?i)^(\d{1,3})\s*MR\b").unwrap(),
        ],
        rank: vec![
            Regex::new(r"(?i)(?:MOD\s*Rank|Rank|Level|等级)\s*[:：]?\s*(\d{1,2})(?:\s*/\s*8)?\b")
                .unwrap(),
        ],
        rerolls: vec![
            Regex::new(r"(?i)(?:Re[- ]?rolls?|Rolls|洗练次数|洗炼次数|重构次数|重洗次数)\s*[:：]?\s*(\d{1,7})")
                .unwrap(),
        ],
    })
}

fn html_tag_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"<[^>]+>").expect("valid html tag regex"))
}

fn strip_markup_tags(text: &str) -> Cow<'_, str> {
    html_tag_re().replace_all(text, "")
}

pub fn normalized(text: &str) -> String {
    let cleaned = strip_markup_tags(text);
    let nfkc: String = cleaned.nfkc().collect();
    casefold(&nfkc)
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect()
}

fn valid_suffix(text: &str, allow_spaces: bool) -> bool {
    let s: String = text.nfkc().collect();
    let s = s.trim();
    let char_count = s.chars().count();
    if char_count == 0 || char_count > 80 {
        return false;
    }
    let min_len = if s.is_ascii() { 3 } else { 2 };
    if char_count < min_len {
        return false;
    }
    let first = s.chars().next().unwrap();
    let last = s.chars().last().unwrap();
    if !first.is_alphabetic() || !last.is_alphabetic() {
        return false;
    }
    if !s.chars().all(|c| {
        c.is_alphabetic() || c == '-' || (allow_spaces && c == ' ')
    }) {
        return false;
    }
    let norm = normalized(s);
    !UI_JUNK_SUFFIXES.contains(&norm.as_str())
}

fn read_json_bounded(path: &Path) -> Result<serde_json::Value, String> {
    let meta = std::fs::metadata(path).map_err(|e| e.to_string())?;
    if meta.len() > 32 * 1024 * 1024 {
        return Err("catalog-too-large".into());
    }
    let text = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let trimmed = text.strip_prefix('\u{feff}').unwrap_or(&text);
    serde_json::from_str(trimmed).map_err(|e| e.to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WeaponEntry {
    pub id: String,
    pub name: String,
    pub zh: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttributeEntry {
    pub slug: String,
    pub name: String,
    pub name_zh: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct WeaponSource {
    pub id: Option<String>,
    pub name: Option<String>,
    pub zh: Option<String>,
    #[serde(default)]
    pub aliases: Option<Vec<String>>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct AttributeSource {
    pub slug: Option<String>,
    pub name: Option<String>,
    pub zh: Option<String>,
    #[serde(default)]
    pub aliases: Option<Vec<String>>,
}

pub struct CaptureCatalog {
    pub weapons: BTreeMap<String, WeaponEntry>,
    pub weapon_aliases: HashMap<String, BTreeSet<String>>,
    pub attributes: BTreeMap<String, AttributeEntry>,
    pub attribute_aliases: HashMap<String, BTreeSet<String>>,
}

impl CaptureCatalog {
    pub fn new(
        weapons_src: &[WeaponSource],
        attributes_src: &[AttributeSource],
    ) -> Result<Self, String> {
        if weapons_src.len() > 10000 || attributes_src.len() > 256 {
            return Err("catalog-too-large".into());
        }
        let mut weapons: BTreeMap<String, WeaponEntry> = BTreeMap::new();
        let mut weapon_aliases: HashMap<String, BTreeSet<String>> = HashMap::new();

        for source in weapons_src {
            let (Some(key), Some(name)) = (source.id.as_deref(), source.name.as_deref()) else {
                continue;
            };
            let clean_name = strip_markup_tags(name).trim().to_string();
            if !key.starts_with("/Lotus/")
                || clean_name.is_empty()
                || clean_name.chars().count() > 180
            {
                continue;
            }
            let zh = source
                .zh
                .as_deref()
                .filter(|z| !z.contains('\u{fffd}'))
                .map(|z| strip_markup_tags(z).trim().to_string())
                .filter(|z| !z.is_empty());
            weapons.insert(
                key.to_string(),
                WeaponEntry {
                    id: key.to_string(),
                    name: clean_name.clone(),
                    zh: zh.clone(),
                },
            );
            let mut all_aliases: Vec<&str> = vec![clean_name.as_str()];
            if let Some(ref z) = zh {
                all_aliases.push(z.as_str());
            }
            if let Some(ref extra) = source.aliases {
                for a in extra {
                    all_aliases.push(a.as_str());
                }
            }
            for alias in all_aliases {
                if alias.chars().count() > 180 {
                    continue;
                }
                let norm = normalized(alias);
                let len = norm.chars().count();
                if (2..=180).contains(&len) {
                    weapon_aliases
                        .entry(norm.clone())
                        .or_default()
                        .insert(key.to_string());
                    if let Some(stripped) = norm.strip_prefix("archwing") {
                        let stripped_len = stripped.chars().count();
                        if (2..=180).contains(&stripped_len) {
                            weapon_aliases
                                .entry(stripped.to_string())
                                .or_default()
                                .insert(key.to_string());
                        }
                    }
                }
            }
        }

        for &(prime_key, base_aliases) in PRIME_ONLY_RIVEN_BASES {
            let unique_id = weapon_aliases
                .get(prime_key)
                .filter(|ids| ids.len() == 1)
                .and_then(|ids| ids.iter().next().cloned());
            if let Some(weapon_id) = unique_id {
                let weapon_zh = weapons
                    .get(&weapon_id)
                    .and_then(|w| w.zh.as_deref())
                    .unwrap_or("");
                for &base_alias in base_aliases {
                    if !base_alias.is_ascii() && !weapon_zh.contains(base_alias) {
                        continue;
                    }
                    let base_key = normalized(base_alias);
                    if !base_key.is_empty() && !weapon_aliases.contains_key(&base_key) {
                        let mut set = BTreeSet::new();
                        set.insert(weapon_id.clone());
                        weapon_aliases.insert(base_key, set);
                    }
                }
            }
        }

        let mut attributes: BTreeMap<String, AttributeEntry> = BTreeMap::new();
        let mut attribute_aliases: HashMap<String, BTreeSet<String>> = HashMap::new();

        for source in attributes_src {
            let (Some(slug), Some(name)) = (source.slug.as_deref(), source.name.as_deref()) else {
                continue;
            };
            if !slug_re().is_match(slug) {
                continue;
            }
            let zh = source.zh.clone();
            attributes.insert(
                slug.to_string(),
                AttributeEntry {
                    slug: slug.to_string(),
                    name: name.to_string(),
                    name_zh: zh.clone(),
                },
            );
            let mut aliases: Vec<String> = vec![name.to_string()];
            if let Some(ref z) = zh {
                aliases.push(z.clone());
            }
            if let Some(ref extra) = source.aliases {
                aliases.extend(extra.iter().cloned());
            }
            let split_parts: Vec<String> = aliases
                .iter()
                .filter(|a| a.contains('/'))
                .flat_map(|a| a.split('/').map(|p| p.trim().to_string()))
                .collect();
            aliases.extend(split_parts);
            if slug == "fire_rate_/_attack_speed" {
                aliases.extend(
                    ["Fire Rate", "Attack Speed", "射速", "攻击速度"]
                        .into_iter()
                        .map(String::from),
                );
            }
            if slug == "base_damage_/_melee_damage" {
                aliases.extend(
                    ["Damage", "Melee Damage", "伤害", "近战伤害"]
                        .into_iter()
                        .map(String::from),
                );
            }
            for alias in aliases {
                let norm = normalized(&alias);
                if !norm.is_empty() {
                    attribute_aliases
                        .entry(norm)
                        .or_default()
                        .insert(slug.to_string());
                }
            }
        }

        Ok(Self {
            weapons,
            weapon_aliases,
            attributes,
            attribute_aliases,
        })
    }

    pub fn from_value(value: &serde_json::Value) -> Result<Self, String> {
        let weapons: Vec<WeaponSource> = value
            .get("weapons")
            .and_then(|v| serde_json::from_value(v.clone()).ok())
            .unwrap_or_default();
        let attrs: Vec<AttributeSource> = value
            .get("attributes")
            .and_then(|v| serde_json::from_value(v.clone()).ok())
            .unwrap_or_default();
        Self::new(&weapons, &attrs)
    }

    pub fn from_files(
        riven_path: &Path,
        items_path: Option<&Path>,
        labels_path: Option<&Path>,
    ) -> Result<Self, String> {
        let raw = read_json_bounded(riven_path)?;
        let mut items_zh: HashMap<String, String> = HashMap::new();
        if let Some(ip) = items_path {
            let items_raw = read_json_bounded(ip)?;
            if let Some(arr) = items_raw.get("items").and_then(|v| v.as_array()) {
                for item in arr {
                    if let (Some(id), Some(zh)) = (
                        item.get("id").and_then(|v| v.as_str()),
                        item.get("zh").and_then(|v| v.as_str()),
                    ) {
                        items_zh.insert(id.to_string(), zh.to_string());
                    }
                }
            }
        }
        let mut labels: HashMap<String, String> = HashMap::new();
        if let Some(lp) = labels_path {
            if lp.extension().and_then(|e| e.to_str()) == Some("ts") {
                let meta = std::fs::metadata(lp).map_err(|e| e.to_string())?;
                if meta.len() > 128 * 1024 {
                    return Err("labels-too-large".into());
                }
                let text = std::fs::read_to_string(lp).map_err(|e| e.to_string())?;
                let trimmed = text.strip_prefix('\u{feff}').unwrap_or(&text);
                let cap = ts_labels_re()
                    .captures(trimmed)
                    .ok_or_else(|| "unsupported-labels-format".to_string())?;
                let parsed: HashMap<String, String> =
                    serde_json::from_str(cap.get(1).unwrap().as_str())
                        .map_err(|e| e.to_string())?;
                labels = parsed;
            } else {
                let val = read_json_bounded(lp)?;
                if let Some(obj) = val.as_object() {
                    for (k, v) in obj {
                        if let Some(s) = v.as_str() {
                            labels.insert(k.clone(), s.to_string());
                        }
                    }
                }
            }
        }

        let mut weapons: Vec<WeaponSource> = raw
            .get("weapons")
            .and_then(|v| serde_json::from_value(v.clone()).ok())
            .unwrap_or_default();
        for w in &mut weapons {
            if let Some(id) = w.id.as_deref() {
                if let Some(zh) = items_zh.get(id) {
                    w.zh = Some(zh.clone());
                }
            }
        }

        let mut attrs: Vec<AttributeSource> = raw
            .get("attributes")
            .and_then(|v| serde_json::from_value(v.clone()).ok())
            .unwrap_or_default();
        for a in &mut attrs {
            if let Some(slug) = a.slug.as_deref() {
                if let Some(zh) = labels.get(slug) {
                    a.zh = Some(zh.clone());
                }
            }
        }

        Self::new(&weapons, &attrs)
    }

    pub fn as_json(&self) -> serde_json::Value {
        let weapons: Vec<serde_json::Value> = self
            .weapons
            .iter()
            .map(|(key, row)| {
                let mut aliases: Vec<&str> = self
                    .weapon_aliases
                    .iter()
                    .filter(|(_, ids)| ids.contains(key))
                    .map(|(a, _)| a.as_str())
                    .collect();
                aliases.sort();
                serde_json::json!({
                    "id": row.id,
                    "name": row.name,
                    "zh": row.zh,
                    "aliases": aliases,
                })
            })
            .collect();
        let attributes: Vec<serde_json::Value> = self
            .attributes
            .iter()
            .map(|(key, row)| {
                let mut aliases: Vec<&str> = self
                    .attribute_aliases
                    .iter()
                    .filter(|(_, ids)| ids.contains(key))
                    .map(|(a, _)| a.as_str())
                    .collect();
                aliases.sort();
                serde_json::json!({
                    "slug": row.slug,
                    "name": row.name,
                    "nameZh": row.name_zh,
                    "zh": row.name_zh,
                    "aliases": aliases,
                })
            })
            .collect();
        serde_json::json!({
            "schemaVersion": 1,
            "source": "local-public-riven-catalog-and-official-labels",
            "weapons": weapons,
            "attributes": attributes,
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OcrBlock {
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub confidence: f64,
}

#[derive(Debug, Clone)]
struct Line {
    text: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    confidence: f64,
    blocks: Vec<OcrBlock>,
}

impl Line {
    fn cx(&self) -> f64 {
        self.x + self.w / 2.0
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedAttribute {
    pub slug: String,
    pub name: String,
    pub name_zh: Option<String>,
    pub value: f64,
    pub signed_value: f64,
    pub printed_sign: String,
    pub unit: String,
    pub raw_text: String,
    pub confidence: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RivenCard {
    pub side: String,
    pub weapon_id: String,
    pub weapon_name: String,
    pub weapon_name_zh: Option<String>,
    pub riven_name: Option<String>,
    pub attributes: Vec<ParsedAttribute>,
    pub bounds: [f64; 4],
    pub confidence: f64,
    pub warnings: Vec<String>,
    pub raw_blocks: Vec<OcrBlock>,
    pub mastery_level: Option<u32>,
    pub rank: Option<u32>,
    pub rerolls: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RivenCaptureEvent {
    pub schema_version: u32,
    #[serde(rename = "type")]
    pub kind: String,
    pub mode: String,
    pub comparison_evidence: Option<String>,
    pub evidence: String,
    pub frame_size: [f64; 2],
    pub cards: Vec<RivenCard>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ParseCaptureResult {
    pub event: Option<RivenCaptureEvent>,
    pub reasons: Vec<String>,
}

fn valid_number(v: f64) -> bool {
    v.is_finite()
}

fn build_lines(blocks: &[OcrBlock], width: f64, height: f64) -> (Vec<Line>, Vec<String>) {
    let mut good: Vec<Line> = Vec::new();
    let mut failures: BTreeSet<String> = BTreeSet::new();

    for block in blocks {
        let char_len = block.text.chars().count();
        if !(1..=MAX_TEXT).contains(&char_len) || block.text.chars().any(|c| (c as u32) < 32) {
            failures.insert("invalid-block-text".into());
            continue;
        }
        let values = [block.x, block.y, block.w, block.h, block.confidence];
        if !values.iter().all(|&v| valid_number(v)) {
            failures.insert("invalid-block-bounds".into());
            continue;
        }
        if block.x < 0.0
            || block.y < 0.0
            || block.w <= 0.0
            || block.h <= 0.0
            || block.x + block.w > width
            || block.y + block.h > height
            || !(0.0..=1.0).contains(&block.confidence)
        {
            failures.insert("invalid-block-bounds".into());
            continue;
        }
        if block.confidence < 0.7 || private_re().is_match(&block.text) {
            continue;
        }
        let trimmed = block.text.trim().to_string();
        let clean = OcrBlock {
            text: trimmed.clone(),
            x: block.x,
            y: block.y,
            w: block.w,
            h: block.h,
            confidence: block.confidence,
        };
        good.push(Line {
            text: trimmed,
            x: block.x,
            y: block.y,
            w: block.w,
            h: block.h,
            confidence: block.confidence,
            blocks: vec![clean],
        });
    }

    good.sort_by(|a, b| {
        (a.y + a.h / 2.0)
            .partial_cmp(&(b.y + b.h / 2.0))
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.x.partial_cmp(&b.x).unwrap_or(std::cmp::Ordering::Equal))
    });

    let mut rows: Vec<Line> = Vec::new();
    for block in good {
        let mut best_idx: Option<usize> = None;
        let mut best_dist = f64::INFINITY;
        for (idx, row) in rows.iter().enumerate() {
            let cy_diff = ((row.y + row.h / 2.0) - (block.y + block.h / 2.0)).abs();
            let cy_thresh = 4.0_f64.max(row.h.min(block.h) * 0.55);
            let gap = block.x - row.x - row.w;
            let gap_max = 24.0_f64.max(width * 0.035);
            if cy_diff <= cy_thresh && gap >= 0.0 && gap <= gap_max {
                let d = (row.cx() - block.cx()).abs();
                if d < best_dist {
                    best_dist = d;
                    best_idx = Some(idx);
                }
            }
        }
        if let Some(idx) = best_idx {
            let row = &mut rows[idx];
            let right = (row.x + row.w).max(block.x + block.w);
            let bottom = (row.y + row.h).max(block.y + block.h);
            row.text.push(' ');
            row.text.push_str(&block.text);
            row.y = row.y.min(block.y);
            row.w = right - row.x;
            row.h = bottom - row.y;
            row.confidence = row.confidence.min(block.confidence);
            row.blocks.extend(block.blocks);
        } else {
            rows.push(block);
        }
    }

    rows.sort_by(|a, b| {
        a.y.partial_cmp(&b.y)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.x.partial_cmp(&b.x).unwrap_or(std::cmp::Ordering::Equal))
    });

    (rows, failures.into_iter().collect())
}

enum TitleMatch {
    Ok {
        weapon_id: String,
        suffix: Option<String>,
    },
    Error(&'static str),
}

fn parse_title(line: &Line, catalog: &CaptureCatalog) -> Option<TitleMatch> {
    let cleaned = strip_markup_tags(&line.text);
    let nfkc: String = cleaned.nfkc().collect();
    let text = nfkc.trim();
    // Map each char of folded alnum sequence back to its byte offset in `text`.
    let mut positions: Vec<(usize, usize, char)> = Vec::new();
    for (byte_idx, ch) in text.char_indices() {
        if ch.is_alphanumeric() {
            let next_byte = byte_idx + ch.len_utf8();
            for fc in casefold(&ch.to_string()).chars() {
                positions.push((byte_idx, next_byte, fc));
            }
        }
    }
    let key: String = positions.iter().map(|&(_, _, c)| c).collect();
    let key_char_len = positions.len();

    let mut hits: Vec<(usize, &BTreeSet<String>, String)> = Vec::new();
    for (alias, ids) in &catalog.weapon_aliases {
        let alias_len = alias.chars().count();
        if alias_len == 0 || key_char_len < alias_len || !key.starts_with(alias.as_str()) {
            continue;
        }
        let end_byte = positions[alias_len - 1].1;
        if end_byte < text.len() {
            let next_ch = text[end_byte..].chars().next().unwrap();
            let prev_ch = text[..end_byte].chars().last().unwrap();
            if next_ch.is_alphanumeric() && prev_ch.is_ascii() {
                continue;
            }
        }
        let suffix = text[end_byte..]
            .trim_matches(|c: char| matches!(c, ' ' | ':' | '-' | '–' | '—'))
            .to_string();
        if !suffix.is_empty() && !valid_suffix(&suffix, true) {
            continue;
        }
        hits.push((alias_len, ids, suffix));
    }

    if hits.is_empty() {
        return None;
    }
    let best = hits.into_iter().max_by_key(|h| h.0).unwrap();
    if best.1.len() != 1 {
        return Some(TitleMatch::Error("ambiguous-weapon"));
    }
    Some(TitleMatch::Ok {
        weapon_id: best.1.iter().next().unwrap().clone(),
        suffix: if best.2.is_empty() {
            None
        } else {
            Some(best.2)
        },
    })
}

fn normalize_stat_text(text: &str) -> String {
    let nfkc: String = text.nfkc().collect();
    let mut clean = nfkc
        .trim()
        .replace('−', "-")
        .replace('–', "-")
        .replace('—', "-");
    clean = stat_numeric_g_pct_re()
        .replace(&clean, "${1}9${2}")
        .into_owned();
    clean = stat_numeric_l_pct_re()
        .replace(&clean, "${1}1${2}")
        .into_owned();
    if let Some(first) = clean.chars().next() {
        if matches!(first, '+' | '-' | 'x' | 'X' | '×') {
            clean = stat_label_t0_re().replace_all(&clean, "to$1").into_owned();
        }
    }
    clean
}

enum AttrMatch {
    Ok(ParsedAttribute),
    Error(&'static str),
}

fn parse_attribute(line: &Line, catalog: &CaptureCatalog) -> Option<AttrMatch> {
    let text = normalize_stat_text(&line.text);
    let cap = stat_re().captures(&text)?;
    let sign = cap.get(1)?.as_str();
    let digits = cap.get(2)?.as_str();
    let unit = cap
        .get(3)
        .or_else(|| cap.get(4))
        .map(|m| m.as_str())
        .unwrap_or("");
    let raw_label = cap.get(5)?.as_str();

    // Thousands separators and OCR substitutions are deliberately not guessed.
    if digits.contains(',')
        && (digits.contains('.')
            || digits
                .rsplit(',')
                .next()
                .map(|s| s.len() == 3)
                .unwrap_or(false))
    {
        return Some(AttrMatch::Error("ambiguous-number"));
    }

    let value: f64 = match digits.replace(',', ".").parse::<f64>() {
        Ok(v) if v.is_finite() && v <= 100000.0 => v,
        _ => return Some(AttrMatch::Error("invalid-stat-value")),
    };

    let label = stat_suffix_note_re().replace(raw_label, "");
    let norm_label = normalized(&label);
    let slug = match catalog.attribute_aliases.get(&norm_label) {
        Some(ids) if ids.len() == 1 => ids.iter().next().unwrap().clone(),
        Some(ids) if ids.len() > 1 => return Some(AttrMatch::Error("ambiguous-stat")),
        _ => match fuzzy_match_aliases(&norm_label, &catalog.attribute_aliases, 0.88, 0.06) {
            Some((s, _)) => s,
            None => return Some(AttrMatch::Error("unknown-stat")),
        },
    };

    let signed = if sign == "-" { -value } else { value };
    let is_mult = sign.eq_ignore_ascii_case("x") || sign == "×";
    let printed_sign = if is_mult { "×" } else { sign }.to_string();
    let final_unit = if is_mult { "x" } else { unit }.to_string();
    let entry = &catalog.attributes[&slug];

    Some(AttrMatch::Ok(ParsedAttribute {
        slug: entry.slug.clone(),
        name: entry.name.clone(),
        name_zh: entry.name_zh.clone(),
        value,
        signed_value: signed,
        printed_sign,
        unit: final_unit,
        raw_text: line.text.clone(),
        confidence: line.confidence,
    }))
}

struct Anchor {
    row_idx: usize,
    weapon_id: String,
    suffix: Option<String>,
}

fn parse_card(
    anchor_idx: usize,
    rows: &[Line],
    anchors: &[Anchor],
    catalog: &CaptureCatalog,
    width: f64,
    height: f64,
) -> (Option<RivenCard>, Vec<String>) {
    let anchor_info = &anchors[anchor_idx];
    let anchor = &rows[anchor_info.row_idx];
    let mut nearby: Vec<&Line> = Vec::new();
    let mut used: Vec<OcrBlock> = anchor.blocks.clone();
    let mut attrs: Vec<ParsedAttribute> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();

    for (r_idx, line) in rows.iter().enumerate() {
        if r_idx == anchor_info.row_idx
            || line.y < anchor.y + anchor.h * 0.6
            || line.y > anchor.y + height * 0.62
        {
            continue;
        }
        if (line.cx() - anchor.cx()).abs() > width * 0.18 {
            continue;
        }
        let other_closer = anchors.iter().enumerate().any(|(oi, oa)| {
            if oi == anchor_idx {
                return false;
            }
            let a = &rows[oa.row_idx];
            (a.cx() - line.cx()).abs() + width * 0.02 < (anchor.cx() - line.cx()).abs()
                && (a.y - anchor.y).abs() < height * 0.12
        });
        if other_closer {
            continue;
        }
        let blocked_below = anchors.iter().enumerate().any(|(oi, oa)| {
            if oi == anchor_idx {
                return false;
            }
            let a = &rows[oa.row_idx];
            (a.cx() - anchor.cx()).abs() < width * 0.12 && anchor.y < a.y && a.y <= line.y
        });
        if blocked_below {
            continue;
        }
        nearby.push(line);
    }

    let mut stat_end = anchor.y + anchor.h;
    for line in &nearby {
        if matches!(parse_attribute(line, catalog), Some(AttrMatch::Ok(_))) {
            stat_end = stat_end.max(line.y + line.h);
        }
    }

    let mut mastery_vals: Vec<u32> = Vec::new();
    let mut rank_vals: Vec<u32> = Vec::new();
    let mut reroll_vals: Vec<u32> = Vec::new();
    let mut suffix = anchor_info.suffix.clone();
    let meta_pats = metadata_patterns();

    for line in &nearby {
        if let Some(attr_res) = parse_attribute(line, catalog) {
            if line.confidence < MIN_CONFIDENCE {
                warnings.push("low-confidence-stat".into());
            } else {
                match attr_res {
                    AttrMatch::Error(err) => warnings.push(err.into()),
                    AttrMatch::Ok(attr) => {
                        attrs.push(attr);
                        used.extend(line.blocks.iter().cloned());
                    }
                }
            }
            continue;
        }

        let nfkc: String = line.text.nfkc().collect();
        let mut remainder = nfkc.clone();
        for pat in meta_pats
            .mastery_level
            .iter()
            .chain(meta_pats.rank.iter())
            .chain(meta_pats.rerolls.iter())
        {
            remainder = pat.replace_all(&remainder, "").into_owned();
        }
        let remainder_trimmed =
            remainder.trim_matches(|c: char| matches!(c, ' ' | ':' | ';' | '|' | '·' | ',' | '-' | '/'));
        let trusted_metadata = remainder_trimmed.is_empty()
            && line.y <= stat_end + 40.0_f64.max((height * 0.15).min(150.0));

        let groups: [(&str, &[Regex], u32, &mut Vec<u32>); 3] = [
            ("masteryLevel", &meta_pats.mastery_level, 100, &mut mastery_vals),
            ("rerolls", &meta_pats.rerolls, 1_000_000, &mut reroll_vals),
            ("rank", &meta_pats.rank, 8, &mut rank_vals),
        ];

        let mut working = nfkc.clone();
        for (key, pats, bound, store) in groups {
            let mut matched_nums: Vec<u32> = Vec::new();
            for pat in pats {
                for cap in pat.captures_iter(&working) {
                    if let Ok(n) = cap.get(1).unwrap().as_str().parse::<u32>() {
                        matched_nums.push(n);
                    }
                }
                working = pat.replace_all(&working, " ").into_owned();
            }
            if !matched_nums.is_empty() {
                if !trusted_metadata {
                    warnings.push("untrusted-metadata-context".into());
                    continue;
                }
                if line.confidence < MIN_CONFIDENCE {
                    warnings.push(format!("low-confidence-{key}"));
                    continue;
                }
                for n in matched_nums {
                    if n <= bound {
                        store.push(n);
                        used.extend(line.blocks.iter().cloned());
                    } else {
                        warnings.push(format!("invalid-{key}"));
                    }
                }
            }
        }

        if suffix.is_none()
            && line.y <= anchor.y + anchor.h * 3.0
            && (line.cx() - anchor.cx()).abs() < width * 0.08
            && valid_suffix(&line.text, false)
        {
            suffix = Some(line.text.clone());
            used.extend(line.blocks.iter().cloned());
        }
    }

    // Preserve insertion order for unique attributes
    let mut unique_order: Vec<String> = Vec::new();
    let mut unique_map: HashMap<String, ParsedAttribute> = HashMap::new();
    for attr in attrs {
        if let Some(prev) = unique_map.get(&attr.slug) {
            if prev.signed_value != attr.signed_value || prev.unit != attr.unit {
                return (None, vec!["conflicting-stat-values".into()]);
            }
        } else {
            unique_order.push(attr.slug.clone());
            unique_map.insert(attr.slug.clone(), attr);
        }
    }

    if !(2..=4).contains(&unique_order.len()) {
        let mut errs = vec![if unique_order.len() < 2 {
            "insufficient-stats".to_string()
        } else {
            "too-many-stats".to_string()
        }];
        errs.extend(warnings);
        return (None, errs);
    }

    let unique_attrs: Vec<ParsedAttribute> = unique_order
        .into_iter()
        .map(|s| unique_map.remove(&s).unwrap())
        .collect();

    for (key, values) in [
        ("masteryLevel", &mastery_vals),
        ("rank", &rank_vals),
        ("rerolls", &reroll_vals),
    ] {
        let distinct: HashSet<u32> = values.iter().copied().collect();
        if distinct.len() > 1 {
            warnings.push(format!("ambiguous-{key}"));
        }
    }

    // Deduplicate used blocks by (x, y, w, h, text) up to 32
    let mut seen_blocks: HashSet<(u64, u64, u64, u64, String)> = HashSet::new();
    let mut dedup_used: Vec<OcrBlock> = Vec::new();
    for b in used {
        let k = (
            b.x.to_bits(),
            b.y.to_bits(),
            b.w.to_bits(),
            b.h.to_bits(),
            b.text.clone(),
        );
        if seen_blocks.insert(k) {
            dedup_used.push(b);
            if dedup_used.len() == 32 {
                break;
            }
        }
    }

    let left = dedup_used
        .iter()
        .map(|b| b.x)
        .fold(f64::INFINITY, f64::min);
    let top = dedup_used
        .iter()
        .map(|b| b.y)
        .fold(f64::INFINITY, f64::min);
    let right = dedup_used
        .iter()
        .map(|b| b.x + b.w)
        .fold(f64::NEG_INFINITY, f64::max);
    let bottom = dedup_used
        .iter()
        .map(|b| b.y + b.h)
        .fold(f64::NEG_INFINITY, f64::max);

    if right - left > width * 0.48 || bottom - top > height * 0.72 {
        return (None, vec!["card-bounds-too-wide".into()]);
    }

    dedup_used.sort_by(|a, b| {
        a.y.partial_cmp(&b.y)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.x.partial_cmp(&b.x).unwrap_or(std::cmp::Ordering::Equal))
    });

    let confidence = unique_attrs
        .iter()
        .map(|a| a.confidence)
        .fold(anchor.confidence, f64::min);
    let warnings_sorted: Vec<String> = warnings
        .into_iter()
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    let weapon = &catalog.weapons[&anchor_info.weapon_id];

    let single_val = |vals: &[u32]| -> Option<u32> {
        if vals.is_empty() {
            return None;
        }
        let first = vals[0];
        if vals.iter().all(|&v| v == first) {
            Some(first)
        } else {
            None
        }
    };

    let card = RivenCard {
        side: "single".into(),
        weapon_id: weapon.id.clone(),
        weapon_name: weapon.name.clone(),
        weapon_name_zh: weapon.zh.clone(),
        riven_name: suffix,
        attributes: unique_attrs,
        bounds: [left, top, right - left, bottom - top],
        confidence,
        warnings: warnings_sorted,
        raw_blocks: dedup_used,
        mastery_level: single_val(&mastery_vals),
        rank: single_val(&rank_vals),
        rerolls: single_val(&reroll_vals),
    };

    (Some(card), Vec::new())
}

pub fn parse_capture(
    blocks: &[OcrBlock],
    width: f64,
    height: f64,
    catalog: &CaptureCatalog,
    mode_hint: Option<&str>,
    synthetic: bool,
) -> ParseCaptureResult {
    if !valid_number(width)
        || !valid_number(height)
        || !(100.0..=16384.0).contains(&width)
        || !(100.0..=16384.0).contains(&height)
    {
        return ParseCaptureResult {
            event: None,
            reasons: vec!["invalid-frame-size".into()],
        };
    }
    if blocks.len() > MAX_BLOCKS {
        return ParseCaptureResult {
            event: None,
            reasons: vec!["too-many-blocks".into()],
        };
    }

    let (rows, mut failures) = build_lines(blocks, width, height);
    let mut anchors: Vec<Anchor> = Vec::new();
    for (idx, row) in rows.iter().enumerate() {
        if row.confidence < MIN_CONFIDENCE {
            continue;
        }
        match parse_title(row, catalog) {
            Some(TitleMatch::Error(err)) => failures.push(err.into()),
            Some(TitleMatch::Ok { weapon_id, suffix }) => {
                let duplicate = anchors.iter().any(|a| {
                    let ar = &rows[a.row_idx];
                    a.weapon_id == weapon_id
                        && (ar.cx() - row.cx()).abs() < width * 0.07
                        && (ar.y - row.y).abs() < height * 0.055
                });
                if !duplicate {
                    anchors.push(Anchor {
                        row_idx: idx,
                        weapon_id,
                        suffix,
                    });
                }
            }
            None => {}
        }
    }

    if anchors.len() > 8 {
        return ParseCaptureResult {
            event: None,
            reasons: vec!["too-many-card-candidates".into()],
        };
    }

    let mut cards: Vec<RivenCard> = Vec::new();
    for i in 0..anchors.len() {
        let (card, errs) = parse_card(i, &rows, &anchors, catalog, width, height);
        failures.extend(errs);
        if let Some(c) = card {
            cards.push(c);
        }
    }

    if cards.is_empty() {
        let reasons: Vec<String> = if failures.is_empty() {
            vec!["no-valid-riven-card".into()]
        } else {
            failures
                .into_iter()
                .collect::<BTreeSet<_>>()
                .into_iter()
                .collect()
        };
        return ParseCaptureResult {
            event: None,
            reasons,
        };
    }

    cards.sort_by(|a, b| {
        (a.bounds[0] + a.bounds[2] / 2.0)
            .partial_cmp(&(b.bounds[0] + b.bounds[2] / 2.0))
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let mut mode = "unknown".to_string();
    let mut proof: Option<String> = None;
    let hint = mode_hint.filter(|h| {
        matches!(
            *h,
            "reroll" | "riven-reroll" | "comparison" | "chat" | "chat-riven"
        )
    });

    let mut markers: HashMap<String, &Line> = HashMap::new();
    for row in &rows {
        if row.confidence >= MIN_CONFIDENCE {
            markers.insert(normalized(&row.text), row);
        }
    }
    let keep = ["keep", "保留", "保留旧属性"]
        .iter()
        .find_map(|k| markers.get(*k).copied());
    let accept = ["accept", "接受", "接受新属性"]
        .iter()
        .find_map(|k| markers.get(*k).copied());

    let is_reroll_hint = matches!(hint, Some("reroll" | "riven-reroll" | "comparison"));

    if cards.len() == 2 && cards[0].weapon_id == cards[1].weapon_id {
        let separate = cards[0].bounds[0] + cards[0].bounds[2] <= cards[1].bounds[0]
            && cards[1].bounds[0] - cards[0].bounds[0] >= width * 0.12;
        let buttons = match (keep, accept) {
            (Some(k), Some(a)) => {
                k.cx() < a.cx() && k.y >= cards[0].bounds[1] && a.y >= cards[1].bounds[1]
            }
            _ => false,
        };
        if separate && (is_reroll_hint || buttons) {
            mode = "comparison".into();
            proof = Some(if hint.is_some() {
                "explicit-hint".into()
            } else {
                "ui-anchors".into()
            });
            cards[0].side = "left".into();
            cards[1].side = "right".into();
        }
    }

    if mode != "comparison" {
        if cards.len() > 1 {
            failures.push("multiple-cards-mode-unconfirmed".into());
            let best = cards
                .into_iter()
                .max_by(|a, b| {
                    a.confidence
                        .partial_cmp(&b.confidence)
                        .unwrap_or(std::cmp::Ordering::Equal)
                })
                .unwrap();
            cards = vec![best];
        }
        mode = if hint.is_some() {
            "single".into()
        } else {
            "unknown".into()
        };
        if is_reroll_hint {
            failures.push("comparison-pair-incomplete".into());
        }
    }

    let warnings: Vec<String> = failures
        .into_iter()
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();

    let event = RivenCaptureEvent {
        schema_version: 1,
        kind: "riven-capture".into(),
        mode,
        comparison_evidence: proof,
        evidence: if synthetic {
            "synthetic-ocr".into()
        } else {
            "ocr".into()
        },
        frame_size: [width, height],
        cards,
        warnings,
    };

    ParseCaptureResult {
        event: Some(event),
        reasons: Vec::new(),
    }
}

pub fn capture_events(
    blocks: &[OcrBlock],
    width: f64,
    height: f64,
    catalog: &CaptureCatalog,
    mode_hint: Option<&str>,
    synthetic: bool,
) -> Vec<RivenCaptureEvent> {
    parse_capture(blocks, width, height, catalog, mode_hint, synthetic)
        .event
        .into_iter()
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_attrs() -> Vec<AttributeSource> {
        vec![
            AttributeSource {
                slug: Some("base_damage_/_melee_damage".into()),
                name: Some("Damage".into()),
                zh: Some("伤害".into()),
                aliases: None,
            },
            AttributeSource {
                slug: Some("critical_chance".into()),
                name: Some("Critical Chance".into()),
                zh: Some("暴击几率".into()),
                aliases: None,
            },
        ]
    }

    fn block(text: &str, y: f64) -> OcrBlock {
        OcrBlock {
            text: text.to_string(),
            x: 200.0,
            y,
            w: 260.0,
            h: 24.0,
            confidence: 0.98,
        }
    }

    #[test]
    fn normalized_strips_markup_tags() {
        assert_eq!(normalized("<ARCHWING> 棱晶 真理巨剑"), "棱晶真理巨剑");
        assert_eq!(normalized("<ARCHWING> 圣使"), "圣使");
        assert_eq!(normalized("<ARCHWING> Prisma Veritux"), "prismaveritux");
    }

    #[test]
    fn archwing_tagged_and_baked_aliases_match_without_tag() {
        let veritux_id = "/Lotus/Weapons/Tenno/Archwing/Melee/VoidTraderArchsword/VTArchSwordWeapon";
        let amesha_id = "/Lotus/Powersuits/Archwing/SupportJetPack/SupportJetPack";
        let knux_id = "/Lotus/Weapons/Tenno/Archwing/Melee/GrnArchHand/GrnArchHandWeapon";

        let catalog = CaptureCatalog::new(
            &[
                WeaponSource {
                    id: Some(veritux_id.into()),
                    name: Some("Prisma Veritux".into()),
                    zh: Some("<ARCHWING> 棱晶 真理巨剑".into()),
                    aliases: Some(vec!["archwing棱晶真理巨剑".into(), "prismaveritux".into()]),
                },
                WeaponSource {
                    id: Some(amesha_id.into()),
                    name: Some("<ARCHWING> Amesha".into()),
                    zh: Some("<ARCHWING> 圣使".into()),
                    aliases: None,
                },
                WeaponSource {
                    id: Some(knux_id.into()),
                    name: Some("Knux".into()),
                    zh: None,
                    aliases: Some(vec!["archwing克纳克斯".into(), "knux".into()]),
                },
            ],
            &test_attrs(),
        )
        .unwrap();

        assert_eq!(
            catalog.weapons[veritux_id].zh.as_deref(),
            Some("棱晶 真理巨剑")
        );
        assert_eq!(catalog.weapons[amesha_id].name, "Amesha");
        assert_eq!(catalog.weapons[amesha_id].zh.as_deref(), Some("圣使"));

        for (title, expected_id) in [
            ("棱晶 真理巨剑 Visi-crita", veritux_id),
            ("棱晶·真理巨剑 维斯-克里塔", veritux_id),
            ("圣使 Visi-crita", amesha_id),
            ("克纳克斯 Visi-crita", knux_id),
        ] {
            let blocks = vec![
                block(title, 100.0),
                block("+120% 伤害", 180.0),
                block("+80% 暴击几率", 220.0),
            ];
            let events = capture_events(&blocks, 1600.0, 900.0, &catalog, Some("chat"), true);
            assert_eq!(events.len(), 1, "expected match for {title}");
            assert_eq!(events[0].cards[0].weapon_id, expected_id);
        }
    }

    #[test]
    fn mastery_rank_does_not_cross_match_mod_rank() {
        let torid_id = "/Lotus/Weapons/Infested/LongGuns/Torid";
        let catalog = CaptureCatalog::new(
            &[WeaponSource {
                id: Some(torid_id.into()),
                name: Some("Torid".into()),
                zh: Some("托里德".into()),
                aliases: None,
            }],
            &test_attrs(),
        )
        .unwrap();

        let case_a = vec![
            block("Torid Visican", 100.0),
            block("+120% 伤害", 180.0),
            block("+80% 暴击几率", 220.0),
            block("Mastery Rank 8", 270.0),
        ];
        let ev_a = capture_events(&case_a, 1600.0, 900.0, &catalog, Some("chat"), true);
        assert_eq!(ev_a.len(), 1);
        assert_eq!(ev_a[0].cards[0].mastery_level, Some(8));
        assert_eq!(ev_a[0].cards[0].rank, None);
        assert!(ev_a[0].cards[0].warnings.is_empty());

        let case_b = vec![
            block("Torid Visican", 100.0),
            block("+120% 伤害", 180.0),
            block("+80% 暴击几率", 220.0),
            block("Mastery Rank 8", 270.0),
            block("MOD Rank 0", 300.0),
        ];
        let ev_b = capture_events(&case_b, 1600.0, 900.0, &catalog, Some("chat"), true);
        assert_eq!(ev_b.len(), 1);
        assert_eq!(ev_b[0].cards[0].mastery_level, Some(8));
        assert_eq!(ev_b[0].cards[0].rank, Some(0));
        assert!(!ev_b[0].cards[0].warnings.iter().any(|w| w == "ambiguous-rank"));

        let case_c = vec![
            block("Torid Visican", 100.0),
            block("+120% 伤害", 180.0),
            block("+80% 暴击几率", 220.0),
            block("Mastery Rank 16", 270.0),
        ];
        let ev_c = capture_events(&case_c, 1600.0, 900.0, &catalog, Some("chat"), true);
        assert_eq!(ev_c.len(), 1);
        assert_eq!(ev_c[0].cards[0].mastery_level, Some(16));
        assert_eq!(ev_c[0].cards[0].rank, None);
        assert!(!ev_c[0].cards[0].warnings.iter().any(|w| w == "invalid-rank"));
    }
}
