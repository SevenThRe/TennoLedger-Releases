//! Local OCR text normalization, quantity prefix parsing, and exact Ratcliff/Obershelp
//! fuzzy matching compatible with Python `difflib.SequenceMatcher`.

use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;
use std::sync::OnceLock;
use unicode_normalization::UnicodeNormalization;

fn qty_prefix_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^\s*(\d+)\s*[xX×]\s*").expect("valid qty regex"))
}

fn non_word_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"[^\w]").expect("valid non-word regex"))
}

/// Full Unicode casefold closely matching Python `str.casefold()`.
pub fn casefold(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            'ß' | 'ẞ' => out.push_str("ss"),
            'ς' => out.push('σ'),
            'İ' => out.push_str("i\u{0307}"),
            'µ' => out.push('μ'),
            'ſ' => out.push('s'),
            'ﬀ' => out.push_str("ff"),
            'ﬁ' => out.push_str("fi"),
            'ﬂ' => out.push_str("fl"),
            'ﬃ' => out.push_str("ffi"),
            'ﬄ' => out.push_str("ffl"),
            'ﬅ' | 'ﬆ' => out.push_str("st"),
            _ => {
                for lower in ch.to_lowercase() {
                    out.push(lower);
                }
            }
        }
    }
    out
}

/// Extract leading `2x ` / `2 × ` multiplier prefix while preserving the count.
pub fn parse_quantity_prefix(text: &str) -> (u32, &str) {
    if let Some(cap) = qty_prefix_re().captures(text) {
        let full = cap.get(0).unwrap();
        let qty = cap
            .get(1)
            .and_then(|m| m.as_str().parse::<u32>().ok())
            .filter(|&q| (1..=99).contains(&q))
            .unwrap_or(1);
        (qty, &text[full.end()..])
    } else {
        (1, text)
    }
}

/// NFKC + casefold + strip non-word characters, matching `collector/relic.py:normalize`.
pub fn normalize(text: &str) -> String {
    let nfkc: String = text.nfkc().collect();
    let folded = casefold(&nfkc);
    non_word_re().replace_all(&folded, "").into_owned()
}

/// Exact port of Python's `difflib.SequenceMatcher(None, a, b, autojunk=True)`.
pub struct SequenceMatcher {
    a: Vec<char>,
    b: Vec<char>,
    b2j: HashMap<char, Vec<usize>>,
    b_counts: HashMap<char, usize>,
}

impl SequenceMatcher {
    pub fn new(a: &str, b: &str) -> Self {
        let mut sm = Self {
            a: Vec::new(),
            b: Vec::new(),
            b2j: HashMap::new(),
            b_counts: HashMap::new(),
        };
        sm.set_seq2(b);
        sm.set_seq1(a);
        sm
    }

    pub fn set_seq1(&mut self, a: &str) {
        self.a = a.chars().collect();
    }

    pub fn set_seq2(&mut self, b: &str) {
        self.b = b.chars().collect();
        self.chain_b();
    }

    fn chain_b(&mut self) {
        self.b2j.clear();
        self.b_counts.clear();
        for (i, &ch) in self.b.iter().enumerate() {
            self.b2j.entry(ch).or_default().push(i);
            *self.b_counts.entry(ch).or_insert(0) += 1;
        }
        let n = self.b.len();
        if n >= 200 {
            let ntest = n / 100 + 1;
            self.b2j.retain(|_, indices| indices.len() <= ntest);
        }
    }

    pub fn quick_ratio(&self) -> f64 {
        let total = self.a.len() + self.b.len();
        if total == 0 {
            return 1.0;
        }
        let mut avail: HashMap<char, usize> = HashMap::new();
        let mut matches = 0usize;
        for &ch in &self.a {
            let numb = if let Some(&v) = avail.get(&ch) {
                v
            } else {
                self.b_counts.get(&ch).copied().unwrap_or(0)
            };
            if numb > 0 {
                avail.insert(ch, numb - 1);
                matches += 1;
            } else {
                avail.insert(ch, 0);
            }
        }
        (2.0 * matches as f64) / (total as f64)
    }

    fn find_longest_match(&self, alo: usize, ahi: usize, blo: usize, bhi: usize) -> (usize, usize, usize) {
        let mut besti = alo;
        let mut bestj = blo;
        let mut bestsize = 0usize;
        let mut j2len: HashMap<usize, usize> = HashMap::new();

        for i in alo..ahi {
            let mut newj2len: HashMap<usize, usize> = HashMap::new();
            if let Some(positions) = self.b2j.get(&self.a[i]) {
                for &j in positions {
                    if j < blo {
                        continue;
                    }
                    if j >= bhi {
                        break;
                    }
                    let k = if j > 0 {
                        j2len.get(&(j - 1)).copied().unwrap_or(0) + 1
                    } else {
                        1
                    };
                    newj2len.insert(j, k);
                    if k > bestsize {
                        besti = i + 1 - k;
                        bestj = j + 1 - k;
                        bestsize = k;
                    }
                }
            }
            j2len = newj2len;
        }

        while besti > alo && bestj > blo && self.a[besti - 1] == self.b[bestj - 1] {
            besti -= 1;
            bestj -= 1;
            bestsize += 1;
        }
        while besti + bestsize < ahi
            && bestj + bestsize < bhi
            && self.a[besti + bestsize] == self.b[bestj + bestsize]
        {
            bestsize += 1;
        }

        (besti, bestj, bestsize)
    }

    pub fn ratio(&self) -> f64 {
        let la = self.a.len();
        let lb = self.b.len();
        let total = la + lb;
        if total == 0 {
            return 1.0;
        }
        let mut queue = vec![(0usize, la, 0usize, lb)];
        let mut matches = 0usize;
        while let Some((alo, ahi, blo, bhi)) = queue.pop() {
            let (i, j, k) = self.find_longest_match(alo, ahi, blo, bhi);
            if k > 0 {
                matches += k;
                if alo < i && blo < j {
                    queue.push((alo, i, blo, j));
                }
                if i + k < ahi && j + k < bhi {
                    queue.push((i + k, ahi, j + k, bhi));
                }
            }
        }
        (2.0 * matches as f64) / (total as f64)
    }
}

/// Exact Python `difflib.SequenceMatcher(None, a, b).ratio()`.
pub fn sequence_matcher_ratio(a: &str, b: &str) -> f64 {
    SequenceMatcher::new(a, b).ratio()
}

/// Bounded fuzzy match against normalized `alias -> ids` map with ambiguity margin.
/// Exact port of `collector/relic.py:fuzzy_match_aliases`.
pub fn fuzzy_match_aliases(
    text: &str,
    alias_map: &HashMap<String, BTreeSet<String>>,
    threshold: f64,
    margin: f64,
) -> Option<(String, f64)> {
    let query = normalize(text);
    let q_len = query.chars().count();
    if q_len < 4 || alias_map.is_empty() {
        return None;
    }
    let min_ratio = (threshold - margin).max(0.0);
    let mut matcher = SequenceMatcher::new("", &query);
    let mut best_by_id: HashMap<&str, f64> = HashMap::new();

    for (alias_key, ids) in alias_map {
        let a_len = alias_key.chars().count();
        if a_len == 0 || ((2 * q_len.min(a_len)) as f64) < min_ratio * ((q_len + a_len) as f64) {
            continue;
        }
        matcher.set_seq1(alias_key);
        if matcher.quick_ratio() < min_ratio {
            continue;
        }
        let score = matcher.ratio();
        if score < min_ratio {
            continue;
        }
        for item_id in ids {
            let entry = best_by_id.entry(item_id.as_str()).or_insert(0.0);
            if score > *entry {
                *entry = score;
            }
        }
    }

    if best_by_id.is_empty() {
        return None;
    }

    let mut ranked: Vec<(&str, f64)> = best_by_id.into_iter().collect();
    ranked.sort_by(|a, b| {
        b.1.partial_cmp(&a.1)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.0.cmp(b.0))
    });

    let (best_id, best_score) = ranked[0];
    if best_score >= threshold && (ranked.len() < 2 || best_score - ranked[1].1 >= margin) {
        Some((best_id.to_string(), best_score))
    } else {
        None
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct RelicCatalogItem {
    pub id: String,
    #[serde(default)]
    pub names: BTreeMap<String, Vec<String>>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MatchCandidate {
    pub id: String,
    pub similarity: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchItemResult {
    pub item_id: Option<String>,
    pub match_status: String,
    pub quantity: u32,
    pub candidates: Vec<MatchCandidate>,
}

/// Exact port of `collector/relic.py:match_item`.
pub fn match_item(text: &str, catalog: &[RelicCatalogItem], threshold: f64) -> MatchItemResult {
    let (quantity, stripped) = parse_quantity_prefix(text);
    let query = normalize(stripped);
    let mut candidates: Vec<MatchCandidate> = Vec::with_capacity(catalog.len());

    for item in catalog {
        let score = item
            .names
            .values()
            .flat_map(|v| v.iter())
            .map(|n| sequence_matcher_ratio(&query, &normalize(n)))
            .fold(0.0_f64, f64::max);
        candidates.push(MatchCandidate {
            id: item.id.clone(),
            similarity: score,
        });
    }

    candidates.sort_by(|a, b| {
        b.similarity
            .partial_cmp(&a.similarity)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.id.cmp(&b.id))
    });

    let accepted = !query.is_empty()
        && !candidates.is_empty()
        && candidates[0].similarity >= threshold
        && (candidates.len() < 2 || candidates[0].similarity - candidates[1].similarity >= 0.05);

    MatchItemResult {
        item_id: if accepted {
            Some(candidates[0].id.clone())
        } else {
            None
        },
        match_status: if accepted {
            "matched".to_string()
        } else {
            "unresolved".to_string()
        },
        quantity,
        candidates: candidates.into_iter().take(3).collect(),
    }
}

/// Validate and load a `relic.py`-style catalog JSON file.
pub fn load_catalog(path: Option<&Path>) -> Result<Vec<RelicCatalogItem>, String> {
    let Some(path) = path else {
        return Ok(Vec::new());
    };
    let text = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let trimmed = text.strip_prefix('\u{feff}').unwrap_or(&text);
    let val: serde_json::Value = serde_json::from_str(trimmed).map_err(|e| e.to_string())?;
    if val.get("schemaVersion").and_then(|v| v.as_u64()) != Some(1) {
        return Err("Invalid catalog schema".into());
    }
    let Some(items_val) = val.get("items").and_then(|v| v.as_array()) else {
        return Err("Invalid catalog schema".into());
    };
    let mut ids = BTreeSet::new();
    let mut out = Vec::with_capacity(items_val.len());
    for item in items_val {
        let Some(id) = item.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
            return Err("Invalid or duplicate stable ID".into());
        };
        if !ids.insert(id.to_string()) {
            return Err("Invalid or duplicate stable ID".into());
        }
        let Some(names_obj) = item.get("names").and_then(|v| v.as_object()) else {
            return Err("Invalid names".into());
        };
        let mut names_map = BTreeMap::new();
        for (locale, arr_val) in names_obj {
            let Some(arr) = arr_val.as_array() else {
                return Err("Names must be nonempty string arrays".into());
            };
            if arr.is_empty() {
                return Err("Names must be nonempty string arrays".into());
            }
            let mut list = Vec::with_capacity(arr.len());
            for n in arr {
                let Some(s) = n.as_str() else {
                    return Err("Names must be nonempty string arrays".into());
                };
                if normalize(s).is_empty() {
                    return Err("Names must be nonempty string arrays".into());
                }
                list.push(s.to_string());
            }
            names_map.insert(locale.clone(), list);
        }
        out.push(RelicCatalogItem {
            id: id.to_string(),
            names: names_map,
        });
    }
    Ok(out)
}
