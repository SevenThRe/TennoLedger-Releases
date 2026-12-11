//! Extract trade intentions only. A whisper never proves a completed trade.
//! Exact port of `collector/trade_chat.py`.

use crate::relic::casefold;
use regex::Regex;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::sync::OnceLock;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TradeCandidate {
    pub id: String,
    pub name: String,
    pub platinum: u64,
    pub quantity: u32,
    pub intent: String,
    pub source: String,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub partner: Option<String>,
}

fn trade_patterns() -> &'static [Regex] {
    static PATTERNS: OnceLock<Vec<Regex>> = OnceLock::new();
    PATTERNS.get_or_init(|| {
        vec![
            Regex::new(
                r#"(?i)(?:want to|would like to)\s+(buy|sell):?\s*([x×]\s*\d+\s+)?(?:\[([^\[\]\r\n]+?)\]|["“]([^"“”\r\n]+?)["”])([^\[\]"“”\r\n]{0,40}?)\bfor\s+(\d+)\s*(?:platinum|plat|p)\b"#,
            )
            .expect("valid en trade regex"),
            Regex::new(
                r#"(?i)(购买|出售|收购)[:：]?\s*([x×]\s*\d+\s+)?(?:[\[【]([^\[\]【】\r\n]+?)[\]】]|["“]([^"“”\r\n]+?)["”])([^\[\]【】"“”\r\n]{0,40}?)(\d+)\s*白金"#,
            )
            .expect("valid zh trade regex"),
        ]
    })
}

fn quantity_pattern() -> &'static Regex {
    static QTY: OnceLock<Regex> = OnceLock::new();
    QTY.get_or_init(|| {
        Regex::new(r#"(?i)(?:\bquantity\s*[:=]?\s*(\d+)\b|(?:^|[^a-zA-Z0-9_])[x×]\s*(\d+)\b)"#)
            .expect("valid quantity regex")
    })
}

fn extract_quantity(prefix: &str, gap: &str) -> u32 {
    for segment in [prefix, gap] {
        if segment.is_empty() {
            continue;
        }
        if let Some(qty) = quantity_pattern()
            .captures(segment)
            .and_then(|q| q.get(1).or_else(|| q.get(2)))
            .and_then(|m| m.as_str().parse::<u32>().ok())
            .filter(|&n| (1..=999).contains(&n))
        {
            return qty;
        }
    }
    1
}

fn gap_crosses_whisper(gap: &str) -> bool {
    let lower = gap.to_ascii_lowercase();
    lower.contains("want to")
        || lower.contains("would like to")
        || gap.contains("购买")
        || gap.contains("出售")
        || gap.contains("收购")
}

fn extract_partner(prefix: &str) -> Option<String> {
    let line = prefix.rsplit('\n').next().unwrap_or(prefix);
    let idx = line.rfind(':').into_iter().chain(line.rfind('：')).max()?;
    let before_colon = &line[..idx];
    let tail = before_colon
        .rsplit(|c: char| matches!(c, '"' | '“' | '”' | ']' | '】'))
        .next()
        .unwrap_or(before_colon);
    let cleaned = tail
        .trim()
        .trim_start_matches(|c: char| c == '[' || c.is_ascii_digit() || c == ':' || c == ']' || c.is_whitespace());
    let candidate = cleaned
        .split_whitespace()
        .next()
        .unwrap_or("")
        .trim_matches(|c: char| !c.is_ascii_alphanumeric() && !matches!(c, '_' | '-' | '.'));
    if (2..=32).contains(&candidate.len())
        && candidate.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
        && candidate.bytes().any(|b| b.is_ascii_alphabetic())
    {
        Some(candidate.to_string())
    } else {
        None
    }
}

pub fn candidates(text: &str) -> Vec<TradeCandidate> {
    let mut result = Vec::new();
    for pattern in trade_patterns() {
        for cap in pattern.captures_iter(text) {
            let full_match = cap.get(0).unwrap();
            let full = full_match.as_str();
            let intent = cap.get(1).unwrap().as_str().to_ascii_lowercase();
            let qty_prefix = cap.get(2).map(|m| m.as_str()).unwrap_or("");
            let Some(name_match) = cap.get(3).or_else(|| cap.get(4)) else {
                continue;
            };
            let gap = cap.get(5).map(|m| m.as_str()).unwrap_or("");
            if gap_crosses_whisper(gap) {
                continue;
            }
            let name = name_match.as_str();
            let price = cap.get(6).unwrap().as_str();
            let Ok(amount) = price.parse::<u64>() else {
                continue;
            };
            if amount == 0 || amount > 1_000_000_000 {
                continue;
            }
            let quantity = extract_quantity(qty_prefix, gap);
            let partner = extract_partner(&text[..full_match.start()]);
            let mut hasher = Sha256::new();
            hasher.update(casefold(full).as_bytes());
            let fingerprint = hex::encode(hasher.finalize());
            result.push(TradeCandidate {
                id: fingerprint,
                name: name.trim().to_string(),
                platinum: amount,
                quantity,
                intent,
                source: "chat-ocr".to_string(),
                status: "pending".to_string(),
                partner,
            });
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_bracketed_and_warframe_market_quoted_whispers() {
        let wm = r#"[21:50] BronyaZaychik19: Hi! I want to buy: "Sarofang Prime Handle" for 2 platinum. (warframe.market)"#;
        let got = candidates(wm);
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].intent, "buy");
        assert_eq!(got[0].name, "Sarofang Prime Handle");
        assert_eq!(got[0].platinum, 2);
        assert_eq!(got[0].quantity, 1);
        assert_eq!(got[0].partner.as_deref(), Some("BronyaZaychik19"));

        let curly = "PlayerA: Hi! I want to buy: “Citrine Prime Chassis Blueprint” for 4 platinum.";
        let got_curly = candidates(curly);
        assert_eq!(got_curly.len(), 1);
        assert_eq!(got_curly[0].intent, "buy");
        assert_eq!(got_curly[0].name, "Citrine Prime Chassis Blueprint");
        assert_eq!(got_curly[0].platinum, 4);
        assert_eq!(got_curly[0].partner.as_deref(), Some("PlayerA"));

        let bracket = "I would like to sell [Serration] for 15p";
        let got2 = candidates(bracket);
        assert_eq!(got2.len(), 1);
        assert_eq!(got2[0].name, "Serration");
        assert_eq!(got2[0].platinum, 15);
        assert_eq!(got2[0].partner, None);

        let zh = r#"我想购买："Citrine Prime 机体 蓝图" 4 白金"#;
        let got3 = candidates(zh);
        assert_eq!(got3.len(), 1);
        assert_eq!(got3[0].name, "Citrine Prime 机体 蓝图");
        assert_eq!(got3[0].platinum, 4);
    }

    #[test]
    fn does_not_bridge_across_adjacent_whispers() {
        let joined = r#"PlayerA: Hi! I want to buy: "Volt Prime Chassis" PlayerB: Hi! I want to sell: "Serration" for 15 platinum."#;
        let got = candidates(joined);
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].intent, "sell");
        assert_eq!(got[0].name, "Serration");
        assert_eq!(got[0].platinum, 15);
        assert_eq!(got[0].partner.as_deref(), Some("PlayerB"));

        let multiline = "PlayerA: I want to buy [Volt Prime Chassis]\nPlayerB: I want to sell [Serration] for 15p";
        let got2 = candidates(multiline);
        assert_eq!(got2.len(), 1);
        assert_eq!(got2[0].intent, "sell");
        assert_eq!(got2[0].name, "Serration");
        assert_eq!(got2[0].platinum, 15);
        assert_eq!(got2[0].partner.as_deref(), Some("PlayerB"));
    }

    #[test]
    fn ignores_x_digits_in_item_names_and_gap_words_while_parsing_explicit_quantities() {
        let axi = candidates(r#"Hi! I want to buy: "Axi X2 Relic" for 15 platinum."#);
        assert_eq!(axi.len(), 1);
        assert_eq!(axi[0].name, "Axi X2 Relic");
        assert_eq!(axi[0].quantity, 1);

        let neo = candidates(r#"Hi! I want to buy: "Neo X12 Relic" for 25 platinum."#);
        assert_eq!(neo.len(), 1);
        assert_eq!(neo[0].quantity, 1);

        let max_rank = candidates(r#"Hi! I want to buy: "Primed Continuity" max 10 for 120 platinum."#);
        assert_eq!(max_rank.len(), 1);
        assert_eq!(max_rank[0].quantity, 1);

        let prefix_qty = candidates(r#"Hi! I want to buy: x3 "Axi X2 Relic" for 45 platinum."#);
        assert_eq!(prefix_qty.len(), 1);
        assert_eq!(prefix_qty[0].quantity, 3);

        let gap_qty = candidates(r#"Hi! I want to buy: "Axi X2 Relic" ×5 for 75 platinum."#);
        assert_eq!(gap_qty.len(), 1);
        assert_eq!(gap_qty[0].quantity, 5);

        let word_qty = candidates(r#"Hi! I want to buy: "Arcane Energize" quantity: 2 for 800 platinum."#);
        assert_eq!(word_qty.len(), 1);
        assert_eq!(word_qty[0].quantity, 2);
    }

    #[test]
    fn extract_partner_prefers_later_fullwidth_colon_over_timestamp_ascii_colon() {
        let msg = r#"[12:34] Alice：我想购买："Torid" 10 白金"#;
        let got = candidates(msg);
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].partner.as_deref(), Some("Alice"));
    }
}
