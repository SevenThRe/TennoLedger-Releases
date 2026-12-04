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
}

fn trade_patterns() -> &'static [Regex] {
    static PATTERNS: OnceLock<Vec<Regex>> = OnceLock::new();
    PATTERNS.get_or_init(|| {
        vec![
            Regex::new(
                r"(?i)(?:want to|would like to)\s+(buy|sell)\s+\[(.+?)\].*?\bfor\s+(\d+)\s*(?:platinum|plat|p)\b",
            )
            .expect("valid en trade regex"),
            Regex::new(r"(?i)(购买|出售|收购)\s*[\[【](.+?)[\]】].*?(\d+)\s*白金")
                .expect("valid zh trade regex"),
        ]
    })
}

pub fn candidates(text: &str) -> Vec<TradeCandidate> {
    let mut result = Vec::new();
    for pattern in trade_patterns() {
        for cap in pattern.captures_iter(text) {
            let full = cap.get(0).unwrap().as_str();
            let intent = cap.get(1).unwrap().as_str();
            let name = cap.get(2).unwrap().as_str();
            let price = cap.get(3).unwrap().as_str();
            let Ok(amount) = price.parse::<u64>() else {
                continue;
            };
            if amount == 0 || amount > 1_000_000_000 {
                continue;
            }
            let mut hasher = Sha256::new();
            hasher.update(casefold(full).as_bytes());
            let fingerprint = hex::encode(hasher.finalize());
            result.push(TradeCandidate {
                id: fingerprint,
                name: name.trim().to_string(),
                platinum: amount,
                quantity: 1,
                intent: intent.to_string(),
                source: "chat-ocr".to_string(),
                status: "pending".to_string(),
            });
        }
    }
    result
}
