//! Event-driven OCR scheduler, reward card clustering, inventory observations,
//! relic selection session, menu scale bounds, and screen state heuristics.
//! Exact port of `collector/auto.py`.

use crate::aliases::{
    is_reward_candidate_text, is_self_advisor_or_ui_line, is_unresolved_reward_text, Aliases,
};
use crate::relic::{casefold, normalize, parse_quantity_prefix};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::path::Path;
use std::sync::OnceLock;
use std::time::Instant;

pub const VALID_FISSURE_ERAS: &[&str] = &["Lith", "Meso", "Neo", "Axi"];

const VOID_TIER_ERAS: &[(&str, &str)] = &[
    ("VoidT1", "Lith"),
    ("VoidT2", "Meso"),
    ("VoidT3", "Neo"),
    ("VoidT4", "Axi"),
];

pub const RIVEN_CHAT_MARKER: &str =
    "ThemedDetailedPurchaseDialog.lua: PopulateInfo->/Lotus/StoreItems/Upgrades/Mods/Randomized/";

pub const RIVEN_REROLL_MARKERS: &[&str] = &[
    "OmegaRerollSelection.lua: Diorama setup",
    "Dialog::CreateOkCancel(description=Cycle Riven",
    "Are you sure you want to cycle",
    "循环裂罅",
    "循環裂罅",
    "洗练裂罅",
    "洗練裂罅",
    "重洗裂罅",
    "你确定要循环",
    "你確定要循環",
    "/Lotus/Language/Mods/CycleRiven",
    "/Lotus/Language/Menu/CycleRiven",
];

pub const RIVEN_HUD_VIS_MARKER: &str = "ThemedDetailedPurchaseDialog.lua: DBG: HudVis ";

pub const RIVEN_REROLL_CLOSE_MARKERS: &[&str] = &[
    "ytes of recycled effects",
    "NpcManager::ClearAgents() ReadyToCreateAgents = false",
];

pub const SELECTION_OPEN_MARKER: &str = "ThemedProjectionManager.lua: LoadingCompleteEnd";

fn inventory_count_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[xX×]\s*[0-9][0-9,]*$").expect("valid count regex"))
}

fn monotonic_nanos() -> u128 {
    static EPOCH: OnceLock<Instant> = OnceLock::new();
    EPOCH.get_or_init(Instant::now).elapsed().as_nanos()
}

pub fn normalize_era(era: Option<&str>) -> Option<String> {
    let era = era?.trim();
    if era.is_empty() {
        return None;
    }
    let mut chars = era.chars();
    let first = chars.next()?.to_uppercase().to_string();
    let rest = chars.as_str().to_lowercase();
    let cleaned = format!("{first}{rest}");
    if VALID_FISSURE_ERAS.contains(&cleaned.as_str()) {
        Some(cleaned)
    } else {
        None
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OcrLine {
    pub text: String,
    pub confidence: f64,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl OcrLine {
    pub fn to_riven_block(&self) -> crate::riven_capture::OcrBlock {
        crate::riven_capture::OcrBlock {
            text: self.text.clone(),
            x: self.x,
            y: self.y,
            w: self.w,
            h: self.h,
            confidence: self.confidence,
        }
    }
}

/// Filter and convert raw OCR detections `(quad_4_points, text, confidence)` into `OcrLine`s.
pub fn lines_from_ocr(raw: &[([[f32; 2]; 4], String, f32)]) -> Vec<OcrLine> {
    let mut lines = Vec::new();
    for (box_pts, text, conf) in raw {
        if (*conf as f64) < 0.85 || text.chars().count() > 180 {
            continue;
        }
        let min_x = box_pts.iter().map(|p| p[0] as f64).fold(f64::INFINITY, f64::min);
        let max_x = box_pts
            .iter()
            .map(|p| p[0] as f64)
            .fold(f64::NEG_INFINITY, f64::max);
        let min_y = box_pts.iter().map(|p| p[1] as f64).fold(f64::INFINITY, f64::min);
        let max_y = box_pts
            .iter()
            .map(|p| p[1] as f64)
            .fold(f64::NEG_INFINITY, f64::max);
        lines.push(OcrLine {
            text: text.trim().to_string(),
            confidence: *conf as f64,
            x: min_x,
            y: min_y,
            w: max_x - min_x,
            h: max_y - min_y,
        });
    }
    lines
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MenuScaleSettings {
    pub mode: String,
    pub percent: i64,
}

impl Default for MenuScaleSettings {
    fn default() -> Self {
        Self {
            mode: "full".into(),
            percent: 100,
        }
    }
}

/// Validate a JSON menu-scale object strictly matching Python `reward_scale_bounds` checks
/// (rejecting booleans, floats, strings, and out-of-range integers).
pub fn parse_menu_scale_value(val: &Value) -> Result<MenuScaleSettings, String> {
    let Some(obj) = val.as_object() else {
        return Err("Invalid Warframe menu scale".into());
    };
    let mode = match obj.get("mode") {
        None => "full".to_string(),
        Some(Value::String(s)) => s.clone(),
        Some(_) => return Err("Invalid Warframe menu scale".into()),
    };
    let percent = match obj.get("percent") {
        None => 100,
        Some(Value::Number(n)) if n.is_i64() => n.as_i64().unwrap(),
        Some(_) => return Err("Invalid Warframe menu scale".into()),
    };
    if !matches!(mode.as_str(), "full" | "legacy" | "custom") || !(25..=400).contains(&percent) {
        return Err("Invalid Warframe menu scale".into());
    }
    Ok(MenuScaleSettings { mode, percent })
}

pub fn reward_scale_bounds(height: u32, settings: &MenuScaleSettings) -> Result<(f64, f64), String> {
    if !matches!(settings.mode.as_str(), "full" | "legacy" | "custom")
        || !(25..=400).contains(&settings.percent)
    {
        return Err("Invalid Warframe menu scale".into());
    }
    let scale = if settings.mode == "custom" {
        settings.percent as f64 / 100.0
    } else if settings.mode == "legacy" && height > 1080 {
        0.74
    } else {
        1.0
    };
    let (top, bottom) = if settings.mode == "legacy" {
        (0.25, 0.4685)
    } else {
        (0.2, 0.4625)
    };
    Ok((
        (0.5 + scale * (top - 0.5)).max(0.0),
        (0.5 + scale * (bottom - 0.5)).min(1.0),
    ))
}

pub fn reward_scale_settings(path: Option<&Path>) -> Result<MenuScaleSettings, String> {
    let Some(p) = path else {
        return Ok(MenuScaleSettings::default());
    };
    if !p.is_file() {
        return Ok(MenuScaleSettings::default());
    }
    let raw = std::fs::read(p).map_err(|e| e.to_string())?;
    if raw.len() > 4096 {
        return Err("Menu scale settings too large".into());
    }
    let text = std::str::from_utf8(&raw).map_err(|e| e.to_string())?;
    let trimmed = text.strip_prefix('\u{feff}').unwrap_or(text);
    let val: Value = serde_json::from_str(trimmed).map_err(|e| e.to_string())?;
    parse_menu_scale_value(&val)
}

pub fn alternate_reward_scale(settings: &MenuScaleSettings) -> MenuScaleSettings {
    MenuScaleSettings {
        mode: if settings.mode == "full" {
            "legacy".into()
        } else {
            "full".into()
        },
        percent: 100,
    }
}

/// Return `(left, top, vw, vh)` for Warframe's centered 16:9 HUD on ultrawide displays.
pub fn hud_viewport(width: u32, height: u32) -> (u32, u32, u32, u32) {
    if width == 0 || height == 0 {
        return (0, 0, width, height);
    }
    if (width as f64) / (height as f64) > 16.0 / 9.0 + 0.05 {
        let vw = ((height as f64) * 16.0 / 9.0).round() as u32;
        let left = width.saturating_sub(vw) / 2;
        (left, 0, vw, height)
    } else {
        (0, 0, width, height)
    }
}

fn effective_menu_scale(height: u32, settings: &MenuScaleSettings) -> f64 {
    if settings.mode == "custom" {
        (settings.percent as f64 / 100.0).clamp(0.25, 1.0)
    } else if settings.mode == "legacy" && height > 1080 {
        0.74
    } else {
        1.0
    }
}

fn scale_hud_coord(norm: f64, scale: f64) -> f64 {
    (0.5 + scale * (norm - 0.5)).clamp(0.0, 1.0)
}

/// Return `(x0, y0, x1, y1)` crop rectangle for the selection title ROI inside the HUD viewport.
pub fn selection_title_crop_rect(width: u32, height: u32) -> (u32, u32, u32, u32) {
    selection_title_crop_rect_for_scale(width, height, &MenuScaleSettings::default())
}

/// Return `(x0, y0, x1, y1)` crop rectangle for the selection title ROI adjusted for Warframe menu scale.
pub fn selection_title_crop_rect_for_scale(
    width: u32,
    height: u32,
    settings: &MenuScaleSettings,
) -> (u32, u32, u32, u32) {
    let (left, top, vw, vh) = hud_viewport(width, height);
    let scale = effective_menu_scale(height, settings);
    let nx0 = scale_hud_coord(0.0, scale);
    let ny0 = scale_hud_coord(0.0, scale);
    let nx1 = scale_hud_coord(0.25, scale);
    let ny1 = scale_hud_coord(0.22, scale);
    let x0 = (left + (nx0 * vw as f64) as u32).min(width.saturating_sub(1));
    let y0 = (top + (ny0 * vh as f64) as u32).min(height.saturating_sub(1));
    let x1 = width.min(left + ((nx1 * vw as f64) as u32).max(1)).max(x0 + 1);
    let y1 = height.min(top + ((ny1 * vh as f64) as u32).max(1)).max(y0 + 1);
    (x0, y0, x1, y1)
}

pub fn reward_ocr_bands(
    width: u32,
    height: u32,
    settings: &MenuScaleSettings,
) -> Result<Vec<(u32, u32)>, String> {
    let (top, bottom) = reward_scale_bounds(height, settings)?;
    let (_, title_y0, _, title_y1) = selection_title_crop_rect_for_scale(width, height, settings);
    let h = height as f64;
    let b0 = (
        title_y0.min(height),
        title_y1.min(height).max(title_y0.min(height)),
    );
    let b1_start = ((top.max(bottom - 0.12) * h) as u32).min(height);
    let b1_end = (((bottom + 0.04).min(0.6) * h) as u32)
        .min(height)
        .max(b1_start);
    let b1 = (b1_start, b1_end);
    if b0.1 >= b1.0 {
        Ok(vec![(b0.0.min(b1.0), b0.1.max(b1.1))])
    } else {
        Ok(vec![b0, b1])
    }
}

/// Return `(x0, y0, x1, y1)` crop rectangle for the bounded Riven ROI inside the HUD viewport.
pub fn crop_riven_region_rect(
    width: u32,
    height: u32,
    mode_hint: Option<&str>,
) -> (u32, u32, u32, u32) {
    let (left, top, vw, vh) = hud_viewport(width, height);
    let (rx0, ry0, rx1, ry1) = match mode_hint {
        Some("chat" | "chat-riven") => (0.22, 0.06, 0.78, 0.94),
        Some("reroll" | "riven-reroll" | "comparison") => (0.06, 0.06, 0.94, 0.94),
        _ => return (0, 0, width, height),
    };
    let x0 = (left + (rx0 * vw as f64) as u32).min(width.saturating_sub(1));
    let y0 = (top + (ry0 * vh as f64) as u32).min(height.saturating_sub(1));
    let x1 = (left + (rx1 * vw as f64) as u32).min(width).max(x0 + 1);
    let y1 = (top + (ry1 * vh as f64) as u32).min(height).max(y0 + 1);
    (x0, y0, x1, y1)
}

#[derive(Debug, Default)]
pub struct Signals {
    pub requiem: bool,
    pub era: Option<String>,
}

impl Signals {
    pub fn accept(&mut self, line: &str) -> bool {
        if let Some(pos) = line.find("\"activeMissionTag\" : \"") {
            let tail = &line[pos + "\"activeMissionTag\" : \"".len()..];
            self.update_mission_tag(tail);
            return false;
        }
        if let Some(pos) = line.find("activeMissionTag=") {
            let tail = &line[pos + "activeMissionTag=".len()..];
            self.update_mission_tag(tail);
            return false;
        }
        (line.contains("Got rewards")
            || line.contains("Created /Lotus/Interface/ProjectionRewardChoice.swf"))
            && !self.requiem
    }

    fn update_mission_tag(&mut self, tail: &str) {
        self.requiem = tail.contains("VoidT5");
        self.era = if self.requiem {
            None
        } else {
            VOID_TIER_ERAS
                .iter()
                .find(|(tag, _)| tail.contains(*tag))
                .map(|(_, era)| (*era).to_string())
        };
    }
}

pub fn reward_screen_closed(line: &str) -> bool {
    line.contains("ProjectionRewardChoice.lua: Reward choice force closed")
        || line.contains("ProjectionRewardChoice.lua: Relic reward screen shut down")
}

pub fn reward_screen_visible(lines: &[OcrLine], height: u32) -> bool {
    reward_screen_visible_with_scale(lines, height, None)
}

pub fn reward_screen_visible_with_scale(
    lines: &[OcrLine],
    height: u32,
    settings: Option<&MenuScaleSettings>,
) -> bool {
    let scale = settings
        .map(|s| effective_menu_scale(height, s))
        .unwrap_or(1.0);
    let min_y = (scale_hud_coord(0.0, scale) * height as f64 - 1.0).max(0.0);
    let max_y = scale_hud_coord(0.22, scale) * height as f64;
    let mut title = String::new();
    for line in lines {
        if line.y >= min_y && line.y <= max_y && line.confidence >= 0.85 {
            title.push_str(&normalize(&line.text));
        }
    }
    ((title.contains("虚空裂缝") || title.contains("虛空裂縫"))
        && ["奖励", "獎勵", "报酬", "報酬"]
            .iter()
            .any(|w| title.contains(w)))
        || (title.contains("voidfissure") && title.contains("reward"))
}

fn contains_ascii_word(haystack: &str, word: &str) -> bool {
    let bytes = haystack.as_bytes();
    let wlen = word.len();
    if wlen == 0 || bytes.len() < wlen {
        return false;
    }
    let mut start = 0;
    while let Some(rel) = haystack[start..].find(word) {
        let idx = start + rel;
        let before_ok = idx == 0 || !bytes[idx - 1].is_ascii_lowercase();
        let after_idx = idx + wlen;
        let after_ok = after_idx >= bytes.len() || !bytes[after_idx].is_ascii_lowercase();
        if before_ok && after_ok {
            return true;
        }
        start = idx + 1;
    }
    false
}

pub fn relic_selection_era(lines: &[OcrLine], width: u32, height: u32) -> Option<String> {
    relic_selection_era_with_scale(lines, width, height, None)
}

pub fn relic_selection_era_with_scale(
    lines: &[OcrLine],
    width: u32,
    height: u32,
    settings: Option<&MenuScaleSettings>,
) -> Option<String> {
    const ERA_ALIASES: &[(&str, &[&str])] = &[
        ("Lith", &["lith", "古纪", "古紀", "古世纪", "古世紀"]),
        ("Meso", &["meso", "前纪", "前紀", "前世纪", "前世紀"]),
        ("Neo", &["neo", "中纪", "中紀", "中世纪", "中世紀"]),
        ("Axi", &["axi", "后纪", "後紀", "后世纪", "後世紀"]),
        ("Requiem", &["requiem", "安魂"]),
    ];
    let (left, top, vw, vh) = hud_viewport(width, height);
    let scale = settings
        .map(|s| effective_menu_scale(height, s))
        .unwrap_or(1.0);
    let min_x = (scale_hud_coord(0.0, scale) * vw as f64 - 1.0).max(0.0);
    let min_y = (scale_hud_coord(0.0, scale) * vh as f64 - 1.0).max(0.0);
    let max_x = scale_hud_coord(0.21, scale) * vw as f64;
    let max_y = scale_hud_coord(0.21, scale) * vh as f64;
    let mut found: BTreeSet<&str> = BTreeSet::new();
    for row in lines {
        let rel_x = row.x - left as f64;
        let rel_y = row.y - top as f64;
        if row.confidence < 0.85
            || rel_x < min_x
            || rel_y < min_y
            || rel_x + row.w > max_x
            || rel_y + row.h > max_y
        {
            continue;
        }
        let value = casefold(row.text.trim());
        let is_fissure_banner = (value.contains("裂缝")
            || value.contains("裂縫")
            || contains_ascii_word(&value, "fissure"))
            && !value.contains("遗物")
            && !value.contains("遺物")
            && !contains_ascii_word(&value, "relic")
            && !contains_ascii_word(&value, "relics");
        if is_fissure_banner {
            continue;
        }
        for &(era, words) in ERA_ALIASES {
            let matched = words.iter().any(|&w| {
                if w.is_ascii() {
                    contains_ascii_word(&value, w)
                } else {
                    value.contains(w)
                }
            });
            if matched {
                found.insert(era);
            }
        }
    }
    if found.len() == 1 {
        found.into_iter().next().map(String::from)
    } else {
        None
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RewardCard {
    pub item_id: Option<String>,
    pub text: String,
    pub quantity: u32,
    pub match_status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ocr_confidence: Option<f64>,
    #[serde(rename = "box")]
    pub bbox: [f64; 4],
}

pub fn reward_cards(
    lines: &[OcrLine],
    aliases: &Aliases,
    width: u32,
    height: u32,
    menu_scale: Option<&MenuScaleSettings>,
) -> Vec<RewardCard> {
    let (_, _, vw, _) = hud_viewport(width, height);
    let (top, bottom) = match menu_scale {
        Some(s) => reward_scale_bounds(height, s).unwrap_or((0.18, 0.55)),
        None => (0.18, 0.55),
    };

    let y_min = top * height as f64;
    let y_max = (bottom + 0.035).min(0.6) * height as f64;
    let max_w = 0.44 * vw as f64;

    let mut candidates: Vec<&OcrLine> = lines
        .iter()
        .filter(|l| {
            l.y > y_min
                && l.y < y_max
                && l.w < max_w
                && !is_self_advisor_or_ui_line(&l.text)
        })
        .collect();
    candidates.sort_by(|a, b| a.y.partial_cmp(&b.y).unwrap_or(std::cmp::Ordering::Equal));

    let mut groups: Vec<Vec<&OcrLine>> = Vec::new();
    for line in candidates {
        let cx = line.x + line.w / 2.0;
        let target = groups.iter_mut().find(|g| {
            let g0_cx = g[0].x + g[0].w / 2.0;
            let last = g[g.len() - 1];
            let dy = line.y - (last.y + last.h);
            (cx - g0_cx).abs() < 0.045 * vw as f64
                && dy >= -0.01 * height as f64
                && dy < 0.045 * height as f64
        });
        if let Some(group) = target {
            group.push(line);
        } else {
            groups.push(vec![line]);
        }
    }

    let mut cards: Vec<RewardCard> = Vec::new();
    for group in groups {
        struct SpanMatch<'a> {
            span_len: usize,
            exact: bool,
            score: f64,
            item_id: String,
            qty: u32,
            text: String,
            used: &'a [&'a OcrLine],
        }

        let mut matches: Vec<SpanMatch<'_>> = Vec::new();
        for start in 0..group.len() {
            let max_end = (start + 4).min(group.len());
            for end in (start + 1)..=max_end {
                let slice = &group[start..end];
                let text = slice
                    .iter()
                    .map(|l| l.text.as_str())
                    .collect::<Vec<_>>()
                    .join(" ");
                let (qty, _) = parse_quantity_prefix(&text);
                let mut item = aliases.forma_reward(&text);
                let mut exact = true;
                let mut score = 1.0_f64;

                if item.is_none() {
                    item = aliases.exact_reward(&text);
                }
                if item.is_none() && is_reward_candidate_text(&text) {
                    if let Some((fid, fscore)) = aliases.fuzzy_reward(&text, 0.86, 0.05) {
                        item = Some(fid);
                        score = fscore;
                        exact = false;
                    }
                }
                if item.is_none() && is_reward_candidate_text(&text) {
                    if let Some(pid) = aliases.prefix_reward(&text, 3) {
                        item = Some(pid);
                        score = 0.95;
                        exact = false;
                    }
                }

                if let Some(item_id) = item {
                    matches.push(SpanMatch {
                        span_len: end - start,
                        exact,
                        score,
                        item_id,
                        qty,
                        text,
                        used: slice,
                    });
                }
            }
        }

        let exact_items: HashSet<String> = matches
            .iter()
            .filter(|m| m.exact)
            .map(|m| m.item_id.clone())
            .collect();
        matches.retain(|m| m.exact || !exact_items.contains(&m.item_id));

        if matches.is_empty() {
            let text = group
                .iter()
                .map(|l| l.text.as_str())
                .collect::<Vec<_>>()
                .join(" ");
            if is_unresolved_reward_text(&text) {
                let (qty, _) = parse_quantity_prefix(&text);
                let x = group.iter().map(|l| l.x).fold(f64::INFINITY, f64::min);
                let y = group.iter().map(|l| l.y).fold(f64::INFINITY, f64::min);
                let max_x = group
                    .iter()
                    .map(|l| l.x + l.w)
                    .fold(f64::NEG_INFINITY, f64::max);
                let max_y = group
                    .iter()
                    .map(|l| l.y + l.h)
                    .fold(f64::NEG_INFINITY, f64::max);
                cards.push(RewardCard {
                    item_id: None,
                    text,
                    quantity: qty,
                    match_status: "unresolved".into(),
                    ocr_confidence: None,
                    bbox: [x, y, max_x - x, max_y - y],
                });
            }
            continue;
        }

        let longest = matches.iter().map(|m| m.span_len).max().unwrap_or(0);
        matches.retain(|m| m.span_len == longest);
        if matches.iter().any(|m| m.exact) {
            matches.retain(|m| m.exact);
        }
        let unique_ids: HashSet<&str> = matches.iter().map(|m| m.item_id.as_str()).collect();
        if unique_ids.len() != 1 {
            continue;
        }
        let best = matches
            .into_iter()
            .max_by(|a, b| {
                a.score
                    .partial_cmp(&b.score)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
            .unwrap();
        if !aliases.reward_ids.contains(&best.item_id) {
            continue;
        }

        let x = best.used.iter().map(|l| l.x).fold(f64::INFINITY, f64::min);
        let y = best.used.iter().map(|l| l.y).fold(f64::INFINITY, f64::min);
        let max_x = best
            .used
            .iter()
            .map(|l| l.x + l.w)
            .fold(f64::NEG_INFINITY, f64::max);
        let max_y = best
            .used
            .iter()
            .map(|l| l.y + l.h)
            .fold(f64::NEG_INFINITY, f64::max);
        let min_conf = best
            .used
            .iter()
            .map(|l| l.confidence)
            .fold(f64::INFINITY, f64::min);

        cards.push(RewardCard {
            item_id: Some(best.item_id),
            text: best.text,
            quantity: best.qty,
            match_status: "matched".into(),
            ocr_confidence: Some(min_conf),
            bbox: [x, y, max_x - x, max_y - y],
        });
    }

    cards.sort_by(|a, b| {
        a.bbox[0]
            .partial_cmp(&b.bbox[0])
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let cards = deduplicate_reward_cards(cards, width, height, bottom, menu_scale);

    if (1..=4).contains(&cards.len()) {
        cards
    } else {
        Vec::new()
    }
}

fn reward_card_is_better(candidate: &RewardCard, incumbent: &RewardCard) -> bool {
    let cand_matched = candidate.item_id.is_some();
    let inc_matched = incumbent.item_id.is_some();
    if cand_matched != inc_matched {
        return cand_matched;
    }
    let cand_conf = candidate.ocr_confidence.unwrap_or(0.0);
    let inc_conf = incumbent.ocr_confidence.unwrap_or(0.0);
    if (cand_conf - inc_conf).abs() > 1e-6 {
        return cand_conf > inc_conf;
    }
    normalize(&candidate.text).chars().count() > normalize(&incumbent.text).chars().count()
}

fn deduplicate_reward_cards(
    mut cards: Vec<RewardCard>,
    width: u32,
    height: u32,
    bottom: f64,
    menu_scale: Option<&MenuScaleSettings>,
) -> Vec<RewardCard> {
    if cards.len() <= 1 || width == 0 || height == 0 {
        return cards;
    }

    let (left, _, vw, _) = hud_viewport(width, height);
    let scale = menu_scale
        .map(|s| effective_menu_scale(height, s))
        .unwrap_or(1.0);
    let h = height as f64;
    let vw_f = vw as f64;

    // 1. Keep only cards aligned to the dominant horizontal reward row.
    let max_row_dy = 0.06 * h;
    let expected_bottom_y = bottom * h;
    let mut best_anchor_cy = cards[0].bbox[1] + cards[0].bbox[3] * 0.5;
    let mut best_weight = 0usize;
    let mut best_baseline_dist = f64::INFINITY;
    for anchor in &cards {
        let anchor_cy = anchor.bbox[1] + anchor.bbox[3] * 0.5;
        let weight: usize = cards
            .iter()
            .filter(|c| ((c.bbox[1] + c.bbox[3] * 0.5) - anchor_cy).abs() <= max_row_dy)
            .map(|c| if c.item_id.is_some() { 2 } else { 1 })
            .sum();
        let baseline_dist = ((anchor.bbox[1] + anchor.bbox[3]) - expected_bottom_y).abs();
        if weight > best_weight
            || (weight == best_weight && baseline_dist < best_baseline_dist)
        {
            best_weight = weight;
            best_baseline_dist = baseline_dist;
            best_anchor_cy = anchor_cy;
        }
    }
    cards.retain(|c| ((c.bbox[1] + c.bbox[3] * 0.5) - best_anchor_cy).abs() <= max_row_dy);
    if cards.len() <= 1 {
        return cards;
    }

    // 2. Collapse overlapping or same-column detections belonging to one physical card slot.
    let min_slot_dx = 0.055 * scale * vw_f;
    let mut slot_deduped: Vec<RewardCard> = Vec::with_capacity(cards.len());
    for card in cards {
        if let Some(prev) = slot_deduped.last_mut() {
            let prev_left = prev.bbox[0];
            let prev_right = prev_left + prev.bbox[2];
            let prev_cx = prev_left + prev.bbox[2] * 0.5;
            let curr_left = card.bbox[0];
            let curr_right = curr_left + card.bbox[2];
            let curr_cx = curr_left + card.bbox[2] * 0.5;
            let overlap_w = (prev_right.min(curr_right) - prev_left.max(curr_left)).max(0.0);
            let min_w = prev.bbox[2].min(card.bbox[2]).max(1.0);
            if overlap_w >= 0.25 * min_w || (curr_cx - prev_cx).abs() < min_slot_dx {
                if reward_card_is_better(&card, prev) {
                    *prev = card;
                }
                continue;
            }
        }
        slot_deduped.push(card);
    }
    let mut cards = slot_deduped;
    if cards.len() <= 1 {
        return cards;
    }

    // 3. Drop extreme HUD-edge duplicates that echo an interior reward card.
    if menu_scale.is_some() {
        let inner_min_x = left as f64 + scale_hud_coord(0.14, scale) * vw_f;
        let inner_max_x = left as f64 + scale_hud_coord(0.86, scale) * vw_f;
        let interior_ids: HashSet<String> = cards
            .iter()
            .filter_map(|c| {
                let cx = c.bbox[0] + c.bbox[2] * 0.5;
                if cx >= inner_min_x && cx <= inner_max_x {
                    c.item_id.clone()
                } else {
                    None
                }
            })
            .collect();
        if !interior_ids.is_empty() {
            cards.retain(|c| {
                let cx = c.bbox[0] + c.bbox[2] * 0.5;
                if cx >= inner_min_x && cx <= inner_max_x {
                    return true;
                }
                c.item_id
                    .as_ref()
                    .is_none_or(|id| !interior_ids.contains(id))
            });
        }
    }

    // 4. In a 2-card result with identical matched item IDs, a single centered solo card
    // paired with an asymmetric off-center echo cannot be a genuine 2-player centered split.
    if cards.len() == 2
        && cards[0].item_id.is_some()
        && cards[0].item_id == cards[1].item_id
    {
        let hud_cx = left as f64 + 0.5 * vw_f;
        let cx0 = cards[0].bbox[0] + cards[0].bbox[2] * 0.5;
        let cx1 = cards[1].bbox[0] + cards[1].bbox[2] * 0.5;
        let d0 = (cx0 - hud_cx).abs();
        let d1 = (cx1 - hud_cx).abs();
        let center_tol = 0.055 * scale * vw_f;
        let same_side = (cx0 - hud_cx) * (cx1 - hud_cx) > 0.0;
        let solo_centered_plus_outlier =
            d0.min(d1) <= center_tol && (((cx0 + cx1) * 0.5) - hud_cx).abs() > center_tol;
        if same_side || solo_centered_plus_outlier {
            if d0 <= d1 {
                cards.truncate(1);
            } else {
                cards.remove(0);
            }
        }
    }

    cards
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InventoryObservation {
    pub item_id: String,
    pub quantity: u64,
}

pub fn inventory_observations(
    lines: &[OcrLine],
    aliases: &Aliases,
    width: u32,
    height: u32,
) -> Vec<InventoryObservation> {
    let has_heading = lines.iter().any(|l| {
        l.y < 0.25 * height as f64 && matches!(normalize(&l.text).as_str(), "inventory" | "物品仓库" | "仓库")
    });
    if !has_heading {
        return Vec::new();
    }

    let counts: Vec<&OcrLine> = lines
        .iter()
        .filter(|l| inventory_count_re().is_match(&l.text))
        .collect();
    let mut observations: BTreeMap<String, u64> = BTreeMap::new();

    for line in lines {
        let Some(item) = aliases.exact(&line.text) else {
            continue;
        };
        if line.y < 0.25 * height as f64 {
            continue;
        }
        let matches: Vec<&&OcrLine> = counts
            .iter()
            .filter(|c| {
                (c.x - line.x).abs() < 0.12 * width as f64
                    && (c.y - line.y) > -0.12 * height as f64
                    && (c.y - line.y) < 0.025 * height as f64
            })
            .collect();
        if matches.len() != 1 {
            continue;
        }
        let count_digits: String = matches[0]
            .text
            .chars()
            .filter(|c| c.is_ascii_digit())
            .collect();
        let Ok(count) = count_digits.parse::<u64>() else {
            return Vec::new();
        };
        if count > u32::MAX as u64 || observations.contains_key(&item) {
            return Vec::new();
        }
        let nearby_count = lines
            .iter()
            .filter(|l| {
                aliases.exact(&l.text).is_some()
                    && (matches[0].x - l.x).abs() < 0.12 * width as f64
                    && (matches[0].y - l.y) > -0.12 * height as f64
                    && (matches[0].y - l.y) < 0.025 * height as f64
            })
            .count();
        if nearby_count != 1 {
            continue;
        }
        observations.insert(item, count);
    }

    observations
        .into_iter()
        .map(|(item_id, quantity)| InventoryObservation { item_id, quantity })
        .collect()
}

#[derive(Debug, Default)]
pub struct Confirmation {
    pub previous: Vec<InventoryObservation>,
    pub emitted: Vec<InventoryObservation>,
}

impl Confirmation {
    pub fn accept(&mut self, current: Vec<InventoryObservation>) -> bool {
        let stable = !current.is_empty() && current == self.previous && current != self.emitted;
        self.previous = current.clone();
        if stable {
            self.emitted = current;
        }
        stable
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SelectionEvent {
    Selected {
        era: String,
        selection_session: String,
    },
    Ended {
        selection_session: String,
    },
}

pub struct RelicSelectionSession {
    pub session_id: Option<String>,
    pub era: Option<String>,
    pub misses: u32,
    pub last_emit: f64,
    pub serial: u64,
}

impl Default for RelicSelectionSession {
    fn default() -> Self {
        Self::new()
    }
}

impl RelicSelectionSession {
    pub fn new() -> Self {
        Self {
            session_id: None,
            era: None,
            misses: 0,
            last_emit: -100.0,
            serial: 0,
        }
    }

    pub fn close(&mut self) -> Option<SelectionEvent> {
        let sid = self.session_id.take()?;
        self.era = None;
        self.misses = 0;
        Some(SelectionEvent::Ended {
            selection_session: sid,
        })
    }

    pub fn observe(&mut self, era: Option<&str>, now: f64) -> Option<SelectionEvent> {
        let Some(era) = era else {
            self.misses += 1;
            if self.session_id.is_some() && self.misses >= 2 {
                let sid = self.session_id.take().unwrap();
                self.era = None;
                return Some(SelectionEvent::Ended {
                    selection_session: sid,
                });
            }
            return None;
        };
        self.misses = 0;
        let mut changed = self.era.as_deref() != Some(era);
        if self.session_id.is_none() {
            self.serial += 1;
            self.session_id = Some(format!(
                "{}-{}-{}",
                std::process::id(),
                monotonic_nanos(),
                self.serial
            ));
            changed = true;
        }
        self.era = Some(era.to_string());
        if changed || now - self.last_emit >= 10.0 {
            self.last_emit = now;
            return Some(SelectionEvent::Selected {
                era: era.to_string(),
                selection_session: self.session_id.clone().unwrap(),
            });
        }
        None
    }
}

#[derive(Debug, Default)]
pub struct RivenCloseState {
    pub hud_vis: i64,
    pub reroll_active: bool,
}

pub fn riven_screen_closed(line: &str, state: &mut RivenCloseState) -> bool {
    let mut closed = false;
    if RIVEN_REROLL_MARKERS.iter().any(|m| line.contains(m)) {
        state.reroll_active = true;
    } else if state.reroll_active && RIVEN_REROLL_CLOSE_MARKERS.iter().any(|m| line.contains(m)) {
        state.reroll_active = false;
        closed = true;
    }
    if let Some(pos) = line.find(RIVEN_HUD_VIS_MARKER) {
        let tail = line[pos + RIVEN_HUD_VIS_MARKER.len()..].trim();
        if let Some(token) = tail.split_whitespace().next() {
            if let Ok(value) = token.parse::<i64>() {
                if value < state.hud_vis {
                    closed = true;
                }
                state.hud_vis = value;
            }
        }
    }
    closed
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScheduledAction {
    Reward,
    Riven,
    Selection,
    Inventory,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ControlOutcome {
    RelicRewardsEnded,
    RelicSelectionEnded,
}

pub struct OcrScheduler {
    pub last_console: f64,
    pub last_reward: f64,
    pub last_era: Option<String>,
    pub reward_due: Option<f64>,
    pub reward_until: f64,
    pub reward_next: f64,
    pub reward_session: Option<String>,
    pub reward_seen: bool,
    pub reward_misses: u32,
    pub selection_due: Option<f64>,
    pub selection_next: f64,
    pub pending_selection_era: Option<String>,
    pub pending_selection_after_reward: bool,
    pub riven_due: Option<f64>,
    pub riven_until: f64,
    pub riven_next: f64,
    pub riven_mode: Option<String>,
    pub riven_seen: bool,
    pub riven_misses: u32,
    riven_close_state: RivenCloseState,
    pub inventory_next: f64,
}

impl OcrScheduler {
    pub const SELECTION_IDLE_INTERVAL: f64 = 4.0;
    pub const SELECTION_ACTIVE_INTERVAL: f64 = 1.0;
    pub const REWARD_DELAY: f64 = 0.65;
    pub const REWARD_INTERVAL: f64 = 0.5;
    pub const REWARD_WINDOW: f64 = 18.0;
    pub const SELECTION_DELAY: f64 = 0.75;
    pub const RIVEN_CHAT_DELAY: f64 = 0.45;
    pub const RIVEN_CHAT_WINDOW: f64 = 8.0;
    pub const RIVEN_REROLL_DELAY: f64 = 0.6;
    pub const RIVEN_REROLL_WINDOW: f64 = 20.0;
    pub const RIVEN_INTERVAL: f64 = 0.75;
    pub const INVENTORY_INTERVAL: f64 = 1.0;

    pub fn new(now: f64) -> Self {
        Self {
            last_console: -100.0,
            last_reward: -100.0,
            last_era: None,
            reward_due: None,
            reward_until: 0.0,
            reward_next: 0.0,
            reward_session: None,
            reward_seen: false,
            reward_misses: 0,
            selection_due: None,
            selection_next: now + Self::SELECTION_IDLE_INTERVAL,
            pending_selection_era: None,
            pending_selection_after_reward: false,
            riven_due: None,
            riven_until: 0.0,
            riven_next: 0.0,
            riven_mode: None,
            riven_seen: false,
            riven_misses: 0,
            riven_close_state: RivenCloseState::default(),
            inventory_next: now,
        }
    }

    pub fn open_riven(&mut self, now: f64, mode: &str) {
        let (delay, window) = match mode {
            "chat" => (Self::RIVEN_CHAT_DELAY, Self::RIVEN_CHAT_WINDOW),
            "reroll" => {
                self.riven_close_state.reroll_active = true;
                (Self::RIVEN_REROLL_DELAY, Self::RIVEN_REROLL_WINDOW)
            }
            _ => return,
        };
        let due = now + delay;
        self.riven_due = Some(due);
        self.riven_next = due;
        self.riven_until = self.riven_until.max(now + window);
        self.riven_mode = Some(mode.to_string());
        self.riven_seen = false;
        self.riven_misses = 0;
    }

    pub fn on_control(
        &mut self,
        msg: &Value,
        now: f64,
        signals: &mut Signals,
    ) -> Option<ControlOutcome> {
        let obj = msg.as_object()?;
        let kind = obj.get("type")?.as_str()?;
        match kind {
            "reward-open" => {
                if let Some(era) = normalize_era(obj.get("era").and_then(|v| v.as_str())) {
                    self.last_era = Some(era);
                }
                if !signals.requiem && now - self.last_reward > 2.0 {
                    self.open_reward(now, false);
                }
                None
            }
            "reward-close" => {
                self.clear_reward();
                Some(ControlOutcome::RelicRewardsEnded)
            }
            "selection-open" => {
                let era = normalize_era(obj.get("era").and_then(|v| v.as_str()));
                let after_reward = obj
                    .get("afterReward")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                if after_reward {
                    if let Some(ref e) = era {
                        self.last_era = Some(e.clone());
                    }
                }
                if now - self.last_console > 1.0 {
                    self.selection_due = Some(now + Self::SELECTION_DELAY);
                    self.pending_selection_era = if after_reward {
                        era.or_else(|| self.last_era.clone())
                    } else {
                        None
                    };
                    self.pending_selection_after_reward = after_reward;
                }
                None
            }
            "selection-close" => {
                self.selection_due = None;
                self.pending_selection_era = None;
                self.pending_selection_after_reward = false;
                self.selection_next = self.selection_next.max(now + 6.0);
                Some(ControlOutcome::RelicSelectionEnded)
            }
            "riven-open" => {
                if let Some(mode) = obj.get("mode").and_then(|v| v.as_str()) {
                    if matches!(mode, "chat" | "reroll") {
                        self.open_riven(now, mode);
                    }
                }
                None
            }
            "riven-close" => {
                self.clear_riven();
                None
            }
            "mission-era" => {
                if let Some(req) = obj.get("requiem") {
                    signals.requiem = match req {
                        Value::Bool(b) => *b,
                        Value::Null => false,
                        Value::Number(n) => n.as_i64().unwrap_or(0) != 0,
                        Value::String(s) => !s.is_empty(),
                        _ => true,
                    };
                }
                let era = normalize_era(obj.get("era").and_then(|v| v.as_str()));
                if signals.requiem {
                    self.last_era = None;
                } else if let Some(e) = era {
                    self.last_era = Some(e);
                } else if matches!(obj.get("era"), Some(Value::Null)) {
                    self.last_era = None;
                }
                None
            }
            _ => None,
        }
    }

    pub fn resolve_selection_era(&mut self, detected_era: Option<String>) -> Option<String> {
        if let Some(ref e) = detected_era {
            if VALID_FISSURE_ERAS.contains(&e.as_str()) {
                self.last_era = Some(e.clone());
            }
        }
        let fallback = if detected_era.is_none() && self.pending_selection_after_reward {
            self.pending_selection_era
                .clone()
                .or_else(|| self.last_era.clone())
        } else {
            None
        };
        self.pending_selection_era = None;
        self.pending_selection_after_reward = false;
        detected_era.or(fallback)
    }

    pub fn on_log_line(
        &mut self,
        line: &str,
        now: f64,
        signals: &mut Signals,
    ) -> Option<ControlOutcome> {
        let mut closed = false;
        if reward_screen_closed(line) {
            self.clear_reward();
            closed = true;
        }
        if line.contains("UIConsoleTrigger::Open()") {
            self.last_console = now;
        }
        if line.contains(SELECTION_OPEN_MARKER) && now - self.last_console > 1.0 {
            let after_reward = now - self.last_reward < 23.0;
            self.selection_due = Some(now + Self::SELECTION_DELAY);
            self.pending_selection_after_reward = after_reward;
            self.pending_selection_era = if after_reward {
                self.last_era.clone()
            } else {
                None
            };
        }
        if line.contains(RIVEN_CHAT_MARKER) {
            self.open_riven(now, "chat");
        } else if RIVEN_REROLL_MARKERS.iter().any(|m| line.contains(m)) {
            self.open_riven(now, "reroll");
        }
        if riven_screen_closed(line, &mut self.riven_close_state) {
            self.clear_riven();
        }
        let mut selection_closed = false;
        if line.contains("MapRedux.lua: Confirm sector ")
            || line.contains("ThemedSquadOverlay.lua: Host loading")
            || line.contains("ThemedSquadOverlay.lua: Client loading")
            || line.contains("ThemedSquadOverlay.lua: Lobby::Host_StartMatch")
        {
            self.selection_due = None;
            self.pending_selection_era = None;
            self.pending_selection_after_reward = false;
            self.selection_next = self.selection_next.max(now + 6.0);
            selection_closed = true;
        }
        if !line.contains("Chat [")
            && (line.contains("Level=/Lotus/Levels/Proc/PlayerShip/")
                || line.contains("EIDOLONMP: Going back to hub")
                || line.contains("MainMenu::LoginDone")
                || line.contains("/Lotus/Interface/Liset")
                || line.contains("LisetMain.lua")
                || line.contains("Returning to Liset")
                || line.contains("Returning to Orbiter"))
        {
            self.last_era = None;
            self.last_reward = -100.0;
            self.pending_selection_era = None;
            self.pending_selection_after_reward = false;
            signals.era = None;
            signals.requiem = false;
        }
        if line.contains("\"activeMissionTag\" : \"") || line.contains("activeMissionTag=") {
            signals.accept(line);
            self.last_era = if signals.requiem {
                None
            } else {
                signals.era.clone()
            };
        } else if signals.accept(line) && now - self.last_reward > 2.0 {
            self.open_reward(now, false);
        }
        if closed {
            Some(ControlOutcome::RelicRewardsEnded)
        } else if selection_closed {
            Some(ControlOutcome::RelicSelectionEnded)
        } else {
            None
        }
    }

    pub fn open_reward(&mut self, now: f64, immediate: bool) {
        self.last_reward = now;
        self.reward_due = if immediate {
            None
        } else {
            Some(now + Self::REWARD_DELAY)
        };
        self.reward_session = Some(format!("{}-{}", std::process::id(), monotonic_nanos()));
        self.reward_until = now + Self::REWARD_WINDOW;
        self.reward_next = if immediate {
            now + Self::REWARD_INTERVAL
        } else {
            now + Self::REWARD_DELAY
        };
        self.reward_misses = 0;
        self.reward_seen = false;
    }

    pub fn clear_reward(&mut self) {
        self.reward_due = None;
        self.reward_until = 0.0;
        self.reward_session = None;
        self.reward_seen = false;
        self.reward_misses = 0;
    }

    pub fn clear_riven(&mut self) {
        self.riven_due = None;
        self.riven_until = 0.0;
        self.riven_mode = None;
        self.riven_seen = false;
        self.riven_misses = 0;
        self.riven_close_state.reroll_active = false;
    }

    pub fn next_action(
        &self,
        now: f64,
        _selection_active: bool,
        inventory_ocr: bool,
    ) -> Option<ScheduledAction> {
        let reward_window = self.reward_due.is_some() || now < self.reward_until;
        if let Some(due) = self.reward_due {
            if now >= due {
                return Some(ScheduledAction::Reward);
            }
        } else if now < self.reward_until && now >= self.reward_next {
            return Some(ScheduledAction::Reward);
        }

        let riven_window = self.riven_due.is_some() || now < self.riven_until;
        if let Some(due) = self.riven_due {
            if now >= due {
                return Some(ScheduledAction::Riven);
            }
        } else if now < self.riven_until && now >= self.riven_next {
            return Some(ScheduledAction::Riven);
        }

        if reward_window || riven_window {
            return None;
        }
        if self.selection_due.is_some_and(|due| now >= due) || now >= self.selection_next {
            return Some(ScheduledAction::Selection);
        }
        if inventory_ocr && now >= self.inventory_next {
            return Some(ScheduledAction::Inventory);
        }
        None
    }

    pub fn mark_ran(&mut self, action: ScheduledAction, now: f64, selection_active: bool) {
        match action {
            ScheduledAction::Reward => {
                self.reward_due = None;
                self.reward_next = now + Self::REWARD_INTERVAL;
            }
            ScheduledAction::Riven => {
                self.riven_due = None;
                self.riven_next = now + Self::RIVEN_INTERVAL;
            }
            ScheduledAction::Selection => {
                self.selection_due = None;
                let interval = if selection_active {
                    Self::SELECTION_ACTIVE_INTERVAL
                } else {
                    Self::SELECTION_IDLE_INTERVAL
                };
                self.selection_next = now + interval;
            }
            ScheduledAction::Inventory => {
                self.inventory_next = now + Self::INVENTORY_INTERVAL;
            }
        }
    }

    pub fn record_reward_result(&mut self, matched: bool, now: f64, dark: bool) -> bool {
        if matched {
            self.reward_misses = 0;
            self.reward_seen = true;
            self.reward_until = self.reward_until.max(now + 3.0);
            return false;
        }
        if dark {
            return false;
        }
        self.reward_misses += 1;
        if self.reward_seen && self.reward_misses >= 3 {
            self.clear_reward();
            return true;
        }
        false
    }

    pub fn record_riven_result(&mut self, found: bool, now: f64) {
        if found {
            self.riven_misses = 0;
            self.riven_seen = true;
            self.riven_until = self.riven_until.max(now + 4.0);
            return;
        }
        self.riven_misses += 1;
        if self.riven_seen && self.riven_misses >= 3 {
            self.clear_riven();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_line(text: &str, y: f64) -> OcrLine {
        OcrLine {
            text: text.to_string(),
            confidence: 0.99,
            x: 450.0,
            y,
            w: 320.0,
            h: 24.0,
        }
    }

    #[test]
    fn reward_screen_visible_and_ocr_bands_follow_legacy_and_custom_menu_scale() {
        let legacy = MenuScaleSettings {
            mode: "legacy".into(),
            percent: 100,
        };
        assert!(reward_screen_visible_with_scale(
            &[mk_line("VOID FISSURE REWARDS", 310.0)],
            1440,
            Some(&legacy)
        ));
        let legacy_bands = reward_ocr_bands(2560, 1440, &legacy).unwrap();
        assert!(legacy_bands.iter().any(|&(a, b)| a <= 310 && 310 < b));

        let custom50 = MenuScaleSettings {
            mode: "custom".into(),
            percent: 50,
        };
        assert!(reward_screen_visible_with_scale(
            &[mk_line("虚空裂缝奖励", 300.0)],
            1080,
            Some(&custom50)
        ));
        let custom_bands = reward_ocr_bands(1920, 1080, &custom50).unwrap();
        assert!(custom_bands.iter().any(|&(a, b)| a <= 300 && 300 < b));
    }

    #[test]
    fn reward_cards_collapses_single_card_duplicates_while_preserving_multiplayer_rolls() {
        use crate::aliases::CatalogItem;

        let items = vec![
            CatalogItem {
                id: "vadarya".into(),
                name: Some("Vadarya Prime".into()),
                zh: Some("瓦德雅 Prime".into()),
                names: BTreeMap::new(),
                recipe: Some(serde_json::json!({
                    "parts": [{"itemId": "vadarya_barrel"}]
                })),
            },
            CatalogItem {
                id: "vadarya_barrel".into(),
                name: Some("Barrel".into()),
                zh: Some("枪管".into()),
                names: BTreeMap::new(),
                recipe: None,
            },
        ];
        let aliases = Aliases::new(&items);
        let full = MenuScaleSettings::default();

        // 1. Overlapping / double-contour detections on the same centered solo card -> 1 card.
        let same_slot = vec![
            OcrLine {
                text: "瓦德雅 Prime 枪管".into(),
                confidence: 0.96,
                x: 1130.0,
                y: 640.0,
                w: 295.0,
                h: 44.0,
            },
            OcrLine {
                text: "瓦德雅 Prlme 枪管".into(),
                confidence: 0.88,
                x: 1142.0,
                y: 646.0,
                w: 280.0,
                h: 40.0,
            },
        ];
        let cards = reward_cards(&same_slot, &aliases, 2560, 1440, Some(&full));
        assert_eq!(cards.len(), 1);
        assert_eq!(cards[0].item_id.as_deref(), Some("vadarya_barrel"));

        // 2. Centered solo card + Ordis advisor bubble or side HUD echo -> 1 card.
        let solo_with_echoes = vec![
            OcrLine {
                text: "瓦德雅 Prime 枪管".into(),
                confidence: 0.95,
                x: 1132.0,
                y: 642.0,
                w: 296.0,
                h: 44.0,
            },
            OcrLine {
                text: "推荐【瓦德雅 Prime 枪管】".into(),
                confidence: 0.97,
                x: 1950.0,
                y: 640.0,
                w: 320.0,
                h: 36.0,
            },
            OcrLine {
                text: "瓦德雅 Prime 枪管".into(),
                confidence: 0.92,
                x: 120.0,
                y: 410.0,
                w: 240.0,
                h: 34.0,
            },
            OcrLine {
                text: "瓦德雅 Prime 枪管".into(),
                confidence: 0.91,
                x: 1850.0,
                y: 642.0,
                w: 260.0,
                h: 40.0,
            },
        ];
        let cards = reward_cards(&solo_with_echoes, &aliases, 2560, 1440, Some(&full));
        assert_eq!(cards.len(), 1);
        assert_eq!(cards[0].item_id.as_deref(), Some("vadarya_barrel"));

        // 3. Genuine 2-player radshare where both players rolled the same item symmetrically -> 2 cards.
        let symmetric_two_player = vec![
            OcrLine {
                text: "瓦德雅 Prime 枪管".into(),
                confidence: 0.95,
                x: 932.0,
                y: 642.0,
                w: 296.0,
                h: 44.0,
            },
            OcrLine {
                text: "瓦德雅 Prime 枪管".into(),
                confidence: 0.94,
                x: 1332.0,
                y: 642.0,
                w: 296.0,
                h: 44.0,
            },
        ];
        let cards = reward_cards(&symmetric_two_player, &aliases, 2560, 1440, Some(&full));
        assert_eq!(cards.len(), 2);
        assert_eq!(cards[0].item_id.as_deref(), Some("vadarya_barrel"));
        assert_eq!(cards[1].item_id.as_deref(), Some("vadarya_barrel"));
    }
}
