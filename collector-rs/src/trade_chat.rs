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
                r#"(?i)(?:want to|would like to)\s+(buy|sell):?\s*(?:\[(.+?)\]|"(.+?)").*?\bfor\s+(\d+)\s*(?:platinum|plat|p)\b"#,
            )
            .expect("valid en trade regex"),
            Regex::new(
                r#"(?i)(购买|出售|收购)[:：]?\s*(?:[\[【](.+?)[\]】]|["“](.+?)["”]).*?(\d+)\s*白金"#,
            )
            .expect("valid zh trade regex"),
        ]
    })
}

fn quantity_pattern() -> &'static Regex {
    static QTY: OnceLock<Regex> = OnceLock::new();
    QTY.get_or_init(|| {
        Regex::new(r#"(?i)(?:\bquantity\s*[:=]?\s*(\d+)|[x×]\s*(\d+)\b)"#)
            .expect("valid quantity regex")
    })
}

fn extract_partner(prefix: &str) -> Option<String> {
    let line = prefix.rsplit('\n').next().unwrap_or(prefix);
    let before_colon = line.rsplit_once(':').or_else(|| line.rsplit_once('：'))?.0;
    let cleaned = before_colon
        .trim()
        .trim_start_matches(|c: char| c == '[' || c.is_ascii_digit() || c == ':' || c == ']' || c.is_whitespace());
    // Strip trailing platform glyphs or OCR noise after the handle.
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
            let intent = cap.get(1).unwrap().as_str();
            let Some(name_match) = cap.get(2).or_else(|| cap.get(3)) else {
                continue;
            };
            let name = name_match.as_str();
            let price = cap.get(4).unwrap().as_str();
            let Ok(amount) = price.parse::<u64>() else {
                continue;
            };
            if amount == 0 || amount > 1_000_000_000 {
                continue;
            }
            let quantity = quantity_pattern()
                .captures(full)
                .and_then(|q| q.get(1).or_else(|| q.get(2)))
                .and_then(|m| m.as_str().parse::<u32>().ok())
                .filter(|&n| (1..=999).contains(&n))
                .unwrap_or(1);
            let partner = extract_partner(&text[..full_match.start()]);
            let mut hasher = Sha256::new();
            hasher.update(casefold(full).as_bytes());
            let fingerprint = hex::encode(hasher.finalize());
            result.push(TradeCandidate {
                id: fingerprint,
                name: name.trim().to_string(),
                platinum: amount,
                quantity,
                intent: intent.to_string(),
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
}
