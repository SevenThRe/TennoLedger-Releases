//! Public, account-independent price engine. No network operation holds the DB lock.
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    io::Read,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Condvar, Mutex, Weak,
    },
    time::{Duration, Instant},
};
pub const ALGORITHM: &str = "median-online-sell-v1";
pub const SOURCE: &str = "warframe.market / median-online-sell-v1";
const SEED_WM_PRICES: &str = include_str!("../../public/wm-prices.json");
const SEED_RELIC_CATALOG: &str = include_str!("../../public/relic-catalog.json");
const SEED_INVENTORY_SETS: &str = include_str!("../../public/inventory-sets.json");
const SNAPSHOT_CACHE_TTL_SECONDS: i64 = 60;
const MAX_RESPONSE_BYTES: usize = 16 * 1024 * 1024;
const NOTIFY_THROTTLE: Duration = Duration::from_secs(3);

fn seed_signature() -> String {
    format!(
        "v1:{}:{}:{}:{}:{}",
        env!("CARGO_PKG_VERSION"),
        ALGORITHM,
        SEED_WM_PRICES.len(),
        SEED_RELIC_CATALOG.len(),
        SEED_INVENTORY_SETS.len(),
    )
}
fn now() -> i64 {
    chrono::Utc::now().timestamp()
}
fn stamp(t: i64) -> String {
    chrono::DateTime::from_timestamp(t, 0)
        .unwrap_or(chrono::DateTime::UNIX_EPOCH)
        .to_rfc3339()
}
fn task_err(e: impl std::fmt::Display) -> String {
    crate::i18n_error::with_detail("PRICE_ENGINE_TASK_FAILED", e)
}
fn db_lock_err(_: impl std::fmt::Display) -> String {
    crate::i18n_error::code("DB_LOCK_FAILED")
}
fn http_err(e: impl std::fmt::Display) -> String {
    crate::i18n_error::with_detail("PRICE_ENGINE_HTTP_FAILED", e)
}

fn read_bounded_json_reader(reader: impl Read, content_length: Option<u64>) -> Result<Value, String> {
    if content_length.is_some_and(|n| n > MAX_RESPONSE_BYTES as u64) {
        return Err(crate::i18n_error::code("MARKET_RESPONSE_TOO_LARGE"));
    }
    let mut bytes = Vec::new();
    reader
        .take((MAX_RESPONSE_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| crate::i18n_error::code("MARKET_RESPONSE_READ_FAILED"))?;
    if bytes.len() > MAX_RESPONSE_BYTES {
        return Err(crate::i18n_error::code("MARKET_RESPONSE_TOO_LARGE"));
    }
    serde_json::from_slice(&bytes)
        .map_err(|_| crate::i18n_error::code("MARKET_RESPONSE_INVALID_JSON"))
}

fn read_bounded_json(response: reqwest::blocking::Response) -> Result<Value, String> {
    let content_length = response.content_length();
    read_bounded_json_reader(response, content_length)
}

fn trim_upper_outliers_f64(values: &mut Vec<f64>) {
    let n = values.len();
    if n <= 1 {
        return;
    }
    for i in 2..n {
        let prev = values[i - 1];
        let curr = values[i];
        if curr >= prev * 2.0 && curr - prev >= 8.0 {
            values.truncate(i);
            return;
        }
    }
    if n == 2 && values[1] >= values[0] * 2.0 && values[1] - values[0] >= 8.0 {
        values.truncate(1);
    }
}

const SUPPLY_WALL_MIN_TRADES: u64 = 3;

#[derive(Clone)]
struct SellSample {
    unit_price: f64,
    trades: u64,
    quantity: u64,
    evidence: Value,
}

fn upsert_sell_sample(
    book: &mut BTreeMap<String, SellSample>,
    seller: &str,
    unit: f64,
    trades: u64,
    quantity: u64,
    evidence: Value,
) {
    match book.get_mut(seller) {
        None => {
            book.insert(
                seller.into(),
                SellSample {
                    unit_price: unit,
                    trades,
                    quantity,
                    evidence,
                },
            );
        }
        Some(entry) if unit + 1e-9 < entry.unit_price => {
            *entry = SellSample {
                unit_price: unit,
                trades,
                quantity,
                evidence,
            };
        }
        Some(entry) if (unit - entry.unit_price).abs() <= 1e-9 => {
            entry.trades = entry.trades.saturating_add(trades);
            entry.quantity = entry.quantity.saturating_add(quantity);
            entry.evidence["trades"] = json!(entry.trades);
            entry.evidence["quantity"] = json!(entry.quantity);
        }
        Some(_) => {}
    }
}

fn trim_upper_outliers(values: &mut Vec<SellSample>) {
    let n = values.len();
    if n <= 1 {
        return;
    }
    for i in 2..n {
        let prev = values[i - 1].unit_price;
        let curr = values[i].unit_price;
        if curr >= prev * 2.0 && curr - prev >= 8.0 {
            values.truncate(i);
            return;
        }
    }
    if n == 2
        && values[1].unit_price >= values[0].unit_price * 2.0
        && values[1].unit_price - values[0].unit_price >= 8.0
    {
        values.truncate(1);
    }
}

fn is_single_seller_lowball_bait(p0: f64, p1: f64) -> bool {
    (p0 <= p1 * 0.65 && p1 - p0 >= 4.0) || (p0 <= p1 * 0.50 && p1 - p0 >= 3.0)
}

fn is_isolated_lowball_bait(sorted: &[(f64, u64)]) -> bool {
    if sorted.len() < 3 {
        return false;
    }
    let (p0, t0) = sorted[0];
    let (p1, _) = sorted[1];
    let (p2, _) = sorted[2];
    if is_single_seller_lowball_bait(p0, p1) {
        return true;
    }
    if t0 < SUPPLY_WALL_MIN_TRADES && p2 <= p1 * 1.08 + 2.0 {
        if (p1 >= 45.0 && p1 - p0 >= 10.0 && p0 <= p1 * 0.84)
            || (p1 >= 140.0 && p1 - p0 >= 22.0 && p0 <= p1 * 0.88)
        {
            return true;
        }
    }
    false
}

fn credible_top_bid(mut buys: Vec<f64>, clearing_ask: Option<f64>) -> Option<f64> {
    if buys.is_empty() {
        return None;
    }
    buys.sort_by(|a, b| b.total_cmp(a));
    if let Some(ask) = clearing_ask {
        let non_inverted: Vec<f64> = buys.iter().copied().filter(|b| *b <= ask * 1.05 + 1.0).collect();
        if !non_inverted.is_empty() {
            buys = non_inverted;
        }
    }
    if buys.len() >= 3 && buys[0] >= buys[1] * 1.45 && buys[0] - buys[1] >= 4.0 {
        Some(round_price(buys[1]))
    } else {
        Some(round_price(buys[0]))
    }
}

fn clearing_price_pairs(sorted: &[(f64, u64)]) -> Option<f64> {
    clearing_price_pairs_with_anchor(sorted, None)
}

fn clearing_price_pairs_with_anchor(
    sorted: &[(f64, u64)],
    offline_anchor: Option<f64>,
) -> Option<f64> {
    let anchored_honest = offline_anchor
        .is_some_and(|m| sorted.first().is_some_and(|s| s.0 >= m * 0.75));
    let effective = if sorted.len() >= 3
        && !anchored_honest
        && is_isolated_lowball_bait(sorted)
    {
        &sorted[1..]
    } else {
        sorted
    };
    match effective.len() {
        0 => None,
        1 => Some(effective[0].0),
        2 => {
            if effective[0].1 >= SUPPLY_WALL_MIN_TRADES {
                Some(effective[0].0)
            } else {
                Some((effective[0].0 + effective[1].0) / 2.0)
            }
        }
        _ => {
            if effective[0].1 >= SUPPLY_WALL_MIN_TRADES {
                Some(effective[0].0)
            } else {
                Some(effective[1].0)
            }
        }
    }
}

fn offline_reference_median(offline_sell: &BTreeMap<String, f64>) -> Option<f64> {
    if offline_sell.len() < 4 {
        return None;
    }
    let sample_len = if offline_sell.len() >= 20 { 9 } else { 5 };
    let mut prices: Vec<f64> = offline_sell.values().copied().collect();
    prices.sort_by(f64::total_cmp);
    prices.truncate(sample_len);
    trim_upper_outliers_f64(&mut prices);
    median_f64(&prices).filter(|m| *m > 0.)
}

fn offline_anchor_cap(offline_median: f64) -> f64 {
    offline_median * 1.55 + 6.0
}

fn median_f64(sorted: &[f64]) -> Option<f64> {
    let n = sorted.len();
    if n == 0 {
        None
    } else if n % 2 == 1 {
        Some(sorted[n / 2])
    } else {
        Some((sorted[n / 2 - 1] + sorted[n / 2]) / 2.)
    }
}

fn round_price(price: f64) -> f64 {
    (price * 100.).round() / 100.
}

// Explicit base variant: unranked, intact requiem mods, empty stars, null/empty/intact subtype.
// Other variants stay in the existing interactive order composer, never pollute base valuations.
pub fn calculate(data: &Value) -> Result<Value, String> {
    let orders = data
        .as_array()
        .ok_or_else(|| crate::i18n_error::code("MARKET_SCHEMA_CHANGED"))?;
    let mut ingame_sell: BTreeMap<String, SellSample> = BTreeMap::new();
    let mut online_sell: BTreeMap<String, SellSample> = BTreeMap::new();
    let mut offline_sell: BTreeMap<String, f64> = BTreeMap::new();
    let mut buy: Vec<f64> = vec![];
    for o in orders {
        if o["visible"].as_bool() != Some(true) {
            continue;
        }
        let raw_status = o["user"]["status"].as_str();
        let is_ingame = matches!(raw_status, Some("ingame" | "in_game"));
        let is_online_web = raw_status == Some("online");
        let is_offline = raw_status == Some("offline");
        if !is_ingame && !is_online_web && !is_offline {
            continue;
        }
        if o.get("rank")
            .is_some_and(|r| !r.is_null() && r.as_u64() != Some(0))
            || ["amberStars", "cyanStars"].iter().any(|k| {
                o.get(*k)
                    .is_some_and(|v| !v.is_null() && v.as_u64() != Some(0))
            })
        {
            continue;
        }
        if o.get("subtype").is_some_and(|v| {
            !v.is_null()
                && !v
                    .as_str()
                    .is_some_and(|s| s.trim().is_empty() || s.trim().eq_ignore_ascii_case("intact"))
        }) || o
            .get("charges")
            .is_some_and(|v| !v.is_null() && v.as_u64() != Some(3))
        {
            continue;
        }
        let Some(qty) = o["quantity"].as_u64().filter(|v| *v > 0) else {
            continue;
        };
        let pack = match o.get("perTrade") {
            None | Some(Value::Null) => 1,
            Some(v) => match v.as_u64() {
                Some(n) => n,
                None => continue,
            },
        };
        if pack == 0 || pack > qty {
            continue;
        }
        let Some(p) = o["platinum"]
            .as_f64()
            .filter(|p| p.is_finite() && *p > 0. && *p <= 900000.)
        else {
            continue;
        };
        let unit = p / pack as f64;
        let trades = (qty / pack).max(1);
        let Some(seller) = o["user"]["id"].as_str().filter(|s| !s.is_empty()) else {
            continue;
        };
        if is_offline {
            if o["type"] == "sell" {
                let entry = offline_sell.entry(seller.into()).or_insert(unit);
                if unit < *entry {
                    *entry = unit;
                }
            }
            continue;
        }
        if o["type"] == "buy" {
            buy.push(unit);
        } else if o["type"] == "sell" {
            let norm_status = if is_ingame { "ingame" } else { "online" };
            let evidence = json!({"sellerId":seller,"orderId":o["id"],"unitPrice":unit,"platinum":p,"perTrade":pack,"quantity":qty,"trades":trades,"status":norm_status});
            if is_ingame {
                upsert_sell_sample(&mut ingame_sell, seller, unit, trades, qty, evidence);
            } else {
                upsert_sell_sample(&mut online_sell, seller, unit, trades, qty, evidence);
            }
        }
    }
    let merge_online_for_inflated_ingame = if ingame_sell.len() >= 2 && !online_sell.is_empty() {
        let mut ig_prices: Vec<f64> = ingame_sell.values().map(|s| s.unit_price).collect();
        ig_prices.sort_by(f64::total_cmp);
        let mut on_prices: Vec<f64> = online_sell.values().map(|s| s.unit_price).collect();
        on_prices.sort_by(f64::total_cmp);
        let online_ref = if on_prices.len() >= 2 {
            Some(on_prices[1])
        } else {
            offline_reference_median(&offline_sell).and_then(|off_med| {
                let p0 = on_prices[0];
                (p0 >= off_med * 0.75 && p0 <= offline_anchor_cap(off_med)).then_some(p0)
            })
        };
        online_ref.is_some_and(|on_ref| {
            ig_prices[1] >= on_ref * 1.8 && ig_prices[1] - on_ref >= 6.0
        })
    } else {
        false
    };
    let mut active_sell = if ingame_sell.len() >= 2 && !merge_online_for_inflated_ingame {
        for (seller, sample) in online_sell {
            let entry = offline_sell.entry(seller).or_insert(sample.unit_price);
            if sample.unit_price < *entry {
                *entry = sample.unit_price;
            }
        }
        ingame_sell
    } else {
        for (seller, sample) in online_sell {
            upsert_sell_sample(
                &mut ingame_sell,
                &seller,
                sample.unit_price,
                sample.trades,
                sample.quantity,
                sample.evidence,
            );
        }
        ingame_sell
    };
    let mut values: Vec<SellSample> = std::mem::take(&mut active_sell).into_values().collect();
    values.sort_by(|a, b| {
        a.unit_price
            .total_cmp(&b.unit_price)
            .then_with(|| b.trades.cmp(&a.trades))
    });
    values.truncate(5);
    trim_upper_outliers(&mut values);
    let mut verified_offline_anchor: Option<f64> = None;
    if !values.is_empty() && offline_sell.len() >= 4 {
        let offline_total = offline_sell.len();
        if let Some(offline_median) = offline_reference_median(&offline_sell) {
            verified_offline_anchor = Some(offline_median);
            let anchor_cap = offline_anchor_cap(offline_median);
            let near_offline =
                values[0].unit_price <= (offline_median * 1.6).max(offline_median + 5.0);
            let liquid_tight_active =
                values.len() >= 4 && values[3].unit_price <= values[0].unit_price * 1.5;
            let deep_offline_wall = offline_total >= 10 && !liquid_tight_active;
            if values.len() <= 3 || near_offline || deep_offline_wall {
                values.retain(|v| v.unit_price <= anchor_cap);
            }
        }
    }
    let count = values.len();
    let pairs: Vec<(f64, u64)> = values.iter().map(|v| (v.unit_price, v.trades)).collect();
    let price = clearing_price_pairs_with_anchor(&pairs, verified_offline_anchor);
    let effective_prices: Vec<f64> = if pairs.len() >= 3
        && !verified_offline_anchor.is_some_and(|m| pairs[0].0 >= m * 0.75)
        && is_isolated_lowball_bait(&pairs)
    {
        pairs[1..].iter().map(|p| p.0).collect()
    } else {
        pairs.iter().map(|p| p.0).collect()
    };
    let fair_price = median_f64(&effective_prices).or(price).map(round_price);
    let max_buy = buy.iter().copied().max_by(f64::total_cmp);
    let top_bid = credible_top_bid(buy, price);
    let min_sell = values.first().map(|v| v.unit_price);
    let supply_depth: u64 = if let Some(anchor) = effective_prices.first().copied() {
        let cap = anchor * 1.15 + 3.0;
        values
            .iter()
            .filter(|v| v.unit_price >= anchor - 1e-9 && v.unit_price <= cap)
            .map(|v| v.trades)
            .fold(0u64, u64::saturating_add)
    } else {
        0
    };
    let confidence = if count >= 4
        && effective_prices
            .last()
            .zip(effective_prices.first())
            .is_some_and(|(hi, lo)| *lo > 0. && (*hi - *lo) / *lo <= 0.45)
    {
        "high"
    } else if count >= 2 {
        "medium"
    } else {
        "low"
    };
    Ok(
        json!({
            "price":price.map(round_price),
            "fairPrice":fair_price,
            "minimumSell":min_sell,
            "maximumBuy":max_buy,
            "credibleTopBid":top_bid,
            "sampleCount":count,
            "supplyDepth":supply_depth,
            "confidence":confidence,
            "samples":values.iter().map(|v|v.evidence.clone()).collect::<Vec<_>>(),
            "algorithm":ALGORITHM,
            "source":SOURCE
        }),
    )
}

pub fn normalize_top_orders_payload(top: &Value) -> Result<Value, String> {
    let obj = top
        .as_object()
        .ok_or_else(|| crate::i18n_error::code("MARKET_SCHEMA_CHANGED"))?;
    let sell = obj
        .get("sell")
        .and_then(Value::as_array)
        .ok_or_else(|| crate::i18n_error::code("MARKET_SCHEMA_CHANGED"))?;
    let buy = obj
        .get("buy")
        .and_then(Value::as_array)
        .ok_or_else(|| crate::i18n_error::code("MARKET_SCHEMA_CHANGED"))?;
    let mut combined = Vec::with_capacity(sell.len() + buy.len());
    for (side, rows) in [("sell", sell), ("buy", buy)] {
        for row in rows {
            let Some(mut map) = row.as_object().cloned() else {
                continue;
            };
            map.entry("type".to_string())
                .or_insert_with(|| Value::String(side.to_string()));
            map.entry("visible".to_string())
                .or_insert(Value::Bool(true));
            combined.push(Value::Object(map));
        }
    }
    Ok(Value::Array(combined))
}

pub fn calculate_top_orders(top: &Value) -> Result<Value, String> {
    let normalized = normalize_top_orders_payload(top)?;
    calculate(&normalized)
}

fn part_to_parent_sets() -> &'static HashMap<String, Vec<(String, u64)>> {
    static MAP: std::sync::OnceLock<HashMap<String, Vec<(String, u64)>>> =
        std::sync::OnceLock::new();
    MAP.get_or_init(|| {
        let mut out: HashMap<String, Vec<(String, u64)>> = HashMap::new();
        let Ok(parsed) = serde_json::from_str::<Value>(SEED_INVENTORY_SETS) else {
            return out;
        };
        let Some(sets) = parsed.get("sets").and_then(Value::as_array) else {
            return out;
        };
        for set in sets {
            let Some(set_slug) = set.get("slug").and_then(Value::as_str).filter(|s| !s.is_empty()) else {
                continue;
            };
            let Some(parts) = set.get("parts").and_then(Value::as_array) else {
                continue;
            };
            for part in parts {
                let Some(part_slug) = part.get("slug").and_then(Value::as_str).filter(|s| !s.is_empty()) else {
                    continue;
                };
                let qty = part.get("quantity").and_then(Value::as_u64).unwrap_or(1).max(1);
                out.entry(part_slug.to_string())
                    .or_default()
                    .push((set_slug.to_string(), qty));
            }
        }
        out
    })
}

fn apply_set_parts_no_arbitrage_cap(
    db: &rusqlite::Transaction<'_>,
    slug: &str,
    platform: &str,
    mut q: Value,
    at: i64,
) -> Value {
    let Some(raw_price) = q["price"].as_f64().filter(|p| p.is_finite() && *p > 0.) else {
        return q;
    };
    let sample_count = q["sampleCount"].as_u64().unwrap_or(0);
    if sample_count > 2 {
        return q;
    }
    let Some(parents) = part_to_parent_sets().get(slug) else {
        return q;
    };
    let mut best_cap: Option<f64> = None;
    for (set_slug, part_qty) in parents {
        let Ok(Some((Some(set_fetched), Some(set_quote_str)))) = db
            .query_row(
                "SELECT fetched,quote FROM price_quotes WHERE slug=?1 AND platform=?2",
                params![set_slug, platform],
                |r| Ok((r.get::<_, Option<i64>>(0)?, r.get::<_, Option<String>>(1)?)),
            )
            .optional()
        else {
            continue;
        };
        let age = at - set_fetched;
        if !(0..=86400).contains(&age) {
            continue;
        }
        let Ok(set_q) = serde_json::from_str::<Value>(&set_quote_str) else {
            continue;
        };
        let set_samples = set_q["sampleCount"].as_u64().unwrap_or(0);
        let Some(set_price) = set_q["price"].as_f64().filter(|p| p.is_finite() && *p > 0.) else {
            continue;
        };
        if set_samples < 3 {
            continue;
        }
        let cap = round_price((set_price / (*part_qty as f64)) * 1.15 + 4.0);
        if cap > 0. {
            best_cap = Some(best_cap.map_or(cap, |prev| prev.min(cap)));
        }
    }
    if let Some(cap) = best_cap {
        if raw_price > cap && raw_price - cap >= 5.0 {
            q["uncappedPrice"] = json!(round_price(raw_price));
            q["price"] = json!(cap);
            q["fairPrice"] = json!(cap);
            q["noArbitrageCapped"] = json!(true);
        }
    }
    q
}

#[cfg(test)]
mod tests {
    use super::*;
    fn order(user: &str, p: f64) -> Value {
        order_qty(user, p, 1)
    }
    fn order_qty(user: &str, p: f64, qty: u64) -> Value {
        json!({"id":format!("{user}-{p}-{qty}"),"type":"sell","visible":true,"quantity":qty,"perTrade":1,"platinum":p,"user":{"id":user,"status":"ingame"}})
    }
    fn order_status(user: &str, p: f64, qty: u64, status: &str) -> Value {
        json!({"id":format!("{user}-{p}-{qty}-{status}"),"type":"sell","visible":true,"quantity":qty,"perTrade":1,"platinum":p,"user":{"id":user,"status":status}})
    }
    #[test]
    fn liquid_vaulted_market_with_ten_offline_sellers_must_not_collapse_to_null() {
        let mut orders = vec![
            order("v1", 40.),
            order("v2", 42.),
            order("v3", 45.),
            order("v4", 48.),
            order("v5", 50.),
        ];
        for (i, p) in [6., 7., 7., 7., 7., 7., 7., 8., 8., 8.].into_iter().enumerate() {
            orders.push(order_status(&format!("off-{i}"), p, 1, "offline"));
        }
        let q = calculate(&json!(orders)).unwrap();
        assert_eq!(q["price"], 42.);
    }

    #[test]
    fn steflos_reference_tracks_competitive_depth_and_normalizes_per_trade() {
        for pack in [1, 2] {
            let rows: Vec<Value> = [21., 21., 25., 25., 30.].iter().enumerate().map(|(i, price)| {
                let mut row = order_qty(&format!("steflos-seller-{i}"), price * pack as f64, pack);
                row["perTrade"] = json!(pack);
                row
            }).collect();
            let quote = calculate(&json!(rows)).unwrap();
            assert_eq!(quote["price"], 21.);
            assert_eq!(quote["minimumSell"], 21.);
            assert_eq!(quote["sampleCount"], 5);
            assert_eq!(quote["algorithm"], ALGORITHM);
            assert_eq!(quote["samples"][0]["perTrade"], pack);
        }
        // Single 1-trade undercut does not pull the reference below the 2nd seller.
        let single_flash = calculate(&json!([
            order_qty("s0", 21., 1),
            order_qty("s1", 25., 1),
            order_qty("s2", 25., 1),
            order_qty("s3", 28., 1),
            order_qty("s4", 30., 1),
        ]))
        .unwrap();
        assert_eq!(single_flash["price"], 25.);
    }
    #[test]
    fn shade_prime_supply_wall_and_ingame_priority_prevent_unsellable_prices() {
        // Exact user report: 1 seller listing 12 units at 30p ahead of 35/35/40/45.
        let wall = calculate(&json!([
            order_qty("wall", 30., 12),
            order_qty("s1", 35., 6),
            order_qty("s2", 35., 3),
            order_qty("s3", 40., 3),
            order_qty("s4", 45., 1),
        ]))
        .unwrap();
        assert_eq!(wall["price"], 30.);
        assert_eq!(wall["minimumSell"], 30.);
        assert_eq!(wall["samples"][0]["quantity"], 12);
        assert_eq!(wall["samples"][0]["trades"], 12);

        // Same seller splitting 30p supply across multiple orders accumulates trades.
        let split_wall = calculate(&json!([
            order_qty("wall", 30., 2),
            order_qty("wall", 30., 2),
            order_qty("s1", 35., 6),
            order_qty("s2", 35., 3),
            order_qty("s3", 40., 3),
        ]))
        .unwrap();
        assert_eq!(split_wall["price"], 30.);
        assert_eq!(split_wall["samples"][0]["trades"], 4);

        // Single 1-unit flash undercut at 28p ahead of 35p stays at 35p.
        let flash = calculate(&json!([
            order_qty("flash", 28., 1),
            order_qty("s1", 35., 6),
            order_qty("s2", 35., 3),
            order_qty("s3", 40., 3),
            order_qty("s4", 45., 1),
        ]))
        .unwrap();
        assert_eq!(flash["price"], 35.);

        // Huge-quantity single-seller lowball bait is still rejected before depth pricing.
        let bait_wall = calculate(&json!([
            order_qty("bait", 1., 999),
            order_qty("s1", 35., 6),
            order_qty("s2", 35., 3),
            order_qty("s3", 40., 3),
            order_qty("s4", 45., 1),
        ]))
        .unwrap();
        assert_eq!(bait_wall["price"], 35.);
        assert_eq!(bait_wall["minimumSell"], 1.);

        // Website-only online undercuts do not drag down an active ingame market.
        let web_undercut = calculate(&json!([
            order_status("web", 7., 23, "online"),
            order_status("ig1", 8., 20, "ingame"),
            order_status("ig2", 8., 1, "ingame"),
            order_status("ig3", 8., 3, "ingame"),
        ]))
        .unwrap();
        assert_eq!(web_undercut["price"], 8.);
        assert_eq!(web_undercut["sampleCount"], 3);

        // When fewer than 2 ingame sellers exist, online sellers still provide fallback liquidity.
        let web_fallback = calculate(&json!([
            order_status("web1", 15., 2, "online"),
            order_status("web2", 16., 1, "online"),
            order_status("web3", 18., 1, "online"),
        ]))
        .unwrap();
        assert_eq!(web_fallback["price"], 16.);
        assert_eq!(web_fallback["sampleCount"], 3);
    }
    #[test]
    fn median_uses_five_distinct_online_sellers_and_preserves_evidence() {
        let mut rows = vec![
            order("a", 1.),
            order("a", 2.),
            order("b", 10.),
            order("c", 11.),
            order("d", 12.),
            order("e", 13.),
            order("f", 100.),
        ];
        let mut offline = order("g", 0.1);
        offline["user"]["status"] = json!("offline");
        rows.push(offline);
        let q = calculate(&json!(rows)).unwrap();
        assert_eq!(q["price"], 11.);
        assert_eq!(q["sampleCount"], 5);
        assert_eq!(q["minimumSell"], 1.);
        assert_eq!(q["samples"].as_array().unwrap().len(), 5);
    }
    #[test]
    fn fractions_rank_and_invalid_variants_do_not_mix() {
        let mut a = order_qty("a", 10., 2);
        a["perTrade"] = json!(2);
        let b = order("b", 6.);
        let q = calculate(&json!([a, b])).unwrap();
        assert_eq!(q["price"], 5.5);
        for (key, value) in [
            ("rank", json!(1)),
            ("charges", json!(2)),
            ("subtype", json!("crafted")),
            ("amberStars", json!(1)),
            ("perTrade", json!(0)),
            ("perTrade", json!(-2)),
            ("perTrade", json!("2")),
            ("visible", json!(false)),
        ] {
            let mut o = order("x", 4.);
            o[key] = value;
            assert!(calculate(&json!([o])).unwrap()["price"].is_null());
        }
        assert!(calculate(&json!({"sell":[]})).is_err());
        assert!(calculate(&json!([])).unwrap()["price"].is_null());
    }
    #[test]
    fn sqlite_restart_failure_and_no_orders_have_distinct_semantics() {
        let path = std::env::temp_dir().join(format!(
            "tenno-price-test-{}-{}.sqlite",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let service = PriceEngine::open(&path).unwrap();
        let slug = "styanax_prime_blueprint";
        service.request(slug, "pc").unwrap();
        let at = now();
        service
            .record(
                slug,
                "pc",
                Ok(calculate(&json!([order("a", 10.), order("b", 11.)])).unwrap()),
                at,
            )
            .unwrap();
        assert_eq!(service.quote(slug, "pc").unwrap()["price"], 10.5);
        drop(service);
        let service = PriceEngine::open(&path).unwrap();
        service
            .record(slug, "pc", Err("timeout".into()), at + 1)
            .unwrap();
        let q = service.quote(slug, "pc").unwrap();
        assert_eq!(q["price"], 10.5);
        assert_eq!(q["fetchedAt"], stamp(at));
        assert_eq!(q["error"], "timeout");
        service
            .record(slug, "pc", Ok(calculate(&json!([])).unwrap()), at)
            .unwrap();
        assert!(service.quote(slug, "pc").unwrap()["price"].is_null());
        assert!(service.request("../bad", "pc").is_err());
        assert!(service.request(slug, "bad").is_err());
        drop(service);
        let _ = std::fs::remove_file(&path);
    }
    #[test]
    fn stamp_handles_out_of_range_timestamps_without_panic() {
        assert_eq!(stamp(0), "1970-01-01T00:00:00+00:00");
        assert_eq!(stamp(i64::MAX), "1970-01-01T00:00:00+00:00");
        assert_eq!(stamp(i64::MIN), "1970-01-01T00:00:00+00:00");
        assert_eq!(stamp(1_700_000_000), "2023-11-14T22:13:20+00:00");
    }
    #[test]
    fn stop_sets_shutdown_flag() {
        let path = std::env::temp_dir().join(format!(
            "tenno-price-stop-{}-{}.sqlite",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let service = PriceEngine::open(&path).unwrap();
        assert!(!service.stop.load(Ordering::Acquire));
        service.stop();
        assert!(service.stop.load(Ordering::Acquire));
        drop(service);
        let _ = std::fs::remove_file(&path);
    }
    #[test]
    fn queue_coalesces_duplicate_requests_and_respects_retry_deadline() {
        let path = std::env::temp_dir().join(format!(
            "tenno-price-queue-{}-{}.sqlite",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let service = PriceEngine::open(&path).unwrap();
        {
            let db = service.db.lock().unwrap();
            db.execute("DELETE FROM price_quotes", []).unwrap();
        }
        for _ in 0..20 {
            service.request("styanax_prime_blueprint", "pc").unwrap();
        }
        let job = service.job().unwrap().unwrap();
        assert!(service.job().unwrap().is_none());
        service
            .record(&job.0, &job.1, Err("timeout".into()), now())
            .unwrap();
        service.active.lock().unwrap().clear();
        assert!(service.job().unwrap().is_none());
        drop(service);
        let _ = std::fs::remove_file(&path);
    }
    #[test]
    fn freshness_platform_and_missing_catalog_are_not_hidden() {
        let path = std::env::temp_dir().join(format!(
            "tenno-price-age-{}-{}.sqlite",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let service = PriceEngine::open(&path).unwrap();
        let slug = "styanax_prime_blueprint";
        service
            .record(
                slug,
                "pc",
                Ok(calculate(&json!([order("a", 4.)])).unwrap()),
                now() - 901,
            )
            .unwrap();
        let q = service.quote(slug, "pc").unwrap();
        assert_eq!(q["stale"], true);
        assert_eq!(q["price"], 4.);
        service.request(slug, "xbox").unwrap();
        service
            .record(
                slug,
                "xbox",
                Ok(calculate(&json!([order("b", 8.)])).unwrap()),
                now(),
            )
            .unwrap();
        assert_eq!(service.quote(slug, "xbox").unwrap()["price"], 8.);
        assert_eq!(service.quote(slug, "pc").unwrap()["price"], 4.);
        service
            .record(
                slug,
                "pc",
                Ok(calculate(&json!([order("a", 4.)])).unwrap()),
                now() - 86401,
            )
            .unwrap();
        assert!(service.quote(slug, "pc").unwrap()["price"].is_null());
        {
            let db = service.db.lock().unwrap();
            let n: i64 = db
                .query_row("SELECT COUNT(*) FROM price_observations", [], |r| r.get(0))
                .unwrap();
            assert_eq!(n, 3);
            db.execute("DELETE FROM price_catalog WHERE slug=?1", [slug])
                .unwrap();
        }
        let s = service.snapshot().unwrap();
        assert_eq!(s["coverage"]["required"], 614);
        assert_eq!(s["coverage"]["missingCatalog"], 1);
        assert_eq!(s["coverage"]["complete"], false);
        drop(service);
        let _ = std::fs::remove_file(&path);
    }
    #[test]
    fn upper_tail_bot_outliers_are_trimmed_without_breaking_lowball_resistance() {
        // Exact Athodai Prime Blueprint regression: [4, 5, 29(Slide), 30(Yuna.)] used to compute (5+29)/2 = 17p.
        let athodai = calculate(&json!([
            order("s1", 4.),
            order("s2", 5.),
            order("slide", 29.),
            order("yuna", 30.),
        ]))
        .unwrap();
        assert_eq!(athodai["price"], 4.5);
        assert_eq!(athodai["sampleCount"], 2);
        assert_eq!(athodai["minimumSell"], 4.);

        // Two-seller cliff [5, 29] and [8, 67] must not invent phantom midpoints (17p / 37.5p).
        let two_athodai = calculate(&json!([order("s1", 5.), order("slide", 29.)])).unwrap();
        assert_eq!(two_athodai["price"], 5.);
        assert_eq!(two_athodai["sampleCount"], 1);

        let pressure = calculate(&json!([order("s1", 8.), order("bot", 67.)])).unwrap();
        assert_eq!(pressure["price"], 8.);
        assert_eq!(pressure["sampleCount"], 1);

        // Bronco Prime Blueprint [4, 5, 15, 19] -> lower cluster [4, 5] -> 4.5p.
        let bronco = calculate(&json!([
            order("s1", 4.),
            order("s2", 5.),
            order("s3", 15.),
            order("s4", 19.),
        ]))
        .unwrap();
        assert_eq!(bronco["price"], 4.5);
        assert_eq!(bronco["sampleCount"], 2);

        // 4 real sellers + 1 overpriced bot [4, 4, 4, 5, 29] -> trims bot, keeps 4p.
        let five = calculate(&json!([
            order("s1", 4.),
            order("s2", 4.),
            order("s3", 4.),
            order("s4", 5.),
            order("slide", 29.),
        ]))
        .unwrap();
        assert_eq!(five["price"], 4.);
        assert_eq!(five["sampleCount"], 4);

        // Single lowball bait [1, 10, 11, 12, 13] still resolves to 11p.
        let lowball = calculate(&json!([
            order("bait", 1.),
            order("s1", 10.),
            order("s2", 11.),
            order("s3", 12.),
            order("s4", 13.),
        ]))
        .unwrap();
        assert_eq!(lowball["price"], 11.);
        assert_eq!(lowball["sampleCount"], 5);

        // Off-peak single 60p anchor bot (e.g. damaged_necramech_weapon_stock) against >=4 offline 5p sellers -> rejected, never 60p.
        let mut stock_orders = vec![order("lys_bot", 60.)];
        for (idx, p) in [4., 5., 5., 5., 5., 6.].into_iter().enumerate() {
            let mut off = order(&format!("off-{idx}"), p);
            off["user"]["status"] = json!("offline");
            stock_orders.push(off);
        }
        let stock_quote = calculate(&json!(stock_orders)).unwrap();
        assert!(stock_quote["price"].is_null());
        assert_eq!(stock_quote["sampleCount"], 0);

        // 1 real online seller (10p) + 3 escalating anchor bots [10, 30, 44, 60] against >=4 offline ~9p sellers -> keeps 10p!
        let mut barrel_orders = vec![
            order("real", 10.),
            order("bot1", 30.),
            order("bot2", 44.),
            order("bot3", 60.),
        ];
        for (idx, p) in [8., 9., 9., 10., 10.].into_iter().enumerate() {
            let mut off = order(&format!("b-off-{idx}"), p);
            off["user"]["status"] = json!("offline");
            barrel_orders.push(off);
        }
        let barrel_quote = calculate(&json!(barrel_orders)).unwrap();
        assert_eq!(barrel_quote["price"], 10.);
        assert_eq!(barrel_quote["sampleCount"], 1);

        // Genuine liquid vault shift (>=3 online sellers all at [40, 42, 45, 48] above stale offline 7p) -> preserved!
        let mut vaulted_orders = vec![
            order("v1", 40.),
            order("v2", 42.),
            order("v3", 45.),
            order("v4", 48.),
        ];
        for (idx, p) in [6., 7., 7., 8.].into_iter().enumerate() {
            let mut off = order(&format!("v-off-{idx}"), p);
            off["user"]["status"] = json!("offline");
            vaulted_orders.push(off);
        }
        let vaulted_quote = calculate(&json!(vaulted_orders)).unwrap();
        assert_eq!(vaulted_quote["price"], 42.);
        assert_eq!(vaulted_quote["sampleCount"], 4);
    }
    #[test]
    fn historical_spike_guard_blocks_thin_bot_spikes_and_allows_sustained_or_liquid_shifts() {
        let path = std::env::temp_dir().join(format!(
            "tenno-price-spike-{}-{}.sqlite",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let service = PriceEngine::open(&path).unwrap();
        let slug = "athodai_prime_blueprint";
        let base_t = now() - 3600;
        for i in 0..4 {
            service
                .record(
                    slug,
                    "pc",
                    Ok(calculate(&json!([
                        order("a", 4.),
                        order("b", 4.),
                        order("c", 4.),
                        order("d", 5.),
                    ]))
                    .unwrap()),
                    base_t + i * 600,
                )
                .unwrap();
        }
        assert_eq!(service.quote(slug, "pc").unwrap()["price"], 4.);

        // Case A: 1 real seller (4p) outvoted by 2 bots (29p, 30p) -> anchored to 4p.
        service
            .record(
                slug,
                "pc",
                Ok(calculate(&json!([
                    order("real", 4.),
                    order("slide", 29.),
                    order("yuna", 30.),
                ]))
                .unwrap()),
                base_t + 2400,
            )
            .unwrap();
        assert_eq!(service.quote(slug, "pc").unwrap()["price"], 4.);

        // Case B: single 9999p seller -> retains prior 4p quote.
        service
            .record(
                slug,
                "pc",
                Ok(calculate(&json!([order("troll", 9999.)])).unwrap()),
                base_t + 2500,
            )
            .unwrap();
        assert_eq!(service.quote(slug, "pc").unwrap()["price"], 4.);

        // Case B2: off-peak 2 bots [29, 30] — first time is still blocked (only 1 high prior obs before it? wait: troll+29.5 are 2 high obs).
        // Record a fresh normal 4p tick first, then verify 2 consecutive [29, 30] ticks are blocked and the 3rd sustained tick transitions.
        service
            .record(
                slug,
                "pc",
                Ok(calculate(&json!([order("a", 4.), order("b", 4.), order("c", 5.)])).unwrap()),
                base_t + 2600,
            )
            .unwrap();
        for step in 1..=2 {
            service
                .record(
                    slug,
                    "pc",
                    Ok(calculate(&json!([order("slide", 29.), order("yuna", 30.)])).unwrap()),
                    base_t + 2600 + step * 100,
                )
                .unwrap();
            assert_eq!(
                service.quote(slug, "pc").unwrap()["price"],
                4.,
                "unsustained 2-bot spike step {step} must retain healthy quote"
            );
        }
        // 3rd consecutive high observation is sustained -> transitions to 29.5p.
        service
            .record(
                slug,
                "pc",
                Ok(calculate(&json!([order("slide", 29.), order("yuna", 30.)])).unwrap()),
                base_t + 2900,
            )
            .unwrap();
        assert_eq!(service.quote(slug, "pc").unwrap()["price"], 29.5);

        // High-liquidity (>= 4 sellers) genuine jump transitions immediately.
        let slug2 = "baza_prime_blueprint";
        for i in 0..3 {
            service
                .record(
                    slug2,
                    "pc",
                    Ok(calculate(&json!([order("a", 7.), order("b", 7.), order("c", 8.)])).unwrap()),
                    base_t + i * 600,
                )
                .unwrap();
        }
        service
            .record(
                slug2,
                "pc",
                Ok(calculate(&json!([
                    order("a", 40.),
                    order("b", 42.),
                    order("c", 45.),
                    order("d", 48.),
                    order("e", 50.),
                ]))
                .unwrap()),
                base_t + 2000,
            )
            .unwrap();
        assert_eq!(service.quote(slug2, "pc").unwrap()["price"], 42.);

        drop(service);
        let _ = std::fs::remove_file(&path);
    }
    #[test]
    fn priority_request_outranks_due_required_background_jobs() {
        let path = std::env::temp_dir().join(format!(
            "tenno-price-prio-{}-{}.sqlite",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let service = PriceEngine::open(&path).unwrap();
        // Mark all required=1 items due now, then submit an on-demand priority request for a set (required=0).
        {
            let db = service.db.lock().unwrap();
            db.execute("UPDATE price_quotes SET next_due=0, priority=0", [])
                .unwrap();
        }
        service.request("baza_prime_set", "pc").unwrap();
        let next = service.job().unwrap().unwrap();
        assert_eq!(next, ("baza_prime_set".to_string(), "pc".to_string()));
        drop(service);
        let _ = std::fs::remove_file(&path);
    }
    #[test]
    fn second_open_skips_reseeding_when_signature_matches_and_reseeds_on_mismatch() {
        let path = std::env::temp_dir().join(format!(
            "tenno-price-seed-skip-{}-{}.sqlite",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let sentinel = "styanax_prime_blueprint";
        {
            let service = PriceEngine::open(&path).unwrap();
            let db = service.db.lock().unwrap();
            let stored: String = db
                .query_row(
                    "SELECT value FROM price_meta WHERE key='seed_signature'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(stored, seed_signature());
            let deleted = db
                .execute("DELETE FROM price_catalog WHERE slug=?1", [sentinel])
                .unwrap();
            assert_eq!(deleted, 1);
        }
        {
            let service = PriceEngine::open(&path).unwrap();
            let db = service.db.lock().unwrap();
            let exists: bool = db
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM price_catalog WHERE slug=?1)",
                    [sentinel],
                    |r| r.get(0),
                )
                .unwrap();
            assert!(
                !exists,
                "second open with matching signature and non-empty catalog should skip re-seeding"
            );
            db.execute(
                "UPDATE price_meta SET value='outdated-sig' WHERE key='seed_signature'",
                [],
            )
            .unwrap();
        }
        {
            let service = PriceEngine::open(&path).unwrap();
            let db = service.db.lock().unwrap();
            let exists: bool = db
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM price_catalog WHERE slug=?1)",
                    [sentinel],
                    |r| r.get(0),
                )
                .unwrap();
            assert!(exists, "mismatched seed_signature must re-seed catalog");
        }
        let _ = std::fs::remove_file(&path);
    }
    #[test]
    fn snapshot_uses_cache_and_invalidates_on_record() {
        let path = std::env::temp_dir().join(format!(
            "tenno-price-snap-cache-{}-{}.sqlite",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let service = PriceEngine::open(&path).unwrap();
        let slug = "styanax_prime_blueprint";
        let other = "baza_prime_blueprint";
        let first = service.snapshot().unwrap();
        let initial_rows = first["rows"].as_array().unwrap().len();
        {
            let db = service.db.lock().unwrap();
            db.execute("DELETE FROM price_catalog WHERE slug=?1", [other])
                .unwrap();
        }
        let cached = service.snapshot().unwrap();
        assert_eq!(cached["rows"].as_array().unwrap().len(), initial_rows);
        assert_eq!(cached["fetchedAt"], first["fetchedAt"]);

        service
            .record(
                slug,
                "pc",
                Ok(calculate(&json!([order("a", 12.), order("b", 14.)])).unwrap()),
                now(),
            )
            .unwrap();
        let refreshed = service.snapshot().unwrap();
        let rows = refreshed["rows"].as_array().unwrap();
        assert_eq!(rows.len(), initial_rows - 1);
        let row = rows
            .iter()
            .find(|r| r["slug"].as_str() == Some(slug))
            .unwrap();
        assert_eq!(row["unitPrice"], 13.);
        drop(service);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn request_many_batches_and_schedules_past_cooldown_atomically() {
        let path = std::env::temp_dir().join(format!(
            "tenno-price-req-many-{}-{}.sqlite",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let service = PriceEngine::open(&path).unwrap();
        let slug1 = "baza_prime_set".to_string();
        let slug2 = "styanax_prime_blueprint".to_string();
        {
            let db = service.db.lock().unwrap();
            db.execute("UPDATE price_quotes SET next_due=?1, priority=0", [now() + 3600])
                .unwrap();
        }
        assert!(service.job().unwrap().is_none());

        // Partial invalid batch skips unknown slugs gracefully while scheduling valid unfetched/stale entries.
        service
            .request_many(&[slug1.clone(), "nonexistent_slug_xyz".into()], "pc")
            .unwrap();
        let first = service.job().unwrap().unwrap();
        assert_eq!(first.0, slug1);
        assert!(service.job().unwrap().is_none());
        {
            let db = service.db.lock().unwrap();
            let inserted_unknown: bool = db
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM price_quotes WHERE slug='nonexistent_slug_xyz')",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert!(!inserted_unknown);
        }

        // Valid batch elevates priority and resets next_due past cooldown for unfetched/stale items.
        service
            .request_many(&[slug1.clone(), slug2.clone()], "pc")
            .unwrap();
        let second = service.job().unwrap().unwrap();
        assert_eq!(second.0, slug2);

        drop(service);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn notifier_is_throttled_while_revision_advances() {
        let path = std::env::temp_dir().join(format!(
            "tenno-price-notify-{}-{}.sqlite",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let service = PriceEngine::open(&path).unwrap();
        let initial_rev = service.revision.load(Ordering::Acquire);
        let calls = Arc::new(AtomicU64::new(0));
        let calls_ref = Arc::clone(&calls);
        service.set_notifier(move || {
            calls_ref.fetch_add(1, Ordering::Relaxed);
        });
        let slug = "styanax_prime_blueprint";
        service
            .record(
                slug,
                "pc",
                Ok(calculate(&json!([order("a", 10.)])).unwrap()),
                now(),
            )
            .unwrap();
        service
            .record(
                slug,
                "pc",
                Ok(calculate(&json!([order("a", 11.)])).unwrap()),
                now() + 1,
            )
            .unwrap();
        assert_eq!(service.revision.load(Ordering::Acquire), initial_rev + 2);
        assert_eq!(calls.load(Ordering::Relaxed), 1);

        drop(service);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn trailing_notify_flushes_after_throttle_window() {
        let path = std::env::temp_dir().join(format!(
            "tenno-price-trailing-notify-{}-{}.sqlite",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let service = PriceEngine::open(&path).unwrap();
        let calls = Arc::new(AtomicU64::new(0));
        let calls_ref = Arc::clone(&calls);
        service.set_notifier(move || {
            calls_ref.fetch_add(1, Ordering::Relaxed);
        });
        let slug = "styanax_prime_blueprint";
        service
            .record(
                slug,
                "pc",
                Ok(calculate(&json!([order("a", 10.)])).unwrap()),
                now(),
            )
            .unwrap();
        service
            .record(
                slug,
                "pc",
                Ok(calculate(&json!([order("a", 12.)])).unwrap()),
                now() + 1,
            )
            .unwrap();
        assert_eq!(calls.load(Ordering::Relaxed), 1);
        assert!(service.pending_notify.load(Ordering::Acquire));

        let deadline = Instant::now() + NOTIFY_THROTTLE + Duration::from_secs(2);
        while calls.load(Ordering::Relaxed) < 2 && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(50));
        }
        assert_eq!(calls.load(Ordering::Relaxed), 2);
        assert!(!service.pending_notify.load(Ordering::Acquire));

        service.stop();
        drop(service);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn snapshot_for_platform_isolates_quotes_and_caches_per_platform() {
        let path = std::env::temp_dir().join(format!(
            "tenno-price-platform-snap-{}-{}.sqlite",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let service = PriceEngine::open(&path).unwrap();
        let slug = "styanax_prime_blueprint";
        service.request(slug, "mobile").unwrap();
        service
            .record(
                slug,
                "mobile",
                Ok(calculate(&json!([order("m1", 42.)])).unwrap()),
                now(),
            )
            .unwrap();
        service
            .record(
                slug,
                "pc",
                Ok(calculate(&json!([order("p1", 15.)])).unwrap()),
                now(),
            )
            .unwrap();

        let pc = service.snapshot().unwrap();
        let mobile = service.snapshot_for_platform("mobile").unwrap();
        let defaulted = service.snapshot_for_platform("").unwrap();
        assert_eq!(pc["platform"], "pc");
        assert_eq!(mobile["platform"], "mobile");
        assert_eq!(defaulted["platform"], "pc");
        assert!(service.snapshot_for_platform("steam").is_err());

        let pc_row = pc["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["slug"].as_str() == Some(slug))
            .unwrap();
        let mobile_row = mobile["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["slug"].as_str() == Some(slug))
            .unwrap();
        assert_eq!(pc_row["unitPrice"], 15.);
        assert_eq!(mobile_row["unitPrice"], 42.);

        drop(service);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn read_bounded_json_rejects_oversized_payload() {
        assert_eq!(
            read_bounded_json_reader(&b"{\"ok\":true}"[..], None).unwrap()["ok"],
            true
        );
        assert!(read_bounded_json_reader(
            &b"{}"[..],
            Some((MAX_RESPONSE_BYTES + 1) as u64)
        )
        .unwrap_err()
        .contains("MARKET_RESPONSE_TOO_LARGE"));
        let large = vec![b' '; MAX_RESPONSE_BYTES + 1];
        assert!(read_bounded_json_reader(&large[..], None)
            .unwrap_err()
            .contains("MARKET_RESPONSE_TOO_LARGE"));
    }

    #[test]
    fn case_a_spike_writes_stabilized_history_and_precedes_sustained() {
        let path = std::env::temp_dir().join(format!(
            "tenno-price-case-a-guard-{}-{}.sqlite",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let service = PriceEngine::open(&path).unwrap();
        let slug = "athodai_prime_blueprint";
        let base_t = now() - 3600;
        for i in 0..4 {
            service
                .record(
                    slug,
                    "pc",
                    Ok(calculate(&json!([
                        order("a", 4.),
                        order("b", 4.),
                        order("c", 5.),
                        order("d", 4.),
                    ]))
                    .unwrap()),
                    base_t + i * 300,
                )
                .unwrap();
        }
        assert_eq!(service.quote(slug, "pc").unwrap()["price"], 4.);

        // Repeated 10x Case A bot spikes ([4, 40, 45]) must stay stabilized at 4p
        // and write stabilized 4p observations so history is never poisoned.
        for step in 1..=4 {
            service
                .record(
                    slug,
                    "pc",
                    Ok(calculate(&json!([
                        order("real", 4.),
                        order("bot1", 40.),
                        order("bot2", 45.),
                    ]))
                    .unwrap()),
                    base_t + 1200 + step * 100,
                )
                .unwrap();
            assert_eq!(
                service.quote(slug, "pc").unwrap()["price"],
                4.,
                "repeated Case A spike step {step} must stay anchored to 4p"
            );
        }
        {
            let db = service.db.lock().unwrap();
            let max_obs: f64 = db
                .query_row(
                    "SELECT MAX(price) FROM price_observations WHERE slug=?1 AND platform='pc'",
                    [slug],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(max_obs, 4., "Case A must not write raw 40p spikes into history");
        }

        // Two consecutive 10x single-sample Case B spikes write raw observations (so
        // sustained shifts can later confirm) while keeping the quote at 4p.
        for step in 1..=2 {
            service
                .record(
                    slug,
                    "pc",
                    Ok(calculate(&json!([order("troll", 40.)])).unwrap()),
                    base_t + 1700 + step * 100,
                )
                .unwrap();
            assert_eq!(
                service.quote(slug, "pc").unwrap()["price"],
                4.,
                "Case B single-sample 10x spike step {step} must retain healthy 4p quote"
            );
        }

        // Even with 2 high raw observations at the head of history (`sustained == true`),
        // a returning real 4p seller alongside 2 bots ([4, 40, 45]) must hit Case A first
        // and stabilize back to 4p instead of letting `sustained` bypass Case A.
        service
            .record(
                slug,
                "pc",
                Ok(calculate(&json!([
                    order("real", 4.),
                    order("bot1", 40.),
                    order("bot2", 45.),
                ]))
                .unwrap()),
                base_t + 2000,
            )
            .unwrap();
        assert_eq!(service.quote(slug, "pc").unwrap()["price"], 4.);

        drop(service);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn request_many_preserves_fresh_cache_and_rewinds_stale_or_unfetched() {
        let path = std::env::temp_dir().join(format!(
            "tenno-price-req-many-fresh-{}-{}.sqlite",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let service = PriceEngine::open(&path).unwrap();
        let fresh_slug = "baza_prime_set".to_string();
        let stale_slug = "styanax_prime_blueprint".to_string();
        let unfetched_slug = "athodai_prime_blueprint".to_string();
        let t = now();
        {
            let db = service.db.lock().unwrap();
            db.execute("UPDATE price_quotes SET next_due=?1, priority=0", [t + 3600])
                .unwrap();
            db.execute(
                "UPDATE price_quotes SET fetched=?1, next_due=?2, priority=0 WHERE slug=?3 AND platform='pc'",
                params![t - 60, t + 540, fresh_slug],
            )
            .unwrap();
            db.execute(
                "UPDATE price_quotes SET fetched=?1, next_due=?2, priority=0 WHERE slug=?3 AND platform='pc'",
                params![t - 700, t + 300, stale_slug],
            )
            .unwrap();
            db.execute(
                "UPDATE price_quotes SET fetched=NULL, next_due=?1, priority=0 WHERE slug=?2 AND platform='pc'",
                params![t + 3600, unfetched_slug],
            )
            .unwrap();
        }

        // Requesting a fresh item alongside an unknown slug must not rewind next_due.
        service
            .request_many(&[fresh_slug.clone(), "unknown_slug_ignored".into()], "pc")
            .unwrap();
        assert!(service.job().unwrap().is_none());

        // Single-item unknown slug request still errors explicitly.
        assert!(service.request("unknown_slug_ignored", "pc").is_err());

        // Stale and unfetched entries ARE rewound and scheduled; fresh entry stays unscheduled.
        service
            .request_many(
                &[
                    fresh_slug.clone(),
                    stale_slug.clone(),
                    unfetched_slug.clone(),
                    "another_unknown".into(),
                ],
                "pc",
            )
            .unwrap();
        let j1 = service.job().unwrap().unwrap().0;
        let j2 = service.job().unwrap().unwrap().0;
        assert!(service.job().unwrap().is_none());
        let picked = [j1, j2];
        assert!(picked.contains(&stale_slug));
        assert!(picked.contains(&unfetched_slug));
        assert!(!picked.contains(&fresh_slug));

        drop(service);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn shutdown_skips_record_and_never_persists_stopped_error() {
        let path = std::env::temp_dir().join(format!(
            "tenno-price-shutdown-{}-{}.sqlite",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let service = PriceEngine::open(&path).unwrap();
        let slug = "styanax_prime_blueprint";
        {
            let db = service.db.lock().unwrap();
            db.execute("DELETE FROM price_quotes", []).unwrap();
        }
        service.request(slug, "pc").unwrap();
        let (job_slug, job_platform) = service.job().unwrap().unwrap();
        assert_eq!(job_slug, slug);
        assert!(service
            .active
            .lock()
            .unwrap()
            .contains(&(job_slug.clone(), job_platform.clone())));

        service.stop();
        service.run_job(&job_slug, &job_platform);

        assert!(!service
            .active
            .lock()
            .unwrap()
            .contains(&(job_slug.clone(), job_platform.clone())));
        let db = service.db.lock().unwrap();
        let obs_count: i64 = db
            .query_row("SELECT COUNT(*) FROM price_observations", [], |r| r.get(0))
            .unwrap();
        assert_eq!(obs_count, 0, "shutdown must not write stopped observations");
        let (failures, error): (i64, Option<String>) = db
            .query_row(
                "SELECT failures, error FROM price_quotes WHERE slug=?1 AND platform='pc'",
                [slug],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(failures, 0);
        assert!(error.is_none(), "shutdown must never persist Price engine stopped");

        drop(db);
        drop(service);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn expired_quotes_null_sample_fields_in_quote_and_snapshot() {
        let path = std::env::temp_dir().join(format!(
            "tenno-price-expired-fields-{}-{}.sqlite",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let service = PriceEngine::open(&path).unwrap();
        let slug = "styanax_prime_blueprint";
        let mut buy_order = order("buyer", 8.);
        buy_order["type"] = json!("buy");
        let computed = calculate(&json!([order("s1", 10.), order("s2", 12.), buy_order])).unwrap();

        // Record an expired (>24h) quote.
        service
            .record(slug, "pc", Ok(computed.clone()), now() - 86401)
            .unwrap();
        let q = service.quote(slug, "pc").unwrap();
        assert!(q["price"].is_null());
        assert!(q["sampleCount"].is_null());
        assert!(q["minimumSell"].is_null());
        assert!(q["maximumBuy"].is_null());
        assert!(q["samples"].is_null());
        assert_eq!(q["stale"], true);

        let snap = service.snapshot_for_platform("pc").unwrap();
        let row = snap["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["slug"].as_str() == Some(slug))
            .unwrap();
        assert!(row["unitPrice"].is_null());
        assert!(row["sampleCount"].is_null());
        assert!(row["minimumSell"].is_null());
        assert!(row["maximumBuy"].is_null());
        assert!(row["samples"].is_null());
        assert_eq!(row["stale"], true);

        // Fresh quote restores all fields in both quote and snapshot.
        service.record(slug, "pc", Ok(computed), now()).unwrap();
        let q_fresh = service.quote(slug, "pc").unwrap();
        assert_eq!(q_fresh["price"], 11.);
        assert_eq!(q_fresh["sampleCount"], 2);
        assert_eq!(q_fresh["minimumSell"], 10.);
        assert_eq!(q_fresh["maximumBuy"], 8.);
        assert_eq!(q_fresh["samples"].as_array().unwrap().len(), 2);

        let snap_fresh = service.snapshot_for_platform("pc").unwrap();
        let row_fresh = snap_fresh["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["slug"].as_str() == Some(slug))
            .unwrap();
        assert_eq!(row_fresh["unitPrice"], 11.);
        assert_eq!(row_fresh["sampleCount"], 2);
        assert_eq!(row_fresh["minimumSell"], 10.);
        assert_eq!(row_fresh["maximumBuy"], 8.);
        assert_eq!(row_fresh["samples"].as_array().unwrap().len(), 2);

        drop(service);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn cold_bounty_mods_resist_multi_bot_gouging_and_preserve_online_fallback() {
        let mut targeting_offpeak = vec![
            order_status("bot1", 25., 1, "online"),
            order_status("bot2", 30., 1, "ingame"),
            order_status("bot3", 35., 1, "ingame"),
        ];
        for (idx, p) in [8., 8., 9., 9., 9., 9., 9., 10., 10., 10., 10., 10.]
            .into_iter()
            .enumerate()
        {
            targeting_offpeak.push(order_status(&format!("ts-off-{idx}"), p, 1, "offline"));
        }
        let q_offpeak = calculate(&json!(targeting_offpeak)).unwrap();
        assert!(q_offpeak["price"].is_null());
        assert_eq!(q_offpeak["sampleCount"], 0);

        let mut targeting_with_real = vec![
            order_status("real_wall", 13., 4, "in_game"),
            order_status("web_high", 25., 1, "online"),
            order_status("ig_high", 35., 1, "ingame"),
        ];
        for (idx, p) in [8., 8., 9., 9., 9., 9., 9., 10., 10., 10.]
            .into_iter()
            .enumerate()
        {
            targeting_with_real.push(order_status(&format!("tsr-off-{idx}"), p, 1, "offline"));
        }
        let q_real = calculate(&json!(targeting_with_real)).unwrap();
        assert_eq!(q_real["price"], 13.);
        assert_eq!(q_real["sampleCount"], 1);
        assert_eq!(q_real["samples"][0]["status"], "ingame");

        let mut online_rescue = vec![
            order_status("ig_bot1", 49., 2, "ingame"),
            order_status("ig_bot2", 50., 5, "ingame"),
            order_status("ig_bot3", 50., 3, "ingame"),
            order_status("web1", 9., 2, "online"),
            order_status("web2", 10., 1, "online"),
        ];
        for (idx, p) in [8., 9., 9., 9., 10., 10.].into_iter().enumerate() {
            online_rescue.push(order_status(&format!("or-off-{idx}"), p, 1, "offline"));
        }
        let q_rescue = calculate(&json!(online_rescue)).unwrap();
        assert_eq!(q_rescue["price"], 9.5);
        assert_eq!(q_rescue["sampleCount"], 2);

        let mut single_online_rescue = vec![
            order_status("ig_bot1", 35., 1, "ingame"),
            order_status("ig_bot2", 50., 2, "ingame"),
            order_status("web_honest", 10., 2, "online"),
        ];
        for (idx, p) in [8., 9., 9., 9., 10.].into_iter().enumerate() {
            single_online_rescue.push(order_status(&format!("sor-off-{idx}"), p, 1, "offline"));
        }
        let q_single_rescue = calculate(&json!(single_online_rescue)).unwrap();
        assert_eq!(q_single_rescue["price"], 10.);
        assert_eq!(q_single_rescue["sampleCount"], 1);

        let mut saxum_offpeak = vec![
            order_status("punk", 70., 1, "ingame"),
            order_status("squib", 70., 1, "ingame"),
        ];
        for (idx, p) in [
            35., 35., 39., 40., 40., 40., 45., 45., 45., 49., 49., 50., 50., 50., 50., 50., 50.,
            50., 50., 50.,
        ]
        .into_iter()
        .enumerate()
        {
            saxum_offpeak.push(order_status(&format!("sx-off-{idx}"), p, 1, "offline"));
        }
        let q_saxum_offpeak = calculate(&json!(saxum_offpeak)).unwrap();
        assert!(q_saxum_offpeak["price"].is_null());

        let mut jugulus_live = vec![
            order_status("movisu", 40., 1, "ingame"),
            order_status("josuo", 50., 2, "ingame"),
            order_status("obri", 84., 2, "ingame"),
        ];
        for (idx, p) in [
            35., 40., 48., 48., 50., 50., 50., 50., 50., 50., 55., 59., 60., 60., 60., 65., 65.,
            70., 70., 70.,
        ]
        .into_iter()
        .enumerate()
        {
            jugulus_live.push(order_status(&format!("jg-off-{idx}"), p, 1, "offline"));
        }
        let q_jugulus = calculate(&json!(jugulus_live)).unwrap();
        assert_eq!(q_jugulus["price"], 45.);
        assert_eq!(q_jugulus["sampleCount"], 2);

        let mut necramech_barrel = vec![
            order_status("real5", 5., 1, "ingame"),
            order_status("mid10", 10., 1, "ingame"),
            order_status("bot15", 15., 1, "ingame"),
            order_status("bot30", 30., 1, "ingame"),
        ];
        for (idx, p) in [5., 5., 5., 5., 5., 5.].into_iter().enumerate() {
            necramech_barrel.push(order_status(&format!("nb-off-{idx}"), p, 1, "offline"));
        }
        let q_nb = calculate(&json!(necramech_barrel)).unwrap();
        assert_eq!(q_nb["price"], 7.5);
        assert_eq!(q_nb["sampleCount"], 2);
    }

    #[test]
    fn cold_mod_bot_guard_migration_purges_poisoned_quotes_and_observations_once() {
        let path = std::env::temp_dir().join(format!(
            "tenno-price-cold-mod-mig-{}-{}.sqlite",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let slug = "targeting_subsystem";
        let t = now() - 120;
        {
            let service = PriceEngine::open(&path).unwrap();
            service.request(slug, "pc").unwrap();
            for step in 0..3 {
                service
                    .record(
                        slug,
                        "pc",
                        Ok(calculate(&json!([order("bot1", 50.), order("bot2", 50.)])).unwrap()),
                        t + step * 10,
                    )
                    .unwrap();
            }
            assert_eq!(service.quote(slug, "pc").unwrap()["price"], 50.);
            let db = service.db.lock().unwrap();
            db.execute(
                "DELETE FROM price_meta WHERE key='cold_mod_bot_guard_rev'",
                [],
            )
            .unwrap();
        }
        {
            let service = PriceEngine::open(&path).unwrap();
            let migrated = service.quote(slug, "pc").unwrap();
            assert!(migrated["price"].is_null());
            {
                let db = service.db.lock().unwrap();
                let obs_count: i64 = db
                    .query_row("SELECT COUNT(*) FROM price_observations", [], |r| r.get(0))
                    .unwrap();
                assert_eq!(obs_count, 0);
            }
            service
                .record(
                    slug,
                    "pc",
                    Ok(calculate(&json!([order("s1", 10.), order("s2", 10.)])).unwrap()),
                    now(),
                )
                .unwrap();
            assert_eq!(service.quote(slug, "pc").unwrap()["price"], 10.);
        }
        {
            let service = PriceEngine::open(&path).unwrap();
            assert_eq!(service.quote(slug, "pc").unwrap()["price"], 10.);
        }
        let _ = std::fs::remove_file(&path);
    }
}

pub struct PriceEngine {
    db: Mutex<Connection>,
    active: Mutex<HashSet<(String, String)>>,
    active_platforms: Mutex<BTreeSet<String>>,
    stop: AtomicBool,
    client: reqwest::blocking::Client,
    revision: AtomicU64,
    snapshot_cache: Mutex<HashMap<String, (u64, i64, Value)>>,
    notifier: Mutex<Option<Box<dyn Fn() + Send + Sync>>>,
    last_notified: Mutex<Option<Instant>>,
    pending_notify: AtomicBool,
    notify_timer_armed: AtomicBool,
    self_weak: Mutex<Option<Weak<Self>>>,
    app_dir: Option<PathBuf>,
    feed_wake: Arc<(Mutex<u64>, Condvar)>,
}
impl PriceEngine {
    fn track_platform(&self, platform: &str) {
        if ["pc", "ps4", "xbox", "switch", "mobile"].contains(&platform) {
            if let Ok(mut set) = self.active_platforms.lock() {
                set.insert(platform.to_string());
            }
        }
    }
    fn tracked_platforms(&self) -> Vec<String> {
        self.active_platforms
            .lock()
            .map(|set| set.iter().cloned().collect())
            .unwrap_or_else(|_| vec!["pc".to_string()])
    }
    pub fn set_notifier(&self, callback: impl Fn() + Send + Sync + 'static) {
        if let Ok(mut slot) = self.notifier.lock() {
            *slot = Some(Box::new(callback));
        }
    }
    fn invoke_notifier(&self) {
        if let Ok(slot) = self.notifier.lock() {
            if let Some(cb) = slot.as_ref() {
                cb();
            }
        }
    }
    pub(crate) fn flush_pending_notify(&self) {
        if self.stop.load(Ordering::Relaxed) || !self.pending_notify.load(Ordering::Acquire) {
            return;
        }
        let should_notify = if let Ok(mut last) = self.last_notified.lock() {
            if !self.pending_notify.load(Ordering::Acquire) {
                false
            } else {
                let now_inst = Instant::now();
                if last.is_none_or(|prev| now_inst.duration_since(prev) >= NOTIFY_THROTTLE) {
                    *last = Some(now_inst);
                    self.pending_notify.store(false, Ordering::Release);
                    true
                } else {
                    false
                }
            }
        } else {
            false
        };
        if should_notify {
            self.invoke_notifier();
        }
    }
    fn schedule_trailing_notify(&self) {
        if self.stop.load(Ordering::Relaxed) {
            return;
        }
        if self
            .notify_timer_armed
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return;
        }
        let weak = self.self_weak.lock().ok().and_then(|slot| slot.clone());
        let Some(weak) = weak else {
            self.notify_timer_armed.store(false, Ordering::Release);
            return;
        };
        let _ = std::thread::Builder::new()
            .name("price-notify-flush".into())
            .spawn(move || loop {
                let Some(engine) = weak.upgrade() else {
                    break;
                };
                if engine.stop.load(Ordering::Relaxed)
                    || !engine.pending_notify.load(Ordering::Acquire)
                {
                    engine.notify_timer_armed.store(false, Ordering::Release);
                    break;
                }
                let remaining = engine
                    .last_notified
                    .lock()
                    .ok()
                    .and_then(|last| *last)
                    .map(|prev| NOTIFY_THROTTLE.saturating_sub(prev.elapsed()))
                    .unwrap_or(Duration::ZERO);
                if !remaining.is_zero() {
                    let step = remaining.min(Duration::from_millis(100));
                    drop(engine);
                    std::thread::sleep(step);
                    continue;
                }
                engine.notify_timer_armed.store(false, Ordering::Release);
                engine.flush_pending_notify();
                if !engine.pending_notify.load(Ordering::Acquire)
                    || engine
                        .notify_timer_armed
                        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
                        .is_err()
                {
                    break;
                }
            });
    }
    fn bump_revision(&self) {
        self.revision.fetch_add(1, Ordering::AcqRel);
        if let Ok(mut cache) = self.snapshot_cache.lock() {
            cache.clear();
        }
        let should_notify = if let Ok(mut last) = self.last_notified.lock() {
            let now_inst = Instant::now();
            if last.is_none_or(|prev| now_inst.duration_since(prev) >= NOTIFY_THROTTLE) {
                *last = Some(now_inst);
                self.pending_notify.store(false, Ordering::Release);
                true
            } else {
                self.pending_notify.store(true, Ordering::Release);
                false
            }
        } else {
            false
        };
        if should_notify {
            self.invoke_notifier();
        } else {
            self.schedule_trailing_notify();
        }
    }
    pub fn open(path: &Path) -> Result<Arc<Self>, String> {
        let mut db = Connection::open(path).map_err(task_err)?;
        db.busy_timeout(Duration::from_secs(2)).map_err(task_err)?;
        db.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS price_catalog(slug TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS price_quotes(slug TEXT NOT NULL,platform TEXT NOT NULL,required INTEGER NOT NULL DEFAULT 0,fetched INTEGER,attempted INTEGER,next_due INTEGER NOT NULL DEFAULT 0,failures INTEGER NOT NULL DEFAULT 0,error TEXT,quote TEXT,priority INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(slug,platform)); CREATE INDEX IF NOT EXISTS idx_price_quotes_due ON price_quotes(platform, next_due, priority DESC, required DESC); CREATE TABLE IF NOT EXISTS price_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS price_observations(slug TEXT NOT NULL,platform TEXT NOT NULL,attempted INTEGER NOT NULL,price REAL,sample_count INTEGER,error TEXT,algorithm TEXT NOT NULL); CREATE INDEX IF NOT EXISTS price_observations_time ON price_observations(attempted); CREATE INDEX IF NOT EXISTS price_observations_slug_time ON price_observations(slug,platform,attempted DESC);").map_err(task_err)?;
        let signature = seed_signature();
        let stored_signature: Option<String> = db
            .query_row(
                "SELECT value FROM price_meta WHERE key='seed_signature'",
                [],
                |r| r.get(0),
            )
            .optional()
            .map_err(task_err)?;
        let catalog_non_empty: bool = db
            .query_row("SELECT EXISTS(SELECT 1 FROM price_catalog)", [], |r| r.get(0))
            .map_err(task_err)?;
        let mut seeded = false;
        let guard_rev: Option<String> = db
            .query_row(
                "SELECT value FROM price_meta WHERE key='thin_bot_guard_rev'",
                [],
                |r| r.get(0),
            )
            .optional()
            .map_err(task_err)?;
        if guard_rev.as_deref() != Some("v1") {
            let tx = db.transaction().map_err(task_err)?;
            tx.execute(
                "UPDATE price_quotes SET fetched=NULL, quote=NULL, next_due=0 \
                 WHERE quote IS NOT NULL AND COALESCE(CAST(json_extract(quote, '$.sampleCount') AS INTEGER), 0) <= 2",
                [],
            )
            .map_err(task_err)?;
            tx.execute(
                "INSERT OR REPLACE INTO price_meta VALUES('thin_bot_guard_rev','v1')",
                [],
            )
            .map_err(task_err)?;
            tx.commit().map_err(task_err)?;
            seeded = true;
        }
        let depth_rev: Option<String> = db
            .query_row(
                "SELECT value FROM price_meta WHERE key='depth_clearing_rev'",
                [],
                |r| r.get(0),
            )
            .optional()
            .map_err(task_err)?;
        if depth_rev.as_deref() != Some("v1") {
            let tx = db.transaction().map_err(task_err)?;
            tx.execute(
                "UPDATE price_quotes SET next_due=0 WHERE quote IS NOT NULL",
                [],
            )
            .map_err(task_err)?;
            tx.execute(
                "INSERT OR REPLACE INTO price_meta VALUES('depth_clearing_rev','v1')",
                [],
            )
            .map_err(task_err)?;
            tx.commit().map_err(task_err)?;
            seeded = true;
        }
        let cold_bot_rev: Option<String> = db
            .query_row(
                "SELECT value FROM price_meta WHERE key='cold_mod_bot_guard_rev'",
                [],
                |r| r.get(0),
            )
            .optional()
            .map_err(task_err)?;
        if cold_bot_rev.as_deref() != Some("v1") {
            let tx = db.transaction().map_err(task_err)?;
            tx.execute(
                "UPDATE price_quotes SET fetched=NULL, quote=NULL, next_due=0 WHERE quote IS NOT NULL",
                [],
            )
            .map_err(task_err)?;
            tx.execute("DELETE FROM price_observations", [])
                .map_err(task_err)?;
            tx.execute(
                "INSERT OR REPLACE INTO price_meta VALUES('cold_mod_bot_guard_rev','v1')",
                [],
            )
            .map_err(task_err)?;
            tx.commit().map_err(task_err)?;
            seeded = true;
        }
        if stored_signature.as_deref() != Some(signature.as_str()) || !catalog_non_empty {
            let transaction = db.transaction().map_err(task_err)?;
            let seed: Value = serde_json::from_str(SEED_WM_PRICES).map_err(|e| {
                crate::i18n_error::with_detail("PRICE_ENGINE_SEED_INVALID", e)
            })?;
            for row in seed["rows"].as_array().ok_or_else(|| {
                crate::i18n_error::with_detail("PRICE_ENGINE_SEED_INVALID", "rows")
            })? {
                transaction
                    .execute(
                        "INSERT OR IGNORE INTO price_catalog VALUES(?1,?2)",
                        params![row["slug"].as_str(), row.to_string()],
                    )
                    .map_err(task_err)?;
            }
            let relics: Value = serde_json::from_str(SEED_RELIC_CATALOG).map_err(|e| {
                crate::i18n_error::with_detail("PRICE_ENGINE_SEED_INVALID", e)
            })?;
            for relic in relics["items"].as_array().ok_or_else(|| {
                crate::i18n_error::with_detail("PRICE_ENGINE_SEED_INVALID", "relics")
            })? {
                for reward in relic["rewards"].as_array().ok_or_else(|| {
                    crate::i18n_error::with_detail("PRICE_ENGINE_SEED_INVALID", "rewards")
                })? {
                    if let Some(slug) = reward["marketSlug"].as_str() {
                        transaction.execute("INSERT INTO price_quotes(slug,platform,required) VALUES(?1,'pc',1) ON CONFLICT(slug,platform) DO UPDATE SET required=1",[slug]).map_err(task_err)?;
                    }
                }
            }
            // Pre-register Prime sets as low-priority background targets (required=0)
            // so overlay set prices warm naturally without inflating coverage.required.
            let sets: Value = serde_json::from_str(SEED_INVENTORY_SETS).map_err(|e| {
                crate::i18n_error::with_detail("PRICE_ENGINE_SEED_INVALID", e)
            })?;
            if let Some(set_rows) = sets["sets"].as_array() {
                for set in set_rows {
                    if let Some(slug) = set["slug"].as_str() {
                        transaction
                            .execute(
                                "INSERT OR IGNORE INTO price_quotes(slug,platform,required) SELECT slug,'pc',0 FROM price_catalog WHERE slug=?1",
                                [slug],
                            )
                            .map_err(task_err)?;
                    }
                }
            }
            // Seed only same-algorithm observations, preserving their actual timestamps.
            if let Some(seed_rows) = seed["rows"].as_array() {
                for row in seed_rows {
                    if row["algorithm"] != ALGORITHM {
                        continue;
                    }
                    if let Some(t) = row["priceFetchedAt"]
                        .as_str()
                        .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
                        .map(|t| t.timestamp())
                    {
                        if t > now() || now() - t > 86400 {
                            continue;
                        }
                        let quote = json!({"price":row["unitPrice"],"sampleCount":row["sampleCount"],"minimumSell":row["minimumSell"],"maximumBuy":row["maximumBuy"],"samples":row["samples"],"algorithm":ALGORITHM,"source":SOURCE});
                        transaction.execute("INSERT INTO price_quotes(slug,platform,fetched,next_due,quote) VALUES(?1,'pc',?2,?3,?4) ON CONFLICT(slug,platform) DO UPDATE SET fetched=excluded.fetched,next_due=excluded.next_due,quote=excluded.quote WHERE price_quotes.fetched IS NULL OR price_quotes.fetched<excluded.fetched",params![row["slug"].as_str(),t,t+600,quote.to_string()]).map_err(task_err)?;
                    }
                }
            }
            transaction
                .execute(
                    "INSERT OR REPLACE INTO price_meta VALUES('seed_signature',?1)",
                    [&signature],
                )
                .map_err(task_err)?;
            transaction.commit().map_err(task_err)?;
            seeded = true;
        }
        let mut initial_platforms = BTreeSet::from(["pc".to_string()]);
        if let Ok(mut stmt) = db.prepare("SELECT DISTINCT platform FROM price_quotes") {
            if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
                for p in rows.flatten() {
                    if ["pc", "ps4", "xbox", "switch", "mobile"].contains(&p.as_str()) {
                        initial_platforms.insert(p);
                    }
                }
            }
        }
        let client = reqwest::blocking::Client::builder()
            .https_only(true)
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(8))
            .connect_timeout(Duration::from_secs(3))
            .user_agent("TennoLedger/0.1.8 (Warframe companion; public reference prices)")
            .build()
            .map_err(http_err)?;
        let app_dir = path.parent().map(Path::to_path_buf);
        let engine = Arc::new(Self {
            db: Mutex::new(db),
            active: Mutex::new(HashSet::new()),
            active_platforms: Mutex::new(initial_platforms),
            stop: AtomicBool::new(false),
            client,
            revision: AtomicU64::new(if seeded { 1 } else { 0 }),
            snapshot_cache: Mutex::new(HashMap::new()),
            notifier: Mutex::new(None),
            last_notified: Mutex::new(None),
            pending_notify: AtomicBool::new(false),
            notify_timer_armed: AtomicBool::new(false),
            self_weak: Mutex::new(None),
            app_dir,
            feed_wake: Arc::new((Mutex::new(0), Condvar::new())),
        });
        if let Ok(mut slot) = engine.self_weak.lock() {
            *slot = Some(Arc::downgrade(&engine));
        }
        Ok(engine)
    }
    pub fn request(&self, slug: &str, platform: &str) -> Result<(), String> {
        if !["pc", "ps4", "xbox", "switch", "mobile"].contains(&platform) {
            return Err(crate::i18n_error::code("MARKET_PLATFORM_UNSUPPORTED"));
        }
        if !valid_catalog_slug(slug) {
            return Err(crate::i18n_error::code("MARKET_SLUG_INVALID"));
        }
        self.track_platform(platform);
        let db = self.db.lock().map_err(db_lock_err)?;
        let exists: bool = db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM price_catalog WHERE slug=?1)",
                [slug],
                |r| r.get(0),
            )
            .map_err(task_err)?;
        if !exists {
            return Err(crate::i18n_error::code("CATALOG_ITEM_NOT_FOUND"));
        }
        let at = now();
        db.execute(
            "INSERT INTO price_quotes(slug,platform,priority,next_due) VALUES(?1,?2,2,0) \
             ON CONFLICT(slug,platform) DO UPDATE SET priority=MAX(price_quotes.priority, 2), \
             next_due=CASE \
               WHEN (fetched IS NULL OR fetched <= ?3 - 600 OR next_due <= ?3) \
                 AND NOT (failures > 0 AND attempted IS NOT NULL AND attempted > ?3 - 15) \
               THEN MIN(next_due, ?3) \
               ELSE next_due \
             END",
            params![slug, platform, at],
        )
        .map_err(task_err)?;
        Ok(())
    }
    pub fn request_many(&self, slugs: &[String], platform: &str) -> Result<(), String> {
        if !["pc", "ps4", "xbox", "switch", "mobile"].contains(&platform) {
            return Err(crate::i18n_error::code("MARKET_PLATFORM_UNSUPPORTED"));
        }
        self.track_platform(platform);
        if slugs.is_empty() {
            return Ok(());
        }
        let at = now();
        let mut db = self.db.lock().map_err(db_lock_err)?;
        let tx = db.transaction().map_err(task_err)?;
        {
            let mut check = tx
                .prepare_cached("SELECT EXISTS(SELECT 1 FROM price_catalog WHERE slug=?1)")
                .map_err(task_err)?;
            let mut upsert = tx
                .prepare_cached(
                    "INSERT INTO price_quotes(slug,platform,priority,next_due) VALUES(?1,?2,1,0) \
                     ON CONFLICT(slug,platform) DO UPDATE SET priority=1, \
                     next_due=CASE WHEN fetched IS NULL OR fetched <= ?3 - 600 OR next_due <= ?3 \
                     THEN MIN(next_due, ?3) ELSE next_due END",
                )
                .map_err(task_err)?;
            for slug in slugs {
                if !valid_catalog_slug(slug) {
                    continue;
                }
                let exists: bool = check
                    .query_row([slug.as_str()], |r| r.get(0))
                    .map_err(task_err)?;
                if !exists {
                    continue;
                }
                upsert
                    .execute(params![slug.as_str(), platform, at])
                    .map_err(task_err)?;
            }
        }
        tx.commit().map_err(task_err)?;
        Ok(())
    }
    fn job(&self) -> Result<Option<(String, String)>, String> {
        let mut active = self.active.lock().map_err(db_lock_err)?;
        let db = self.db.lock().map_err(db_lock_err)?;
        let current = now();
        let feed_fresh = db
            .query_row(
                "SELECT value FROM price_meta WHERE key='feed_last_synced_at'",
                [],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .ok()
            .flatten()
            .and_then(|s| s.parse::<i64>().ok())
            .is_some_and(|ts| (0..=7200).contains(&(current - ts)));
        let sql = if feed_fresh {
            "SELECT slug,platform FROM price_quotes WHERE priority>0 AND next_due<=?1 ORDER BY priority DESC,required DESC,COALESCE(fetched,0),next_due LIMIT 64"
        } else {
            "SELECT slug,platform FROM price_quotes WHERE next_due<=?1 ORDER BY priority DESC,required DESC,COALESCE(fetched,0),next_due LIMIT 64"
        };
        let mut statement = db.prepare(sql).map_err(task_err)?;
        let rows = statement
            .query_map([current], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })
            .map_err(task_err)?;
        for row in rows {
            let key = row.map_err(task_err)?;
            if active.insert(key.clone()) {
                return Ok(Some(key));
            }
        }
        Ok(None)
    }
    fn stabilize_quote_with_history(
        db: &rusqlite::Transaction<'_>,
        slug: &str,
        platform: &str,
        mut q: Value,
        at: i64,
        history: &[f64],
    ) -> Result<Option<Value>, String> {
        let Some(raw_price) = q["price"].as_f64().filter(|p| p.is_finite() && *p > 0.) else {
            return Ok(Some(q));
        };
        let sample_count = q["sampleCount"].as_u64().unwrap_or(0);
        if sample_count > 3 || history.len() < 3 {
            return Ok(Some(q));
        }
        let mut sorted_history = history.to_vec();
        sorted_history.sort_by(f64::total_cmp);
        let Some(baseline) = median_f64(&sorted_history) else {
            return Ok(Some(q));
        };
        if raw_price < baseline * 2.2 || raw_price - baseline < 8.0 {
            return Ok(Some(q));
        }

        // Case A: lowest live ask still matches the recent baseline (e.g. [4, 29, 30]
        // where 1 real seller is outvoted by 2 overpriced 24/7 bots). Anchor to the
        // live asks consistent with history instead of letting bots hijack the median.
        // Evaluate before `sustained` so returning real sellers always override bot noise.
        let min_sell = q["minimumSell"]
            .as_f64()
            .filter(|p| p.is_finite() && *p > 0.);
        let near_baseline_cap = (baseline * 1.6).max(baseline + 4.0);
        if let Some(min_p) = min_sell.filter(|m| *m <= near_baseline_cap) {
            let sample_cap = (baseline * 1.8).max(baseline + 4.0);
            let kept: Vec<Value> = q["samples"]
                .as_array()
                .map(|arr| {
                    arr.iter()
                        .filter(|s| {
                            s["unitPrice"]
                                .as_f64()
                                .is_some_and(|u| u.is_finite() && u > 0. && u <= sample_cap)
                        })
                        .cloned()
                        .collect()
                })
                .unwrap_or_default();
            if !kept.is_empty() {
                let mut pairs: Vec<(f64, u64)> = kept
                    .iter()
                    .filter_map(|s| {
                        let unit = s["unitPrice"].as_f64()?;
                        let trades = s["trades"].as_u64().unwrap_or(1).max(1);
                        Some((unit, trades))
                    })
                    .collect();
                pairs.sort_by(|a, b| a.0.total_cmp(&b.0).then_with(|| b.1.cmp(&a.1)));
                if let Some(m) = clearing_price_pairs(&pairs) {
                    q["price"] = json!(round_price(m));
                    q["sampleCount"] = json!(kept.len());
                    q["samples"] = json!(kept);
                    return Ok(Some(q));
                }
            }
            q["price"] = json!(round_price(min_p));
            return Ok(Some(q));
        }

        // If the 2 most recent prior observations already moved above the spike
        // threshold, treat this as a genuine sustained price shift rather than noise.
        let sustained = history.len() >= 2
            && history[0] >= baseline * 1.8
            && history[1] >= baseline * 1.8;
        if sustained {
            return Ok(Some(q));
        }

        // Case B: extremely thin liquidity (<= 2 sellers) where even the lowest ask
        // jumped dramatically above baseline (e.g. 1 seller at 9999p, or off-peak
        // [29, 30] when normal 4p sellers are offline). Retain a recent healthy quote
        // until the shift is sustained or normal liquidity returns.
        if sample_count <= 2 {
            let existing: Option<(Option<i64>, Option<String>)> = db
                .query_row(
                    "SELECT fetched,quote FROM price_quotes WHERE slug=?1 AND platform=?2",
                    params![slug, platform],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .map_err(task_err)?;
            if let Some((Some(prev_fetched), Some(prev_quote))) = existing {
                let prev_age = at - prev_fetched;
                let prev_valid = (0..=12 * 3600).contains(&prev_age)
                    && serde_json::from_str::<Value>(&prev_quote)
                        .ok()
                        .and_then(|v| v["price"].as_f64())
                        .is_some_and(|p| p.is_finite() && p > 0.);
                if prev_valid {
                    return Ok(None);
                }
            }
        }
        Ok(Some(q))
    }
    pub fn record(
        &self,
        slug: &str,
        platform: &str,
        result: Result<Value, String>,
        at: i64,
    ) -> Result<(), String> {
        let mut connection = self.db.lock().map_err(db_lock_err)?;
        let db = connection.transaction().map_err(task_err)?;
        let history: Vec<f64> = if result.is_ok() {
            let mut stmt = db
                .prepare("SELECT price FROM price_observations WHERE slug=?1 AND platform=?2 AND price IS NOT NULL AND price>0 AND attempted>=?3 AND attempted<=?4 ORDER BY attempted DESC LIMIT 12")
                .map_err(task_err)?;
            let rows = stmt
                .query_map(params![slug, platform, at - 72 * 3600, at], |r| r.get::<_, f64>(0))
                .map_err(task_err)?;
            let mut out = vec![];
            for r in rows {
                let p = r.map_err(task_err)?;
                if p.is_finite() && p > 0. {
                    out.push(p);
                }
            }
            out
        } else {
            vec![]
        };
        match result {
            Ok(q) => {
                let raw_price = q["price"].as_f64();
                let raw_count = q["sampleCount"].as_i64();
                if let Some(stabilized) =
                    Self::stabilize_quote_with_history(&db, slug, platform, q, at, &history)?
                {
                    let stabilized =
                        apply_set_parts_no_arbitrage_cap(&db, slug, platform, stabilized, at);
                    db.execute(
                        "INSERT INTO price_observations VALUES(?1,?2,?3,?4,?5,?6,?7)",
                        params![
                            slug,
                            platform,
                            at,
                            stabilized["price"].as_f64(),
                            stabilized["sampleCount"].as_i64(),
                            Option::<&str>::None,
                            ALGORITHM
                        ],
                    )
                    .map_err(task_err)?;
                    db.execute("UPDATE price_quotes SET fetched=?3,attempted=?3,next_due=?4,quote=?5,error=NULL,failures=0,priority=0 WHERE slug=?1 AND platform=?2",params![slug,platform,at,at+600,stabilized.to_string()]).map_err(task_err)?;
                } else {
                    db.execute(
                        "INSERT INTO price_observations VALUES(?1,?2,?3,?4,?5,?6,?7)",
                        params![
                            slug,
                            platform,
                            at,
                            raw_price,
                            raw_count,
                            Option::<&str>::None,
                            ALGORITHM
                        ],
                    )
                    .map_err(task_err)?;
                    db.execute("UPDATE price_quotes SET attempted=?3,next_due=?4,error=NULL,failures=0,priority=0 WHERE slug=?1 AND platform=?2",params![slug,platform,at,at+600]).map_err(task_err)?;
                }
            }
            Err(error) => {
                db.execute(
                    "INSERT INTO price_observations VALUES(?1,?2,?3,?4,?5,?6,?7)",
                    params![
                        slug,
                        platform,
                        at,
                        Option::<f64>::None,
                        Option::<i64>::None,
                        Some(error.as_str()),
                        ALGORITHM
                    ],
                )
                .map_err(task_err)?;
                let failures: i64 = db
                    .query_row(
                        "SELECT failures FROM price_quotes WHERE slug=?1 AND platform=?2",
                        params![slug, platform],
                        |r| r.get(0),
                    )
                    .map_err(task_err)?;
                let delay = (30_i64 * 2_i64.pow((failures as u32).min(5))).min(900);
                db.execute("UPDATE price_quotes SET attempted=?3,next_due=?4,failures=failures+1,error=?5,priority=0 WHERE slug=?1 AND platform=?2",params![slug,platform,at,at+delay,error]).map_err(task_err)?;
            }
        }
        db.commit().map_err(task_err)?;
        drop(connection);
        self.bump_revision();
        Ok(())
    }
    fn http_client(&self) -> reqwest::blocking::Client {
        static PRICE_CLIENT_CACHE: std::sync::OnceLock<
            Mutex<Option<(String, reqwest::blocking::Client)>>,
        > = std::sync::OnceLock::new();
        let cache = PRICE_CLIENT_CACHE.get_or_init(|| Mutex::new(None));
        crate::assistant_proxy::cached_system_blocking_client(cache, |builder| {
            builder
                .https_only(true)
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(18))
                .connect_timeout(Duration::from_secs(5))
                .user_agent("TennoLedger/0.1.8 (Warframe companion; public reference prices)")
        })
        .unwrap_or_else(|_| self.client.clone())
    }
    fn fetch_wfm_json(&self, url: String, platform: &str) -> Result<Value, String> {
        if !crate::wm_rate::wait_background_cancellable(&self.stop) {
            return Err(crate::i18n_error::code("PRICE_ENGINE_STOPPED"));
        }
        let response = self
            .http_client()
            .get(url)
            .header("Platform", platform)
            .header("Crossplay", "true")
            .header("Language", "en")
            .send()
            .map_err(http_err)?;
        if response.status().as_u16() == 429 {
            let retry = response
                .headers()
                .get("Retry-After")
                .and_then(|h| h.to_str().ok())
                .and_then(|s| s.trim().parse().ok())
                .unwrap_or(60);
            crate::wm_rate::backoff(retry);
            return Err(crate::i18n_error::with_params(
                "MARKET_HTTP_RATE_LIMITED",
                json!({ "status": 429, "detail": format!(" (retry after {retry}s)") }),
            ));
        }
        let response = response.error_for_status().map_err(http_err)?;
        let body: Value = read_bounded_json(response)?;
        if body.get("error").is_some_and(|v| !v.is_null()) {
            return Err(crate::i18n_error::code("MARKET_SCHEMA_CHANGED"));
        }
        Ok(body)
    }
    fn fetch(&self, slug: &str, platform: &str) -> Result<Value, String> {
        if !valid_catalog_slug(slug) {
            return Err(crate::i18n_error::code("MARKET_SLUG_INVALID"));
        }
        let top_url = format!("https://api.warframe.market/v2/orders/item/{slug}/top");
        let fallback_quote = match self.fetch_wfm_json(top_url, platform) {
            Ok(top_body) => match calculate_top_orders(&top_body["data"]) {
                Ok(top_quote) if top_quote["sampleCount"].as_u64().unwrap_or(0) >= 3 => {
                    crate::price_feed::enqueue_public_refresh_hint(slug, platform);
                    return Ok(top_quote);
                }
                Ok(top_quote) if top_quote["price"].is_number() => Some(top_quote),
                _ => None,
            },
            Err(err) => {
                // Only fall back to the much larger full-orders endpoint when /top is missing or schema-incompatible;
                // timeouts/rate-limits/cancellation on /top will only worsen on the full endpoint.
                if !err.contains("404") && !err.contains("MARKET_SCHEMA_CHANGED") {
                    return Err(err);
                }
                None
            }
        };
        let full_url = format!("https://api.warframe.market/v2/orders/item/{slug}");
        match self.fetch_wfm_json(full_url, platform) {
            Ok(body) => {
                let computed = calculate(&body["data"])?;
                crate::price_feed::enqueue_public_refresh_hint(slug, platform);
                Ok(computed)
            }
            Err(err) => {
                if let Some(top_quote) = fallback_quote {
                    crate::price_feed::enqueue_public_refresh_hint(slug, platform);
                    Ok(top_quote)
                } else {
                    Err(err)
                }
            }
        }
    }
    pub fn clear_feed_key(
        &self,
        dir: &Path,
        base_url: Option<&str>,
    ) -> Result<crate::price_feed::PriceFeedStatus, String> {
        let status = {
            let db = self
                .db
                .lock()
                .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?;
            crate::price_feed::clear_saved_auth_key_files(dir, base_url)?;
            crate::price_feed::clear_custom_sync_meta(&db)?;
            crate::price_feed::read_status(&db, Some(dir))
        };
        self.wake_feed_sync();
        Ok(status)
    }
    pub fn app_dir(&self) -> Option<&Path> {
        self.app_dir.as_deref()
    }
    pub fn feed_status(&self) -> Result<crate::price_feed::PriceFeedStatus, String> {
        let db = self
            .db
            .lock()
            .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?;
        Ok(crate::price_feed::read_status(&db, self.app_dir()))
    }
    pub fn wake_feed_sync(&self) {
        let (lock, cvar) = &*self.feed_wake;
        if let Ok(mut seq) = lock.lock() {
            *seq = seq.wrapping_add(1);
            cvar.notify_all();
        }
    }
    pub fn configure_feed(
        &self,
        config: crate::price_feed::PriceFeedConfig,
    ) -> Result<crate::price_feed::PriceFeedStatus, String> {
        let status = {
            let mut db = self
                .db
                .lock()
                .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?;
            crate::price_feed::write_config_with_dir(&mut db, &config, self.app_dir())?;
            crate::price_feed::read_status(&db, self.app_dir())
        };
        self.wake_feed_sync();
        Ok(status)
    }
    pub fn apply_feed_pairing(
        &self,
        pairing_code: &str,
        contribute_enabled: bool,
        fallback_dir: &Path,
    ) -> Result<crate::price_feed::PriceFeedStatus, String> {
        let dir = self.app_dir().unwrap_or(fallback_dir);
        let status = {
            let mut db = self
                .db
                .lock()
                .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?;
            crate::price_feed::apply_pairing_code(&mut db, dir, pairing_code, contribute_enabled)?
        };
        self.wake_feed_sync();
        Ok(status)
    }
    fn verify_and_recompute_remote_quote(entry: &Value) -> Option<Value> {
        let q_obj = entry.get("quote").filter(|v| v.is_object())?;
        let raw_samples = q_obj.get("samples").and_then(Value::as_array)?;
        if raw_samples.is_empty() || raw_samples.len() > 5 {
            return None;
        }
        let mut seen_sellers = HashSet::new();
        let mut sanitized_samples: Vec<(f64, u64, Value)> = Vec::with_capacity(raw_samples.len());
        for s in raw_samples {
            let seller_id = s
                .get("sellerId")
                .and_then(Value::as_str)
                .filter(|id| !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_graphic()))?;
            if !seen_sellers.insert(seller_id.to_string()) {
                return None;
            }
            let status = s.get("status").and_then(Value::as_str)?;
            if !matches!(status, "ingame" | "online") {
                return None;
            }
            let plat = s
                .get("platinum")
                .and_then(Value::as_f64)
                .filter(|p| p.is_finite() && *p > 0. && *p <= 900_000.)?;
            let per_trade = s
                .get("perTrade")
                .and_then(Value::as_u64)
                .filter(|n| (1..=6).contains(n))?;
            let qty = s
                .get("quantity")
                .and_then(Value::as_u64)
                .filter(|q| *q >= per_trade && *q <= 99_999)?;
            let unit_price = s
                .get("unitPrice")
                .and_then(Value::as_f64)
                .filter(|u| u.is_finite() && *u > 0. && *u <= 900_000.)?;
            if (unit_price - (plat / per_trade as f64)).abs() > 1e-4 {
                return None;
            }
            let trades = (qty / per_trade).max(1);
            sanitized_samples.push((
                unit_price,
                trades,
                json!({
                    "sellerId": seller_id,
                    "unitPrice": unit_price,
                    "platinum": plat,
                    "perTrade": per_trade,
                    "quantity": qty,
                    "trades": trades,
                    "status": status,
                }),
            ));
        }
        sanitized_samples.sort_by(|a, b| a.0.total_cmp(&b.0).then_with(|| b.1.cmp(&a.1)));
        let pairs: Vec<(f64, u64)> = sanitized_samples.iter().map(|s| (s.0, s.1)).collect();
        let computed_price = clearing_price_pairs(&pairs).map(round_price)?;
        // Reject tampered feeds where reported price contradicts the attached orderbook samples.
        if let Some(claimed_price) = q_obj.get("price").and_then(Value::as_f64) {
            if !claimed_price.is_finite() || (claimed_price - computed_price).abs() > 0.02 {
                return None;
            }
        }
        let effective_prices: Vec<f64> = if pairs.len() >= 3 && is_isolated_lowball_bait(&pairs) {
            pairs[1..].iter().map(|p| p.0).collect()
        } else {
            pairs.iter().map(|p| p.0).collect()
        };
        let fair_price = median_f64(&effective_prices)
            .map(round_price)
            .unwrap_or(computed_price);
        let min_sell = sanitized_samples.first().map(|s| round_price(s.0));
        let max_buy = q_obj
            .get("maximumBuy")
            .and_then(Value::as_f64)
            .filter(|b| b.is_finite() && *b > 0. && *b <= computed_price * 1.25 + 5.0)
            .map(round_price);
        let top_bid = q_obj
            .get("credibleTopBid")
            .and_then(Value::as_f64)
            .filter(|b| b.is_finite() && *b > 0. && *b <= computed_price * 1.15 + 3.0)
            .map(round_price)
            .or(max_buy);
        let count = sanitized_samples.len();
        let supply_depth: u64 = if let Some(anchor) = effective_prices.first().copied() {
            let cap = anchor * 1.15 + 3.0;
            sanitized_samples
                .iter()
                .filter(|s| s.0 >= anchor - 1e-9 && s.0 <= cap)
                .map(|s| s.1)
                .fold(0u64, u64::saturating_add)
        } else {
            0
        };
        let confidence = if count >= 4
            && effective_prices
                .last()
                .zip(effective_prices.first())
                .is_some_and(|(hi, lo)| *lo > 0. && (*hi - *lo) / *lo <= 0.45)
        {
            "high"
        } else if count >= 2 {
            "medium"
        } else {
            "low"
        };
        Some(json!({
            "price": computed_price,
            "fairPrice": fair_price,
            "minimumSell": min_sell,
            "maximumBuy": max_buy,
            "credibleTopBid": top_bid,
            "sampleCount": count,
            "supplyDepth": supply_depth,
            "confidence": confidence,
            "samples": sanitized_samples.into_iter().map(|s| s.2).collect::<Vec<_>>(),
            "algorithm": ALGORITHM,
            "source": SOURCE,
        }))
    }
    pub fn ingest_feed_payload(
        &self,
        body: &Value,
        platform: &str,
        source_label: &str,
        etag_pair: Option<(&str, &str)>,
        custom_rev_pair: Option<(&str, u64)>,
        warning: Option<&str>,
        at: i64,
    ) -> Result<u64, String> {
        let items_obj = body
            .get("items")
            .and_then(Value::as_object)
            .ok_or_else(|| {
                crate::i18n_error::with_detail("PRICE_FEED_RESPONSE_INVALID", "missing items")
            })?;
        let revision = body.get("revision").and_then(Value::as_u64);
        let mut prepared_rows: Vec<(String, i64, Value)> = Vec::with_capacity(items_obj.len());
        for (slug, entry) in items_obj {
            if !valid_catalog_slug(slug) {
                continue;
            }
            let item_ts = entry
                .get("updatedAt")
                .and_then(Value::as_str)
                .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
                .map(|dt| dt.timestamp().clamp(at - 86400, at))
                .unwrap_or(at);
            let Some(quote) = Self::verify_and_recompute_remote_quote(entry) else {
                continue;
            };
            prepared_rows.push((slug.clone(), item_ts, quote));
        }

        let mut conn = self
            .db
            .lock()
            .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?;
        let tx = conn
            .transaction()
            .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?;
        let mut applied: u64 = 0;
        let mut thin_parts: Vec<(String, i64, Value)> = Vec::new();
        {
            let mut check_cat = tx
                .prepare_cached("SELECT EXISTS(SELECT 1 FROM price_catalog WHERE slug=?1)")
                .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?;
            let mut upsert_quote = tx
                .prepare_cached(
                    "INSERT INTO price_quotes(slug,platform,fetched,attempted,next_due,quote,error,failures) \
                     VALUES(?1,?2,?3,?3,?4,?5,NULL,0) \
                     ON CONFLICT(slug,platform) DO UPDATE SET \
                       fetched=excluded.fetched, \
                       attempted=excluded.attempted, \
                       next_due=MAX(price_quotes.next_due, excluded.next_due), \
                       quote=excluded.quote, \
                       error=NULL, \
                       failures=0 \
                     WHERE price_quotes.fetched IS NULL OR price_quotes.fetched <= excluded.fetched",
                )
                .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?;
            let mut insert_obs = tx
                .prepare_cached("INSERT INTO price_observations VALUES(?1,?2,?3,?4,?5,NULL,?6)")
                .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?;

            for (slug, item_ts, quote) in prepared_rows {
                let in_cat: bool = check_cat
                    .query_row([slug.as_str()], |r| r.get(0))
                    .unwrap_or(false);
                if !in_cat {
                    continue;
                }
                let changed = upsert_quote
                    .execute(params![
                        slug.as_str(),
                        platform,
                        item_ts,
                        item_ts + 3600,
                        quote.to_string()
                    ])
                    .unwrap_or(0);
                if changed > 0 {
                    applied += 1;
                    let _ = insert_obs.execute(params![
                        slug.as_str(),
                        platform,
                        item_ts,
                        quote["price"].as_f64(),
                        quote["sampleCount"].as_i64(),
                        ALGORITHM
                    ]);
                    if quote["sampleCount"].as_u64().unwrap_or(0) <= 2
                        && part_to_parent_sets().contains_key(&slug)
                    {
                        thin_parts.push((slug, item_ts, quote));
                    }
                }
            }
        }
        for (slug, item_ts, quote) in thin_parts {
            let capped = apply_set_parts_no_arbitrage_cap(&tx, &slug, platform, quote, item_ts);
            if capped.get("noArbitrageCapped").and_then(Value::as_bool) == Some(true) {
                let _ = tx.execute(
                    "UPDATE price_quotes SET quote=?3 WHERE slug=?1 AND platform=?2 AND fetched=?4",
                    params![slug.as_str(), platform, capped.to_string(), item_ts],
                );
            }
        }
        let total_priced: u64 = tx
            .query_row(
                "SELECT COUNT(*) FROM price_quotes WHERE platform=?1 AND quote IS NOT NULL",
                [platform],
                |r| r.get::<_, i64>(0),
            )
            .map(|n| n.max(0) as u64)
            .unwrap_or(applied);
        crate::price_feed::record_sync_meta(
            &tx,
            source_label,
            revision,
            Some(total_priced),
            etag_pair,
            custom_rev_pair,
            warning,
            at,
        )?;
        if source_label.starts_with("custom-") {
            if let Some(inst) = body
                .get("instanceId")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                let _ = tx.execute(
                    "INSERT OR REPLACE INTO price_meta VALUES('feed_custom_instance',?1)",
                    [inst],
                );
            }
        }
        tx.commit()
            .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?;
        drop(conn);
        if applied > 0 {
            self.bump_revision();
        }
        Ok(applied)
    }
    fn promote_stale_required_relics(db: &Connection, platform: &str, at: i64) -> Result<usize, String> {
        // The official rolling static feed is partial (~700 items/day); queue uncovered relic items
        // older than 12h at background priority=1 so fissure rewards are cached before missions end.
        db.execute(
            "UPDATE price_quotes \
             SET priority=1, next_due=MIN(next_due, ?2) \
             WHERE platform=?1 AND required=1 AND priority=0 \
               AND (fetched IS NULL OR fetched <= ?2 - 43200) \
               AND (attempted IS NULL OR attempted <= ?2 - 1800)",
            params![platform, at],
        )
        .map_err(task_err)
    }
    pub fn sync_feed_once(&self, platform: &str) -> Result<crate::price_feed::PriceFeedStatus, String> {
        if !["pc", "ps4", "xbox", "switch", "mobile"].contains(&platform) {
            return Err(crate::i18n_error::code("MARKET_PLATFORM_UNSUPPORTED"));
        }
        self.track_platform(platform);
        let (cfg, custom_since_rev, etags) = {
            let db = self
                .db
                .lock()
                .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?;
            let cfg = crate::price_feed::read_config(&db);
            let rev_key = format!("feed_custom_rev:{platform}");
            let custom_since_rev = db
                .query_row("SELECT value FROM price_meta WHERE key=?1", [&rev_key], |r| {
                    r.get::<_, String>(0)
                })
                .optional()
                .ok()
                .flatten()
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(0);
            let mut etags = BTreeMap::new();
            if let Ok(mut stmt) = db.prepare(
                "SELECT key,value FROM price_meta WHERE key LIKE 'feed_etag:%' OR key = 'feed_custom_instance'",
            ) {
                if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))) {
                    for pair in rows.flatten() {
                        etags.insert(pair.0, pair.1);
                    }
                }
            }
            (cfg, custom_since_rev, etags)
        };

        let at = now();
        match crate::price_feed::fetch_best_available_feed(
            &cfg,
            platform,
            custom_since_rev,
            &etags,
            self.app_dir(),
        ) {
            Ok((crate::price_feed::FetchedFeedPayload::NotModified { source_label }, warning)) => {
                let db = self
                    .db
                    .lock()
                    .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?;
                crate::price_feed::record_sync_meta(
                    &db,
                    &source_label,
                    None,
                    None,
                    None,
                    None,
                    warning.as_deref(),
                    at,
                )?;
                if cfg.mode != "custom" && platform == "pc" {
                    let _ = Self::promote_stale_required_relics(&db, platform, at);
                }
                Ok(crate::price_feed::read_status(&db, self.app_dir()))
            }
            Ok((
                crate::price_feed::FetchedFeedPayload::Payload {
                    source_label,
                    etag,
                    etag_meta_key,
                    custom_rev_key,
                    body,
                },
                warning,
            )) => {
                let rev = body.get("revision").and_then(Value::as_u64).unwrap_or(0);
                let etag_pair = match (etag_meta_key.as_deref(), etag.as_deref()) {
                    (Some(k), Some(v)) => Some((k, v)),
                    _ => None,
                };
                let rev_pair = custom_rev_key.as_deref().map(|k| (k, rev));
                self.ingest_feed_payload(
                    &body,
                    platform,
                    &source_label,
                    etag_pair,
                    rev_pair,
                    warning.as_deref(),
                    at,
                )?;
                if cfg.mode != "custom" && platform == "pc" {
                    if let Ok(db) = self.db.lock() {
                        let _ = Self::promote_stale_required_relics(&db, platform, at);
                    }
                }
                self.feed_status()
            }
            Err(error) => {
                if let Ok(db) = self.db.lock() {
                    let _ = db.execute(
                        "INSERT OR REPLACE INTO price_meta VALUES('feed_last_error',?1)",
                        [&error],
                    );
                }
                Err(error)
            }
        }
    }
    fn run_job(&self, slug: &str, platform: &str) {
        let result = self.fetch(slug, platform);
        if !self.stop.load(Ordering::Relaxed) {
            if let Err(e) = self.record(slug, platform, result, now()) {
                eprintln!("Price persistence failed: {e}");
            }
        }
        if let Ok(mut active) = self.active.lock() {
            active.remove(&(slug.to_string(), platform.to_string()));
        }
    }
    pub fn start(self: &Arc<Self>) {
        for _ in 0..2 {
            let service = Arc::clone(self);
            std::thread::spawn(move || {
                while !service.stop.load(Ordering::Relaxed) {
                    match service.job() {
                        Ok(Some((slug, platform))) => {
                            service.run_job(&slug, &platform);
                        }
                        _ => {
                            service.flush_pending_notify();
                            std::thread::sleep(Duration::from_millis(200));
                        }
                    }
                }
            });
        }
        let service = Arc::clone(self);
        std::thread::spawn(move || {
            for _ in 0..5 {
                if service.stop.load(Ordering::Acquire) {
                    return;
                }
                std::thread::sleep(Duration::from_secs(1));
            }
            if service.stop.load(Ordering::Acquire) {
                return;
            }
            if let Ok(db) = service.db.lock() {
                let _ = db.execute(
                    "DELETE FROM price_observations WHERE attempted<?1",
                    [now() - 7 * 86400],
                );
            }
            while !service.stop.load(Ordering::Relaxed) {
                let due = {
                    let db = service.db.lock().unwrap_or_else(|e| e.into_inner());
                    db.query_row(
                        "SELECT value FROM price_meta WHERE key='catalog_updated'",
                        [],
                        |r| r.get::<_, String>(0),
                    )
                    .optional()
                    .ok()
                    .flatten()
                    .and_then(|v| v.parse::<i64>().ok())
                    .is_none_or(|t| now() - t >= 86400)
                };
                if due {
                    let _ = service.refresh_catalog();
                }
                for _ in 0..300 {
                    if service.stop.load(Ordering::Relaxed) {
                        return;
                    }
                    std::thread::sleep(Duration::from_secs(1));
                }
            }
        });
        let service = Arc::clone(self);
        std::thread::Builder::new()
            .name("price-feed-sync".into())
            .spawn(move || {
                std::thread::sleep(Duration::from_millis(500));
                let mut last_sync = Instant::now() - Duration::from_secs(3600);
                let mut last_hint_flush = Instant::now();
                let mut seen_seq = 0u64;
                while !service.stop.load(Ordering::Relaxed) {
                    let cfg = service
                        .db
                        .lock()
                        .map(|db| crate::price_feed::read_config(&db))
                        .unwrap_or_default();
                    if last_hint_flush.elapsed() >= Duration::from_secs(45) {
                        crate::price_feed::flush_public_refresh_hints(&cfg, service.app_dir());
                        last_hint_flush = Instant::now();
                    }
                    let interval = if cfg.mode == "custom" {
                        Duration::from_secs(180)
                    } else {
                        Duration::from_secs(1800)
                    };
                    let woke = {
                        let (lock, _) = &*service.feed_wake;
                        lock.lock().map(|s| *s != seen_seq).unwrap_or(false)
                    };
                    if woke || last_sync.elapsed() >= interval {
                        if let Ok(s) = service.feed_wake.0.lock() {
                            seen_seq = *s;
                        }
                        let platforms = if cfg.mode == "custom" {
                            service.tracked_platforms()
                        } else {
                            vec!["pc".to_string()]
                        };
                        for plat in platforms {
                            if service.stop.load(Ordering::Relaxed) {
                                break;
                            }
                            let _ = service.sync_feed_once(&plat);
                        }
                        last_sync = Instant::now();
                    }
                    let (lock, cvar) = &*service.feed_wake;
                    if let Ok(guard) = lock.lock() {
                        if *guard == seen_seq && !service.stop.load(Ordering::Relaxed) {
                            let _ = cvar.wait_timeout(guard, Duration::from_secs(5));
                        }
                    } else {
                        std::thread::sleep(Duration::from_secs(5));
                    }
                }
            })
            .ok();
    }
    fn refresh_catalog(&self) -> Result<(), String> {
        if !crate::wm_rate::wait_background_cancellable(&self.stop) {
            return Err(crate::i18n_error::code("PRICE_ENGINE_STOPPED"));
        }
        let response = self
            .http_client()
            .get("https://api.warframe.market/v2/items")
            .header("Language", "zh-hans")
            .send()
            .map_err(http_err)?;
        if response.status().as_u16() == 429 {
            let retry = response
                .headers()
                .get("Retry-After")
                .and_then(|h| h.to_str().ok())
                .and_then(|s| s.trim().parse().ok())
                .unwrap_or(60);
            crate::wm_rate::backoff(retry);
            return Err(crate::i18n_error::with_params(
                "MARKET_HTTP_RATE_LIMITED",
                json!({ "status": 429, "detail": format!(" (retry after {retry}s)") }),
            ));
        }
        let response = response.error_for_status().map_err(http_err)?;
        let body: Value = read_bounded_json(response)?;
        if body.get("error").is_some_and(|v| !v.is_null()) {
            return Err(crate::i18n_error::code("MARKET_SCHEMA_CHANGED"));
        }
        let rows = body["data"]
            .as_array()
            .filter(|r| r.len() > 100)
            .ok_or_else(|| crate::i18n_error::code("MARKET_SCHEMA_CHANGED"))?;
        let mut validated = Vec::with_capacity(rows.len());
        for row in rows {
            if let Some(slug) = valid_catalog_row(row) {
                validated.push((slug, row.to_string()));
            }
        }
        if validated.len() <= 100 {
            return Err(crate::i18n_error::code("MARKET_SCHEMA_CHANGED"));
        }
        let mut db = self.db.lock().map_err(db_lock_err)?;
        let tx = db.transaction().map_err(task_err)?;
        for (slug, payload) in validated {
            tx.execute(
                "INSERT OR REPLACE INTO price_catalog VALUES(?1,?2)",
                params![slug, payload],
            )
            .map_err(task_err)?;
        }
        tx.execute(
            "DELETE FROM price_observations WHERE attempted<?1",
            [now() - 7 * 86400],
        )
        .map_err(task_err)?;
        tx.execute(
            "INSERT OR REPLACE INTO price_meta VALUES('catalog_updated',?1)",
            [now().to_string()],
        )
        .map_err(task_err)?;
        tx.commit().map_err(task_err)?;
        drop(db);
        self.bump_revision();
        Ok(())
    }
    pub fn stop(&self) {
        self.stop.store(true, Ordering::SeqCst);
    }
    pub fn snapshot(&self) -> Result<Value, String> {
        self.snapshot_for_platform("pc")
    }
    pub fn snapshot_for_platform(&self, platform: &str) -> Result<Value, String> {
        let platform = if platform.trim().is_empty() {
            "pc"
        } else {
            platform
        };
        if !["pc", "ps4", "xbox", "switch", "mobile"].contains(&platform) {
            return Err(crate::i18n_error::code("MARKET_PLATFORM_UNSUPPORTED"));
        }
        self.track_platform(platform);
        let rev = self.revision.load(Ordering::Acquire);
        let at = now();
        if let Ok(cache) = self.snapshot_cache.lock() {
            if let Some((cached_rev, built_at, value)) = cache.get(platform) {
                if *cached_rev == rev && at - *built_at < SNAPSHOT_CACHE_TTL_SECONDS {
                    return Ok(value.clone());
                }
            }
        }
        let db = self.db.lock().map_err(db_lock_err)?;
        let mut statement = db
            .prepare(
                "SELECT c.data,q.fetched,q.attempted,q.quote,q.error,q.required \
                 FROM price_catalog c \
                 LEFT JOIN price_quotes q ON c.slug=q.slug AND q.platform=?1 \
                 ORDER BY c.slug",
            )
            .map_err(task_err)?;
        let mut rows = vec![];
        let expected: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM price_quotes WHERE required=1 AND platform=?1",
                [platform],
                |r| r.get(0),
            )
            .map_err(task_err)?;
        let (mut found, mut fresh, mut priced, mut failed, mut empty) = (0, 0, 0, 0, 0);
        let records = statement
            .query_map([platform], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, Option<i64>>(1)?,
                    r.get::<_, Option<i64>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, Option<i64>>(5)?,
                ))
            })
            .map_err(task_err)?;
        for record in records {
            let (data, fetched, attempted, quote, error, required) = record.map_err(task_err)?;
            let mut row: Value = serde_json::from_str(&data).map_err(task_err)?;
            let q: Value = quote
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or(Value::Null);
            let age = fetched.map(|t| at - t);
            let valid = age.is_some_and(|a| (0..=86400).contains(&a));
            row["unitPrice"] = if valid {
                q["price"].clone()
            } else {
                Value::Null
            };
            row["volume"] = Value::Null;
            row["totalValue"] = Value::Null;
            row["priceFetchedAt"] = json!(fetched.map(stamp));
            row["attemptedAt"] = json!(attempted.map(stamp));
            row["lastError"] = json!(error);
            row["algorithm"] = json!(ALGORITHM);
            row["source"] = json!(SOURCE);
            for k in [
                "sampleCount",
                "minimumSell",
                "maximumBuy",
                "samples",
                "fairPrice",
                "credibleTopBid",
                "supplyDepth",
                "confidence",
                "noArbitrageCapped",
            ] {
                row[k] = if valid { q[k].clone() } else { Value::Null };
            }
            row["stale"] = json!(!age.is_some_and(|a| (0..=900).contains(&a)));
            if required == Some(1) {
                found += 1;
                if age.is_some_and(|a| (0..=900).contains(&a)) {
                    fresh += 1;
                }
                if row["unitPrice"].is_number() {
                    priced += 1;
                }
                if error.is_some() {
                    failed += 1;
                }
                if fetched.is_some() && q["price"].is_null() {
                    empty += 1;
                }
            }
            rows.push(row);
        }
        drop(statement);
        drop(db);
        let payload = json!({"rows":rows,"fetchedAt":stamp(at),"platform":platform,"source":SOURCE,"algorithm":ALGORITHM,"coverage":{"required":expected,"fresh":fresh,"priced":priced,"failed":failed,"noOrders":empty,"missingCatalog":expected-found,"complete":expected>0&&fresh==expected&&failed==0,"targetAgeSeconds":900}});
        if self.revision.load(Ordering::Acquire) == rev {
            if let Ok(mut cache) = self.snapshot_cache.lock() {
                cache.insert(platform.to_string(), (rev, at, payload.clone()));
            }
        }
        Ok(payload)
    }
    pub fn quote(&self, slug: &str, platform: &str) -> Result<Value, String> {
        self.request(slug, platform)?;
        let db = self.db.lock().map_err(db_lock_err)?;
        let (q, t, error): (Option<String>, Option<i64>, Option<String>) = db
            .query_row(
                "SELECT quote,fetched,error FROM price_quotes WHERE slug=?1 AND platform=?2",
                params![slug, platform],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .map_err(task_err)?;
        let mut q = q
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .unwrap_or(json!({"price":null,"algorithm":ALGORITHM,"source":SOURCE}));
        let age = t.map(|t| now() - t);
        let valid = age.is_some_and(|a| (0..=86400).contains(&a));
        if !valid {
            q["price"] = Value::Null;
            for k in [
                "sampleCount",
                "minimumSell",
                "maximumBuy",
                "samples",
                "fairPrice",
                "credibleTopBid",
                "supplyDepth",
                "confidence",
                "noArbitrageCapped",
            ] {
                q[k] = Value::Null;
            }
        }
        q["fetchedAt"] = json!(t.map(stamp).unwrap_or_default());
        q["stale"] = json!(!age.is_some_and(|a| (0..=900).contains(&a)));
        q["error"] = json!(error);
        Ok(q)
    }
}

fn valid_catalog_slug(slug: &str) -> bool {
    !slug.is_empty()
        && slug.len() <= 100
        && slug
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

fn valid_catalog_row(row: &Value) -> Option<&str> {
    let slug = row.get("slug").and_then(Value::as_str)?;
    if !valid_catalog_slug(slug) {
        return None;
    }
    if !row.get("i18n").is_some_and(Value::is_object) {
        return None;
    }
    Some(slug)
}

#[cfg(test)]
mod catalog_validation_tests {
    use super::*;

    #[test]
    fn request_rejects_path_traversal_slugs_even_if_present_in_catalog() {
        let dir = std::env::temp_dir().join(format!(
            "tennoledger-price-slug-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("prices.sqlite3");
        let service = PriceEngine::open(&db_path).unwrap();
        service
            .db
            .lock()
            .unwrap()
            .execute(
                "INSERT OR REPLACE INTO price_catalog VALUES('../evil','{\"slug\":\"../evil\",\"i18n\":{}}')",
                [],
            )
            .unwrap();
        assert!(service.request("../evil", "pc").is_err());
        assert!(service.request("bad?query=1", "pc").is_err());
        assert!(valid_catalog_row(&json!({"slug": "serration", "i18n": {"en": {}}})).is_some());
        assert!(valid_catalog_row(&json!({"slug": "serration"})).is_none());
        assert!(valid_catalog_row(&json!({"slug": "../evil", "i18n": {}})).is_none());
        drop(service);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn high_value_tight_cluster_bait_and_top_orders_payload_normalize_cleanly() {
        let top = json!({
            "sell": [
                {"id": "b0", "platinum": 170.0, "quantity": 1, "perTrade": 1, "user": {"id": "bait", "status": "ingame"}},
                {"id": "s1", "platinum": 215.0, "quantity": 1, "perTrade": 1, "user": {"id": "u1", "status": "ingame"}},
                {"id": "s2", "platinum": 220.0, "quantity": 2, "perTrade": 1, "user": {"id": "u2", "status": "ingame"}},
                {"id": "s3", "platinum": 225.0, "quantity": 1, "perTrade": 1, "user": {"id": "u3", "status": "ingame"}},
            ],
            "buy": [
                {"id": "buy1", "platinum": 200.0, "quantity": 1, "perTrade": 1, "user": {"id": "bu1", "status": "ingame"}}
            ]
        });
        let q = calculate_top_orders(&top).unwrap();
        assert_eq!(q["price"], 220.0);
        assert_eq!(q["credibleTopBid"], 200.0);
        assert_eq!(q["confidence"], "high");
    }

    #[test]
    fn snapshot_feed_ingest_applies_set_no_arbitrage_cap_and_pauses_background_relic_crawl() {
        let dir = std::env::temp_dir().join(format!(
            "tennoledger-feed-ingest-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("prices.sqlite3");
        let service = PriceEngine::open(&db_path).unwrap();
        let at = now();
        let iso = stamp(at);

        let feed = json!({
            "schemaVersion": 2,
            "revision": 42,
            "items": {
                "frost_prime_set": {
                    "updatedAt": iso,
                    "quote": {
                        "price": 30.0,
                        "fairPrice": 30.0,
                        "minimumSell": 30.0,
                        "maximumBuy": 25.0,
                        "sampleCount": 3,
                        "samples": [
                            {"sellerId": "s_1", "unitPrice": 30.0, "platinum": 30.0, "perTrade": 1, "quantity": 3, "trades": 3, "status": "ingame"},
                            {"sellerId": "s_2", "unitPrice": 30.0, "platinum": 30.0, "perTrade": 1, "quantity": 2, "trades": 2, "status": "ingame"},
                            {"sellerId": "s_3", "unitPrice": 31.0, "platinum": 31.0, "perTrade": 1, "quantity": 1, "trades": 1, "status": "ingame"}
                        ]
                    }
                },
                "frost_prime_blueprint": {
                    "updatedAt": iso,
                    "quote": {
                        "price": 95.0,
                        "fairPrice": 95.0,
                        "minimumSell": 95.0,
                        "maximumBuy": 10.0,
                        "sampleCount": 1,
                        "samples": [
                            {"sellerId": "s_bot", "unitPrice": 95.0, "platinum": 95.0, "perTrade": 1, "quantity": 1, "trades": 1, "status": "ingame"}
                        ]
                    }
                },
                "arcane_energize": {
                    "updatedAt": iso,
                    "quote": {
                        "price": 1.0,
                        "sampleCount": 3,
                        "samples": [
                            {"sellerId": "s_a", "unitPrice": 215.0, "platinum": 215.0, "perTrade": 1, "quantity": 1, "trades": 1, "status": "ingame"},
                            {"sellerId": "s_b", "unitPrice": 220.0, "platinum": 220.0, "perTrade": 1, "quantity": 2, "trades": 2, "status": "ingame"},
                            {"sellerId": "s_c", "unitPrice": 225.0, "platinum": 225.0, "perTrade": 1, "quantity": 1, "trades": 1, "status": "ingame"}
                        ]
                    }
                }
            }
        });

        let applied = service
            .ingest_feed_payload(&feed, "pc", "official-gitlab", None, None, None, at)
            .unwrap();
        // Tampered arcane_energize (claimed 1p vs 220p samples) must be rejected; only 2 valid rows ingested
        assert_eq!(applied, 2);

        // Inflated 95p single-bot part is capped by liquid 30p parent set (30 * 1.15 + 4 = 38.5)
        let bp_q = service.quote("frost_prime_blueprint", "pc").unwrap();
        assert_eq!(bp_q["price"], 38.5);
        assert_eq!(bp_q["noArbitrageCapped"], true);

        // Background required=1 crawl is paused while feed is fresh, except explicit priority=1 requests!
        {
            let db = service.db.lock().unwrap();
            db.execute("UPDATE price_quotes SET priority=0, next_due=0", [])
                .unwrap();
        }
        assert!(service.job().unwrap().is_none());

        service.request("frost_prime_set", "pc").unwrap();
        {
            let db = service.db.lock().unwrap();
            db.execute(
                "UPDATE price_quotes SET next_due=0 WHERE slug='frost_prime_set'",
                [],
            )
            .unwrap();
        }
        assert_eq!(
            service.job().unwrap(),
            Some(("frost_prime_set".to_string(), "pc".to_string()))
        );

        drop(service);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn void_relic_intact_subtype_is_accepted_while_radiant_excluded() {
        let orders = json!([
            {
                "visible": true,
                "type": "sell",
                "platinum": 8,
                "quantity": 2,
                "subtype": "intact",
                "user": {"id": "r1", "status": "ingame"}
            },
            {
                "visible": true,
                "type": "sell",
                "platinum": 9,
                "quantity": 1,
                "subtype": "Intact",
                "user": {"id": "r2", "status": "ingame"}
            },
            {
                "visible": true,
                "type": "sell",
                "platinum": 45,
                "quantity": 1,
                "subtype": "radiant",
                "user": {"id": "r3", "status": "ingame"}
            },
            {
                "visible": true,
                "type": "sell",
                "platinum": 35,
                "quantity": 1,
                "subtype": "flawless",
                "user": {"id": "r4", "status": "ingame"}
            }
        ]);
        let quote = calculate(&orders).unwrap();
        assert_eq!(quote["price"], 8.5);
        assert_eq!(quote["sampleCount"], 2);
    }

    #[test]
    fn tracks_active_console_and_mobile_platforms_and_clears_custom_sync_state() {
        let dir = std::env::temp_dir().join(format!(
            "tennoledger-plat-track-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("market-prices.sqlite3");
        {
            let service = PriceEngine::open(&db_path).unwrap();
            assert_eq!(service.tracked_platforms(), vec!["pc".to_string()]);
            let _ = service.snapshot_for_platform("ps4").unwrap();
            let _ = service.request_many(&["frost_prime_set".into()], "switch").unwrap();
            assert!(service.sync_feed_once("steam").unwrap_err().contains("MARKET_PLATFORM_UNSUPPORTED"));
            let tracked = service.tracked_platforms();
            assert!(tracked.contains(&"pc".to_string()));
            assert!(tracked.contains(&"ps4".to_string()));
            assert!(tracked.contains(&"switch".to_string()));

            {
                let db = service.db.lock().unwrap();
                db.execute("INSERT INTO price_meta VALUES('feed_custom_rev:ps4','7')", []).unwrap();
                db.execute("INSERT INTO price_meta VALUES('feed_etag:custom:ps4','\"r7\"')", []).unwrap();
                db.execute("INSERT INTO price_meta VALUES('feed_custom_instance','inst1')", []).unwrap();
            }
            service.clear_feed_key(&dir, None).unwrap();
            let db = service.db.lock().unwrap();
            let left: i64 = db
                .query_row(
                    "SELECT COUNT(*) FROM price_meta WHERE key LIKE 'feed_custom_rev:%' OR key LIKE 'feed_etag:custom:%' OR key = 'feed_custom_instance'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(left, 0);
        }
        {
            // Reopening engine reloads persisted distinct platforms from price_quotes
            let reopened = PriceEngine::open(&db_path).unwrap();
            assert!(reopened.tracked_platforms().contains(&"switch".to_string()));
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn prioritizes_required_reward_cards_and_promotes_uncovered_stale_relics() {
        let dir = std::env::temp_dir().join(format!(
            "tennoledger-relic-prio-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("market-prices.sqlite3");
        let service = PriceEngine::open(&db_path).unwrap();
        let at = now();

        {
            let db = service.db.lock().unwrap();
            db.execute("UPDATE price_quotes SET priority=0, next_due=?1", [at + 3600])
                .unwrap();
            // Even when set has an older fetched timestamp, required=1 card must run first.
            db.execute(
                "UPDATE price_quotes SET fetched=?1 WHERE slug='fang_prime_set'",
                [at - 200_000],
            )
            .unwrap();
            db.execute(
                "UPDATE price_quotes SET fetched=?1 WHERE slug='fang_prime_blueprint'",
                [at - 100_000],
            )
            .unwrap();
        }

        service.request("fang_prime_set", "pc").unwrap();
        service.request("fang_prime_blueprint", "pc").unwrap();
        assert_eq!(
            service.job().unwrap(),
            Some(("fang_prime_blueprint".to_string(), "pc".to_string()))
        );
        assert_eq!(
            service.job().unwrap(),
            Some(("fang_prime_set".to_string(), "pc".to_string()))
        );
        service.active.lock().unwrap().clear();

        // Recent failure cooldown (<15s) prevents poll-spam from resetting next_due immediately.
        service
            .record("fang_prime_set", "pc", Err("timeout".into()), at)
            .unwrap();
        service.request("fang_prime_set", "pc").unwrap();
        assert_ne!(
            service.job().unwrap(),
            Some(("fang_prime_set".to_string(), "pc".to_string()))
        );
        service.active.lock().unwrap().clear();

        // Uncovered stale required=1 relics (>12h old) are promoted to priority=1 after official feed sync,
        // while fresh required=1 items stay untouched.
        {
            let db = service.db.lock().unwrap();
            db.execute(
                "UPDATE price_quotes SET priority=0, required=1, fetched=?1, attempted=NULL, next_due=?2 WHERE slug='fang_prime_blueprint'",
                [at - 50_000, at + 600],
            )
            .unwrap();
            db.execute(
                "UPDATE price_quotes SET priority=0, required=1, fetched=?1, attempted=NULL, next_due=?2 WHERE slug='fang_prime_handle'",
                [at - 300, at + 600],
            )
            .unwrap();
            db.execute(
                "UPDATE price_quotes SET priority=0 WHERE slug='fang_prime_set'",
                [],
            )
            .unwrap();
            let promoted = PriceEngine::promote_stale_required_relics(&db, "pc", at).unwrap();
            assert!(promoted >= 1);
            let bp_prio: i64 = db
                .query_row(
                    "SELECT priority FROM price_quotes WHERE slug='fang_prime_blueprint' AND platform='pc'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            let handle_prio: i64 = db
                .query_row(
                    "SELECT priority FROM price_quotes WHERE slug='fang_prime_handle' AND platform='pc'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            let set_prio: i64 = db
                .query_row(
                    "SELECT priority FROM price_quotes WHERE slug='fang_prime_set' AND platform='pc'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(bp_prio, 1);
            assert_eq!(handle_prio, 0);
            assert_eq!(set_prio, 0);
        }

        drop(service);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
