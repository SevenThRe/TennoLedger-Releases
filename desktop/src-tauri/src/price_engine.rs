//! Public, account-independent price engine. No network operation holds the DB lock.
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    io::Read,
    path::Path,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex, Weak,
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
    chrono::DateTime::from_timestamp(t, 0).unwrap().to_rfc3339()
}
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn read_bounded_json_reader(reader: impl Read, content_length: Option<u64>) -> Result<Value, String> {
    if content_length.is_some_and(|n| n > MAX_RESPONSE_BYTES as u64) {
        return Err("WM response too large".into());
    }
    let mut bytes = Vec::new();
    reader
        .take((MAX_RESPONSE_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(err)?;
    if bytes.len() > MAX_RESPONSE_BYTES {
        return Err("WM response too large".into());
    }
    serde_json::from_slice(&bytes).map_err(err)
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

fn trim_upper_outliers(values: &mut Vec<(f64, Value)>) {
    let n = values.len();
    if n <= 1 {
        return;
    }
    // Truncate an overpriced upper tail (e.g. 24/7 anchor bots on thin-liquidity parts:
    // [4, 5, 29, 30] -> [4, 5]) once at least two distinct sellers form a lower cluster.
    // Starting at index 2 preserves resistance against a single lowball bait order
    // like [1, 10, 11, 12, 13].
    for i in 2..n {
        let prev = values[i - 1].0;
        let curr = values[i].0;
        if curr >= prev * 2.0 && curr - prev >= 8.0 {
            values.truncate(i);
            return;
        }
    }
    // With only two sellers separated by a wide cliff (e.g. [5, 29] or [8, 67]),
    // averaging produces a phantom midpoint nobody listed; keep the lower ask.
    if n == 2 && values[1].0 >= values[0].0 * 2.0 && values[1].0 - values[0].0 >= 8.0 {
        values.truncate(1);
    }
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

// Explicit base variant: unranked, intact requiem mods, empty stars, no subtype.
// Other variants stay in the existing interactive order composer, never pollute base valuations.
pub fn calculate(data: &Value) -> Result<Value, String> {
    let orders = data.as_array().ok_or("Invalid WM orders array")?;
    let mut sell: BTreeMap<String, (f64, Value)> = BTreeMap::new();
    let mut offline_sell: BTreeMap<String, f64> = BTreeMap::new();
    let mut buy: Vec<f64> = vec![];
    for o in orders {
        if o["visible"].as_bool() != Some(true) {
            continue;
        }
        let status = o["user"]["status"].as_str();
        let is_online = matches!(status, Some("online" | "ingame"));
        let is_offline = status == Some("offline");
        if !is_online && !is_offline {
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
        if o.get("subtype").is_some_and(|v| !v.is_null())
            || o.get("charges")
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
            let evidence = json!({"sellerId":seller,"orderId":o["id"],"unitPrice":unit,"platinum":p,"perTrade":pack,"status":status});
            let entry = sell
                .entry(seller.into())
                .or_insert((unit, evidence.clone()));
            if unit < entry.0 {
                *entry = (unit, evidence);
            }
        }
    }
    let mut values: Vec<_> = sell.into_values().collect();
    values.sort_by(|a, b| a.0.total_cmp(&b.0));
    values.truncate(5);
    trim_upper_outliers(&mut values);
    if !values.is_empty() && offline_sell.len() >= 4 {
        let mut offline_prices: Vec<f64> = offline_sell.into_values().collect();
        offline_prices.sort_by(f64::total_cmp);
        offline_prices.truncate(5);
        trim_upper_outliers_f64(&mut offline_prices);
        if let Some(offline_median) = median_f64(&offline_prices).filter(|m| *m > 0.) {
            let anchor_cap = (offline_median * 2.8).max(offline_median + 15.0);
            let near_offline = values[0].0 <= (offline_median * 1.8).max(offline_median + 5.0);
            if values.len() <= 2 || near_offline {
                values.retain(|v| v.0 < anchor_cap);
            }
        }
    }
    let count = values.len();
    let unit_prices: Vec<f64> = values.iter().map(|v| v.0).collect();
    let median = median_f64(&unit_prices);
    Ok(
        json!({"price":median.map(round_price),"minimumSell":values.first().map(|v|v.0),"maximumBuy":buy.into_iter().max_by(f64::total_cmp),"sampleCount":count,"samples":values.iter().map(|v|v.1.clone()).collect::<Vec<_>>(),"algorithm":ALGORITHM,"source":SOURCE}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    fn order(user: &str, p: f64) -> Value {
        json!({"id":format!("{user}-{p}"),"type":"sell","visible":true,"quantity":10,"perTrade":1,"platinum":p,"user":{"id":user,"status":"ingame"}})
    }
    #[test]
    fn steflos_reference_is_median_not_minimum_and_normalizes_per_trade() {
        for pack in [1, 2] {
            let rows: Vec<Value> = [21., 21., 25., 25., 30.].iter().enumerate().map(|(i, price)| {
                let mut row = order(&format!("steflos-seller-{i}"), price * pack as f64);
                row["perTrade"] = json!(pack);
                row
            }).collect();
            let quote = calculate(&json!(rows)).unwrap();
            assert_eq!(quote["price"], 25.);
            assert_eq!(quote["minimumSell"], 21.);
            assert_eq!(quote["sampleCount"], 5);
            assert_eq!(quote["algorithm"], ALGORITHM);
            assert_eq!(quote["samples"][0]["perTrade"], pack);
        }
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
        let mut a = order("a", 10.);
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
        assert_eq!(s["coverage"]["required"], 603);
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
        assert_eq!(vaulted_quote["price"], 43.5);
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
        assert_eq!(service.quote(slug2, "pc").unwrap()["price"], 45.);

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
        .contains("too large"));
        let large = vec![b' '; MAX_RESPONSE_BYTES + 1];
        assert!(read_bounded_json_reader(&large[..], None)
            .unwrap_err()
            .contains("too large"));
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
}

pub struct PriceEngine {
    db: Mutex<Connection>,
    active: Mutex<HashSet<(String, String)>>,
    stop: AtomicBool,
    client: reqwest::blocking::Client,
    revision: AtomicU64,
    snapshot_cache: Mutex<HashMap<String, (u64, i64, Value)>>,
    notifier: Mutex<Option<Box<dyn Fn() + Send + Sync>>>,
    last_notified: Mutex<Option<Instant>>,
    pending_notify: AtomicBool,
    notify_timer_armed: AtomicBool,
    self_weak: Mutex<Option<Weak<Self>>>,
}
impl PriceEngine {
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
        let mut db = Connection::open(path).map_err(err)?;
        db.busy_timeout(Duration::from_secs(2)).map_err(err)?;
        db.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS price_catalog(slug TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS price_quotes(slug TEXT NOT NULL,platform TEXT NOT NULL,required INTEGER NOT NULL DEFAULT 0,fetched INTEGER,attempted INTEGER,next_due INTEGER NOT NULL DEFAULT 0,failures INTEGER NOT NULL DEFAULT 0,error TEXT,quote TEXT,priority INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(slug,platform)); CREATE INDEX IF NOT EXISTS idx_price_quotes_due ON price_quotes(platform, next_due, priority DESC, required DESC); CREATE TABLE IF NOT EXISTS price_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS price_observations(slug TEXT NOT NULL,platform TEXT NOT NULL,attempted INTEGER NOT NULL,price REAL,sample_count INTEGER,error TEXT,algorithm TEXT NOT NULL); CREATE INDEX IF NOT EXISTS price_observations_time ON price_observations(attempted); CREATE INDEX IF NOT EXISTS price_observations_slug_time ON price_observations(slug,platform,attempted DESC);").map_err(err)?;
        let signature = seed_signature();
        let stored_signature: Option<String> = db
            .query_row(
                "SELECT value FROM price_meta WHERE key='seed_signature'",
                [],
                |r| r.get(0),
            )
            .optional()
            .map_err(err)?;
        let catalog_non_empty: bool = db
            .query_row("SELECT EXISTS(SELECT 1 FROM price_catalog)", [], |r| r.get(0))
            .map_err(err)?;
        let mut seeded = false;
        if stored_signature.as_deref() != Some(signature.as_str()) || !catalog_non_empty {
            let transaction = db.transaction().map_err(err)?;
            let seed: Value = serde_json::from_str(SEED_WM_PRICES).map_err(err)?;
            for row in seed["rows"].as_array().ok_or("Invalid seed catalog")? {
                transaction
                    .execute(
                        "INSERT OR IGNORE INTO price_catalog VALUES(?1,?2)",
                        params![row["slug"].as_str(), row.to_string()],
                    )
                    .map_err(err)?;
            }
            let relics: Value = serde_json::from_str(SEED_RELIC_CATALOG).map_err(err)?;
            for relic in relics["items"].as_array().ok_or("Invalid relic catalog")? {
                for reward in relic["rewards"]
                    .as_array()
                    .ok_or("Invalid reward catalog")?
                {
                    if let Some(slug) = reward["marketSlug"].as_str() {
                        transaction.execute("INSERT INTO price_quotes(slug,platform,required) VALUES(?1,'pc',1) ON CONFLICT(slug,platform) DO UPDATE SET required=1",[slug]).map_err(err)?;
                    }
                }
            }
            // Pre-register Prime sets as low-priority background targets (required=0)
            // so overlay set prices warm naturally without inflating coverage.required.
            let sets: Value = serde_json::from_str(SEED_INVENTORY_SETS).map_err(err)?;
            if let Some(set_rows) = sets["sets"].as_array() {
                for set in set_rows {
                    if let Some(slug) = set["slug"].as_str() {
                        transaction
                            .execute(
                                "INSERT OR IGNORE INTO price_quotes(slug,platform,required) SELECT slug,'pc',0 FROM price_catalog WHERE slug=?1",
                                [slug],
                            )
                            .map_err(err)?;
                    }
                }
            }
            // Seed only same-algorithm observations, preserving their actual timestamps.
            for row in seed["rows"].as_array().unwrap() {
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
                    transaction.execute("INSERT INTO price_quotes(slug,platform,fetched,next_due,quote) VALUES(?1,'pc',?2,?3,?4) ON CONFLICT(slug,platform) DO UPDATE SET fetched=excluded.fetched,next_due=excluded.next_due,quote=excluded.quote WHERE price_quotes.fetched IS NULL OR price_quotes.fetched<excluded.fetched",params![row["slug"].as_str(),t,t+600,quote.to_string()]).map_err(err)?;
                }
            }
            transaction
                .execute(
                    "INSERT OR REPLACE INTO price_meta VALUES('seed_signature',?1)",
                    [&signature],
                )
                .map_err(err)?;
            transaction.commit().map_err(err)?;
            seeded = true;
        }
        let guard_rev: Option<String> = db
            .query_row(
                "SELECT value FROM price_meta WHERE key='thin_bot_guard_rev'",
                [],
                |r| r.get(0),
            )
            .optional()
            .map_err(err)?;
        if guard_rev.as_deref() != Some("v1") {
            let tx = db.transaction().map_err(err)?;
            tx.execute(
                "UPDATE price_quotes SET fetched=NULL, quote=NULL, next_due=0 \
                 WHERE quote IS NOT NULL AND COALESCE(CAST(json_extract(quote, '$.sampleCount') AS INTEGER), 0) <= 2",
                [],
            )
            .map_err(err)?;
            tx.execute(
                "INSERT OR REPLACE INTO price_meta VALUES('thin_bot_guard_rev','v1')",
                [],
            )
            .map_err(err)?;
            tx.commit().map_err(err)?;
            seeded = true;
        }
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(8))
            .connect_timeout(Duration::from_secs(3))
            .user_agent("TennoLedger/0.1.8 (Warframe companion; public reference prices)")
            .build()
            .map_err(err)?;
        let engine = Arc::new(Self {
            db: Mutex::new(db),
            active: Mutex::new(HashSet::new()),
            stop: AtomicBool::new(false),
            client,
            revision: AtomicU64::new(if seeded { 1 } else { 0 }),
            snapshot_cache: Mutex::new(HashMap::new()),
            notifier: Mutex::new(None),
            last_notified: Mutex::new(None),
            pending_notify: AtomicBool::new(false),
            notify_timer_armed: AtomicBool::new(false),
            self_weak: Mutex::new(None),
        });
        if let Ok(mut slot) = engine.self_weak.lock() {
            *slot = Some(Arc::downgrade(&engine));
        }
        Ok(engine)
    }
    pub fn request(&self, slug: &str, platform: &str) -> Result<(), String> {
        if !["pc", "ps4", "xbox", "switch", "mobile"].contains(&platform) {
            return Err("Invalid platform".into());
        }
        let db = self.db.lock().map_err(err)?;
        let exists: bool = db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM price_catalog WHERE slug=?1)",
                [slug],
                |r| r.get(0),
            )
            .map_err(err)?;
        if !exists {
            return Err("Unknown market item".into());
        }
        db.execute("INSERT INTO price_quotes(slug,platform,priority) VALUES(?1,?2,1) ON CONFLICT(slug,platform) DO UPDATE SET priority=1",params![slug,platform]).map_err(err)?;
        Ok(())
    }
    pub fn request_many(&self, slugs: &[String], platform: &str) -> Result<(), String> {
        if !["pc", "ps4", "xbox", "switch", "mobile"].contains(&platform) {
            return Err("Invalid platform".into());
        }
        if slugs.is_empty() {
            return Ok(());
        }
        let at = now();
        let mut db = self.db.lock().map_err(err)?;
        let tx = db.transaction().map_err(err)?;
        {
            let mut check = tx
                .prepare_cached("SELECT EXISTS(SELECT 1 FROM price_catalog WHERE slug=?1)")
                .map_err(err)?;
            let mut upsert = tx
                .prepare_cached(
                    "INSERT INTO price_quotes(slug,platform,priority,next_due) VALUES(?1,?2,1,0) \
                     ON CONFLICT(slug,platform) DO UPDATE SET priority=1, \
                     next_due=CASE WHEN fetched IS NULL OR fetched <= ?3 - 600 OR next_due <= ?3 \
                     THEN MIN(next_due, ?3) ELSE next_due END",
                )
                .map_err(err)?;
            for slug in slugs {
                let exists: bool = check
                    .query_row([slug.as_str()], |r| r.get(0))
                    .map_err(err)?;
                if !exists {
                    continue;
                }
                upsert
                    .execute(params![slug.as_str(), platform, at])
                    .map_err(err)?;
            }
        }
        tx.commit().map_err(err)?;
        Ok(())
    }
    fn job(&self) -> Result<Option<(String, String)>, String> {
        let mut active = self.active.lock().map_err(err)?;
        let db = self.db.lock().map_err(err)?;
        let mut statement=db.prepare("SELECT slug,platform FROM price_quotes WHERE next_due<=?1 ORDER BY priority DESC,required DESC,COALESCE(fetched,0),next_due LIMIT 64").map_err(err)?;
        let rows = statement
            .query_map([now()], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })
            .map_err(err)?;
        for row in rows {
            let key = row.map_err(err)?;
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
                let mut prices: Vec<f64> = kept
                    .iter()
                    .filter_map(|s| s["unitPrice"].as_f64())
                    .collect();
                prices.sort_by(f64::total_cmp);
                if let Some(m) = median_f64(&prices) {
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
                .map_err(err)?;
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
        let mut connection = self.db.lock().map_err(err)?;
        let db = connection.transaction().map_err(err)?;
        let history: Vec<f64> = if result.is_ok() {
            let mut stmt = db
                .prepare("SELECT price FROM price_observations WHERE slug=?1 AND platform=?2 AND price IS NOT NULL AND price>0 AND attempted>=?3 AND attempted<=?4 ORDER BY attempted DESC LIMIT 12")
                .map_err(err)?;
            let rows = stmt
                .query_map(params![slug, platform, at - 72 * 3600, at], |r| r.get::<_, f64>(0))
                .map_err(err)?;
            let mut out = vec![];
            for r in rows {
                let p = r.map_err(err)?;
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
                    .map_err(err)?;
                    db.execute("UPDATE price_quotes SET fetched=?3,attempted=?3,next_due=?4,quote=?5,error=NULL,failures=0,priority=0 WHERE slug=?1 AND platform=?2",params![slug,platform,at,at+600,stabilized.to_string()]).map_err(err)?;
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
                    .map_err(err)?;
                    db.execute("UPDATE price_quotes SET attempted=?3,next_due=?4,error=NULL,failures=0,priority=0 WHERE slug=?1 AND platform=?2",params![slug,platform,at,at+600]).map_err(err)?;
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
                .map_err(err)?;
                let failures: i64 = db
                    .query_row(
                        "SELECT failures FROM price_quotes WHERE slug=?1 AND platform=?2",
                        params![slug, platform],
                        |r| r.get(0),
                    )
                    .map_err(err)?;
                let delay = (30_i64 * 2_i64.pow((failures as u32).min(5))).min(900);
                db.execute("UPDATE price_quotes SET attempted=?3,next_due=?4,failures=failures+1,error=?5,priority=0 WHERE slug=?1 AND platform=?2",params![slug,platform,at,at+delay,error]).map_err(err)?;
            }
        }
        db.commit().map_err(err)?;
        drop(connection);
        self.bump_revision();
        Ok(())
    }
    fn fetch(&self, slug: &str, platform: &str) -> Result<Value, String> {
        if !crate::wm_rate::wait_background_cancellable(&self.stop) {
            return Err("Price engine stopped".into());
        }
        let response = self
            .client
            .get(format!("https://api.warframe.market/v2/orders/item/{slug}"))
            .header("Platform", platform)
            .header("Language", "en")
            .send()
            .map_err(err)?;
        if response.status().as_u16() == 429 {
            let retry = response
                .headers()
                .get("Retry-After")
                .and_then(|h| h.to_str().ok())
                .and_then(|s| s.parse().ok())
                .unwrap_or(60);
            crate::wm_rate::backoff(retry);
            return Err(format!("HTTP 429; retry after {retry}s"));
        }
        let response = response.error_for_status().map_err(err)?;
        let body: Value = read_bounded_json(response)?;
        if body.get("error").is_some_and(|v| !v.is_null()) {
            return Err("WM error response".into());
        }
        calculate(&body["data"])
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
                if service.stop.load(Ordering::Relaxed) {
                    return;
                }
                std::thread::sleep(Duration::from_secs(1));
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
    }
    fn refresh_catalog(&self) -> Result<(), String> {
        if !crate::wm_rate::wait_background_cancellable(&self.stop) {
            return Err("Price engine stopped".into());
        }
        let response = self
            .client
            .get("https://api.warframe.market/v2/items")
            .header("Language", "zh-hans")
            .send()
            .map_err(err)?;
        if response.status().as_u16() == 429 {
            let retry = response
                .headers()
                .get("Retry-After")
                .and_then(|h| h.to_str().ok())
                .and_then(|s| s.parse().ok())
                .unwrap_or(60);
            crate::wm_rate::backoff(retry);
            return Err(format!("HTTP 429; retry after {retry}s"));
        }
        let response = response.error_for_status().map_err(err)?;
        let body: Value = read_bounded_json(response)?;
        let rows = body["data"]
            .as_array()
            .filter(|r| r.len() > 100)
            .ok_or("Invalid WM catalog")?;
        let mut db = self.db.lock().map_err(err)?;
        let tx = db.transaction().map_err(err)?;
        for row in rows {
            let slug = row["slug"].as_str().ok_or("Missing slug")?;
            tx.execute(
                "INSERT OR REPLACE INTO price_catalog VALUES(?1,?2)",
                params![slug, row.to_string()],
            )
            .map_err(err)?;
        }
        tx.execute(
            "DELETE FROM price_observations WHERE attempted<?1",
            [now() - 7 * 86400],
        )
        .map_err(err)?;
        tx.execute(
            "INSERT OR REPLACE INTO price_meta VALUES('catalog_updated',?1)",
            [now().to_string()],
        )
        .map_err(err)?;
        tx.commit().map_err(err)?;
        drop(db);
        self.bump_revision();
        Ok(())
    }
    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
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
            return Err("Invalid platform".into());
        }
        let rev = self.revision.load(Ordering::Acquire);
        let at = now();
        if let Ok(cache) = self.snapshot_cache.lock() {
            if let Some((cached_rev, built_at, value)) = cache.get(platform) {
                if *cached_rev == rev && at - *built_at < SNAPSHOT_CACHE_TTL_SECONDS {
                    return Ok(value.clone());
                }
            }
        }
        let db = self.db.lock().map_err(err)?;
        let mut statement = db
            .prepare(
                "SELECT c.data,q.fetched,q.attempted,q.quote,q.error,q.required \
                 FROM price_catalog c \
                 LEFT JOIN price_quotes q ON c.slug=q.slug AND q.platform=?1 \
                 ORDER BY c.slug",
            )
            .map_err(err)?;
        let mut rows = vec![];
        let expected: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM price_quotes WHERE required=1 AND platform=?1",
                [platform],
                |r| r.get(0),
            )
            .map_err(err)?;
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
            .map_err(err)?;
        for record in records {
            let (data, fetched, attempted, quote, error, required) = record.map_err(err)?;
            let mut row: Value = serde_json::from_str(&data).map_err(err)?;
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
            for k in ["sampleCount", "minimumSell", "maximumBuy", "samples"] {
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
        let db = self.db.lock().map_err(err)?;
        let (q, t, error): (Option<String>, Option<i64>, Option<String>) = db
            .query_row(
                "SELECT quote,fetched,error FROM price_quotes WHERE slug=?1 AND platform=?2",
                params![slug, platform],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .map_err(err)?;
        let mut q = q
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .unwrap_or(json!({"price":null,"algorithm":ALGORITHM,"source":SOURCE}));
        let age = t.map(|t| now() - t);
        let valid = age.is_some_and(|a| (0..=86400).contains(&a));
        if !valid {
            q["price"] = Value::Null;
            for k in ["sampleCount", "minimumSell", "maximumBuy", "samples"] {
                q[k] = Value::Null;
            }
        }
        q["fetchedAt"] = json!(t.map(stamp).unwrap_or_default());
        q["stale"] = json!(!age.is_some_and(|a| (0..=900).contains(&a)));
        q["error"] = json!(error);
        Ok(q)
    }
}
