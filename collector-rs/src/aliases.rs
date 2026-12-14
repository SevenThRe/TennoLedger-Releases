//! Catalog alias indexing and reward matching helpers.
//! Exact port of `Aliases` and reward text heuristics from `collector/auto.py`.

use crate::relic::{fuzzy_match_aliases, normalize, parse_quantity_prefix, sequence_matcher_ratio};
use regex::Regex;
use serde::Deserialize;
use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::Path;
use std::sync::OnceLock;

fn prime_garbled_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"pr[i1l]m[e3]|pr[i1l]rne|pnme|pr[i1l]ne|prme").expect("valid prime regex")
    })
}

fn html_tag_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"<[^>]+>").expect("valid html tag regex"))
}

fn strip_markup_tags(text: &str) -> Cow<'_, str> {
    html_tag_re().replace_all(text, "")
}

const CJK_REWARD_PARTS: &[&str] = &[
    "蓝图",
    "藍圖",
    "总图",
    "總圖",
    "头部神经光元",
    "頭部神經光元",
    "机体",
    "機體",
    "系统",
    "系統",
    "枪管",
    "槍管",
    "枪机",
    "槍機",
    "枪托",
    "槍托",
    "握柄",
    "刀刃",
    "爪刃",
    "弓臂",
    "弓弦",
    "饰物",
    "飾物",
    "外壳",
    "外殼",
    "头部",
    "頭部",
    "连接器",
    "連接器",
    "镖袋",
    "鏢袋",
    "护手",
    "護手",
    "圆盘",
    "圓盤",
    "链条",
    "鏈條",
    "外甲",
    "机翼",
    "機翼",
    "靴子",
    "拳套",
    "锤头",
    "錘頭",
];

const GENERIC_PARTS: &[&str] = &[
    "Blueprint",
    "Handle",
    "Hilt",
    "Blade",
    "Blades",
    "Barrel",
    "Stock",
    "Receiver",
    "Chassis",
    "Neuroptics",
    "Systems",
    "Ornament",
    "String",
    "Grip",
    "Link",
    "Pouch",
    "Stars",
    "Boot",
    "Gauntlet",
    "Head",
    "Upper Limb",
    "Lower Limb",
    "Carapace",
    "Cerebrum",
    "Guard",
    "Disc",
    "Chain",
];

const GENERIC_NESTED_BP: &[&str] = &["Harness Blueprint", "Wings Blueprint", "Systems Blueprint"];

pub fn has_prime_token(norm: &str) -> bool {
    norm.contains("prime") || prime_garbled_re().is_match(norm)
}

/// Reject TennoLedger's own Ordis advisor speech bubbles and overlay UI badges.
pub fn is_self_advisor_or_ui_line(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return false;
    }
    if trimmed.contains("推荐【") || trimmed.contains("推荐[") {
        return true;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("pick [") || lower.starts_with("pick【") {
        return true;
    }
    let norm = normalize(trimmed);
    norm.starts_with("ordis推荐")
        || norm.starts_with("ordispick")
        || matches!(norm.as_str(), "复制奖励" | "copyrewards")
}

pub fn is_reward_candidate_text(text: &str) -> bool {
    let (_, stripped) = parse_quantity_prefix(text);
    let norm = normalize(stripped);
    if norm.is_empty() {
        return false;
    }
    if has_prime_token(&norm)
        || ["blueprint", "forma", "蓝图", "藍圖"]
            .iter()
            .any(|tok| norm.contains(tok))
    {
        return true;
    }
    !norm.is_ascii() && CJK_REWARD_PARTS.iter().any(|part| norm.contains(part))
}

pub fn is_unresolved_reward_text(text: &str) -> bool {
    let (qty, stripped) = parse_quantity_prefix(text);
    let norm = normalize(stripped);
    if norm.is_empty() {
        return false;
    }
    if has_prime_token(&norm) {
        return true;
    }
    if norm.starts_with("forma") && (qty > 1 || norm.chars().count() > 5) {
        return true;
    }
    !norm.is_ascii() && CJK_REWARD_PARTS.iter().any(|part| norm.contains(part))
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct RecipePart {
    #[serde(rename = "itemId")]
    pub item_id: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Recipe {
    #[serde(default)]
    pub parts: Vec<RecipePart>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct CatalogItem {
    pub id: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub zh: Option<String>,
    #[serde(default)]
    pub names: BTreeMap<String, Vec<String>>,
    #[serde(default)]
    pub recipe: Option<serde_json::Value>,
}

impl CatalogItem {
    fn has_truthy_recipe(&self) -> bool {
        match &self.recipe {
            Some(serde_json::Value::Object(map)) => !map.is_empty(),
            Some(serde_json::Value::Array(arr)) => !arr.is_empty(),
            Some(serde_json::Value::Bool(b)) => *b,
            Some(serde_json::Value::Null) | None => false,
            Some(_) => true,
        }
    }

    fn recipe_part_ids(&self) -> Vec<String> {
        let Some(serde_json::Value::Object(map)) = &self.recipe else {
            return Vec::new();
        };
        let Some(serde_json::Value::Array(parts)) = map.get("parts") else {
            return Vec::new();
        };
        parts
            .iter()
            .filter_map(|p| p.get("itemId").and_then(|v| v.as_str()).map(String::from))
            .collect()
    }
}

#[derive(Debug, Clone, Deserialize)]
struct CatalogFile {
    items: Vec<CatalogItem>,
}

pub struct Aliases {
    pub aliases: HashMap<String, BTreeSet<String>>,
    pub reward_aliases: HashMap<String, BTreeSet<String>>,
    pub reward_ids: HashSet<String>,
}

impl Aliases {
    pub fn from_file(path: &Path) -> Result<Self, String> {
        let raw = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
        let trimmed = raw.strip_prefix('\u{feff}').unwrap_or(&raw);
        let parsed: CatalogFile = serde_json::from_str(trimmed).map_err(|e| e.to_string())?;
        Ok(Self::new(&parsed.items))
    }

    pub fn new(items: &[CatalogItem]) -> Self {
        let mut aliases: HashMap<String, BTreeSet<String>> = HashMap::new();
        for item in items {
            let mut names: Vec<&str> = Vec::new();
            if let Some(n) = item.name.as_deref() {
                names.push(n);
            }
            if let Some(z) = item.zh.as_deref() {
                names.push(z);
            }
            for values in item.names.values() {
                for v in values {
                    names.push(v.as_str());
                }
            }
            for name in names {
                let cleaned = strip_markup_tags(name);
                let key = normalize(&cleaned);
                if !key.is_empty() {
                    aliases.entry(key).or_default().insert(item.id.clone());
                }
            }
        }

        let by_id: HashMap<&str, &CatalogItem> =
            items.iter().map(|i| (i.id.as_str(), i)).collect();
        let generic: HashSet<&str> = GENERIC_PARTS.iter().copied().collect();
        let generic_nested: HashSet<&str> = GENERIC_NESTED_BP.iter().copied().collect();

        for parent in items {
            let parent_en_owned = strip_markup_tags(parent.name.as_deref().unwrap_or(""));
            let parent_en = parent_en_owned.trim();
            let parent_zh_owned = strip_markup_tags(parent.zh.as_deref().unwrap_or(""));
            let parent_zh = parent_zh_owned.trim();

            for part_id in parent.recipe_part_ids() {
                let Some(&child) = by_id.get(part_id.as_str()) else {
                    continue;
                };
                let child_name_owned = strip_markup_tags(child.name.as_deref().unwrap_or(""));
                let child_name = child_name_owned.trim();
                if generic.contains(child_name) {
                    let child_zh_owned = strip_markup_tags(child.zh.as_deref().unwrap_or(""));
                    let child_zh = match child_zh_owned.trim() {
                        z if !z.is_empty() => z,
                        _ if child_name == "Blueprint" => "蓝图",
                        _ => "",
                    };
                    let candidates = [
                        format!("{parent_en} {child_name}"),
                        format!("{parent_zh} {child_zh}"),
                    ];
                    for name in &candidates {
                        let norm = normalize(name);
                        let trimmed = name.trim();
                        if !norm.is_empty() && trimmed != parent_zh && trimmed != parent_en {
                            aliases.entry(norm).or_default().insert(child.id.clone());
                        }
                    }
                }
                for sub_id in child.recipe_part_ids() {
                    let Some(&bp) = by_id.get(sub_id.as_str()) else {
                        continue;
                    };
                    let bp_name_owned = strip_markup_tags(bp.name.as_deref().unwrap_or(""));
                    let bp_name = bp_name_owned.trim();
                    if !generic_nested.contains(bp_name) {
                        continue;
                    }
                    let bp_zh_owned = strip_markup_tags(bp.zh.as_deref().unwrap_or(""));
                    let bp_zh = bp_zh_owned.trim();
                    let candidates = [
                        format!("{parent_en} {bp_name}"),
                        format!("{parent_zh} {bp_zh}"),
                    ];
                    for name in &candidates {
                        let norm = normalize(name);
                        let trimmed = name.trim();
                        if !norm.is_empty() && trimmed != parent_zh && trimmed != parent_en {
                            aliases.entry(norm).or_default().insert(bp.id.clone());
                        }
                    }
                }
            }
        }

        let crafted_ids: HashSet<&str> = items
            .iter()
            .filter(|i| i.has_truthy_recipe())
            .map(|i| i.id.as_str())
            .collect();

        let mut reward_aliases: HashMap<String, BTreeSet<String>> = HashMap::new();
        for (key, ids) in &aliases {
            if !["prime", "forma", "blueprint", "蓝图", "藍圖"]
                .iter()
                .any(|tok| key.contains(tok))
            {
                continue;
            }
            let reward_only: BTreeSet<String> = ids
                .iter()
                .filter(|id| !crafted_ids.contains(id.as_str()))
                .cloned()
                .collect();
            if !reward_only.is_empty() {
                reward_aliases.insert(key.clone(), reward_only);
            }
        }

        let reward_ids: HashSet<String> = reward_aliases
            .values()
            .flat_map(|ids| ids.iter().cloned())
            .collect();

        Self {
            aliases,
            reward_aliases,
            reward_ids,
        }
    }

    pub fn exact(&self, text: &str) -> Option<String> {
        let (_, stripped) = parse_quantity_prefix(text);
        let cleaned = strip_markup_tags(stripped);
        let ids = self.aliases.get(&normalize(&cleaned))?;
        if ids.len() == 1 {
            ids.iter().next().cloned()
        } else {
            None
        }
    }

    pub fn exact_reward(&self, text: &str) -> Option<String> {
        let (_, stripped) = parse_quantity_prefix(text);
        let cleaned = strip_markup_tags(stripped);
        let ids = self.reward_aliases.get(&normalize(&cleaned))?;
        if ids.len() == 1 {
            ids.iter().next().cloned()
        } else {
            None
        }
    }

    fn unique_of(&self, keys: &[&str]) -> Option<String> {
        for &key in keys {
            let ids = self
                .reward_aliases
                .get(key)
                .filter(|s| !s.is_empty())
                .or_else(|| self.aliases.get(key).filter(|s| !s.is_empty()));
            if let Some(ids) = ids {
                return if ids.len() == 1 {
                    ids.iter().next().cloned()
                } else {
                    None
                };
            }
        }
        None
    }

    pub fn forma_reward(&self, text: &str) -> Option<String> {
        let (_, stripped) = parse_quantity_prefix(text);
        let norm = normalize(stripped);
        let Some(tail) = norm.strip_prefix("forma") else {
            return None;
        };
        if tail.is_empty() {
            return self.unique_of(&["formablueprint", "forma蓝图", "forma藍圖"]);
        }
        if matches!(tail, "蓝" | "藍" | "蓝图" | "藍圖") {
            return self.unique_of(&["forma蓝图", "forma藍圖", "formablueprint"]);
        }
        if tail.chars().count() <= 11
            && ("blueprint".starts_with(tail) || sequence_matcher_ratio(tail, "blueprint") >= 0.72)
        {
            return self.unique_of(&["formablueprint", "forma蓝图", "forma藍圖"]);
        }
        None
    }

    pub fn fuzzy_reward(&self, text: &str, threshold: f64, margin: f64) -> Option<(String, f64)> {
        let (_, stripped) = parse_quantity_prefix(text);
        let cleaned = strip_markup_tags(stripped);
        fuzzy_match_aliases(&cleaned, &self.reward_aliases, threshold, margin)
    }

    /// Recover a wrapped reward line whose trailing 1-3 chars were dropped by OCR, only when unique.
    pub fn prefix_reward(&self, text: &str, max_missing: usize) -> Option<String> {
        let (_, stripped) = parse_quantity_prefix(text);
        let cleaned = strip_markup_tags(stripped);
        let query = normalize(&cleaned);
        let q_chars = query.chars().count();
        if q_chars < 6 || self.aliases.contains_key(&query) {
            return None;
        }
        let mut all_ids: BTreeSet<&str> = BTreeSet::new();
        let mut close_ids: BTreeSet<&str> = BTreeSet::new();
        for (key, k_ids) in &self.reward_aliases {
            if key.starts_with(&query) {
                for id in k_ids {
                    all_ids.insert(id.as_str());
                }
                if all_ids.len() > 1 {
                    return None;
                }
                let diff = key.chars().count().saturating_sub(q_chars);
                if (1..=max_missing).contains(&diff) {
                    for id in k_ids {
                        close_ids.insert(id.as_str());
                    }
                }
            }
        }
        if all_ids.len() == 1 && close_ids.len() == 1 {
            close_ids.iter().next().map(|s| (*s).to_string())
        } else {
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_item(id: &str, name: &str, zh: Option<&str>, parts: &[&str]) -> CatalogItem {
        let recipe = if parts.is_empty() {
            None
        } else {
            let list: Vec<serde_json::Value> = parts
                .iter()
                .map(|p| serde_json::json!({ "itemId": p }))
                .collect();
            Some(serde_json::json!({ "parts": list }))
        };
        CatalogItem {
            id: id.to_string(),
            name: Some(name.to_string()),
            zh: zh.map(String::from),
            names: BTreeMap::new(),
            recipe,
        }
    }

    #[test]
    fn strip_archwing_markup_tags_in_item_aliases() {
        let aliases = Aliases::new(&[
            make_item(
                "prisma_veritux",
                "<ARCHWING> Prisma Veritux",
                Some("<ARCHWING> 棱晶 真理巨剑"),
                &[],
            ),
            make_item(
                "amesha",
                "Amesha",
                Some("<ARCHWING> 圣使"),
                &[],
            ),
            make_item(
                "odonata_prime",
                "<ARCHWING> Odonata Prime",
                Some("<ARCHWING> 陨蜓 Prime"),
                &["odonata_prime_bp"],
            ),
            make_item("odonata_prime_bp", "Blueprint", Some(""), &[]),
        ]);

        assert_eq!(aliases.exact("棱晶 真理巨剑").as_deref(), Some("prisma_veritux"));
        assert_eq!(aliases.exact("棱晶·真理巨剑").as_deref(), Some("prisma_veritux"));
        assert_eq!(aliases.exact("Prisma Veritux").as_deref(), Some("prisma_veritux"));
        assert_eq!(aliases.exact("圣使").as_deref(), Some("amesha"));
        assert_eq!(aliases.exact("<ARCHWING> 圣使").as_deref(), Some("amesha"));
        assert_eq!(
            aliases.exact_reward("陨蜓 Prime 蓝图").as_deref(),
            Some("odonata_prime_bp")
        );
        assert_eq!(
            aliases.exact_reward("Odonata Prime Blueprint").as_deref(),
            Some("odonata_prime_bp")
        );
    }
}
