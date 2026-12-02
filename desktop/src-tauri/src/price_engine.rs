//! Public, account-independent price engine. No network operation holds the DB lock.
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashSet},
    path::Path,
    sync::{
        atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
pub const ALGORITHM: &str = "median-online-sell-v1";
pub const SOURCE: &str = "warframe.market / median-online-sell-v1";
const SEED_WM_PRICES: &str = include_str!("../../public/wm-prices.json");
const SEED_RELIC_CATALOG: &str = include_str!("../../public/relic-catalog.json");
const SEED_INVENTORY_SETS: &str = include_str!("../../public/inventory-sets.json");
const SNAPSHOT_CACHE_TTL_SECONDS: i64 = 60;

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
    let mut buy: Vec<f64> = vec![];
    for o in orders {
        if o["visible"].as_bool() != Some(true)
            || !matches!(o["user"]["status"].as_str(), Some("online" | "ingame"))
        {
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
        if o["type"] == "buy" {
            buy.push(unit);
        } else if o["type"] == "sell" {
            let evidence = json!({"sellerId":seller,"orderId":o["id"],"unitPrice":unit,"platinum":p,"perTrade":pack,"status":o["user"]["status"]});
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
}

pub struct PriceEngine {
    db: Mutex<Connection>,
    active: Mutex<HashSet<(String, String)>>,
    stop: AtomicBool,
    client: reqwest::blocking::Client,
    revision: AtomicU64,
    snapshot_cache: Mutex<Option<(u64, i64, Value)>>,
    notifier: Mutex<Option<Box<dyn Fn() + Send + Sync>>>,
    last_notified: AtomicI64,
}
impl PriceEngine {
    pub fn set_notifier(&self, callback: impl Fn() + Send + Sync + 'static) {
        if let Ok(mut slot) = self.notifier.lock() {
            *slot = Some(Box::new(callback));
        }
    }
    fn bump_revision(&self) {
        self.revision.fetch_add(1, Ordering::AcqRel);
        if let Ok(mut cache) = self.snapshot_cache.lock() {
            *cache = None;
        }
        let ts = now();
        let prev = self.last_notified.load(Ordering::Acquire);
        if ts - prev >= 2
            && self
                .last_notified
                .compare_exchange(prev, ts, Ordering::AcqRel, Ordering::Acquire)
                .is_ok()
        {
            if let Ok(slot) = self.notifier.lock() {
                if let Some(cb) = slot.as_ref() {
                    cb();
                }
            }
        }
    }
    pub fn open(path: &Path) -> Result<Arc<Self>, String> {
        let mut db = Connection::open(path).map_err(err)?;
        db.busy_timeout(Duration::from_secs(2)).map_err(err)?;
        db.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS price_catalog(slug TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS price_quotes(slug TEXT NOT NULL,platform TEXT NOT NULL,required INTEGER NOT NULL DEFAULT 0,fetched INTEGER,attempted INTEGER,next_due INTEGER NOT NULL DEFAULT 0,failures INTEGER NOT NULL DEFAULT 0,error TEXT,quote TEXT,priority INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(slug,platform)); CREATE TABLE IF NOT EXISTS price_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS price_observations(slug TEXT NOT NULL,platform TEXT NOT NULL,attempted INTEGER NOT NULL,price REAL,sample_count INTEGER,error TEXT,algorithm TEXT NOT NULL); CREATE INDEX IF NOT EXISTS price_observations_time ON price_observations(attempted); CREATE INDEX IF NOT EXISTS price_observations_slug_time ON price_observations(slug,platform,attempted DESC);").map_err(err)?;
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
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(8))
            .connect_timeout(Duration::from_secs(3))
            .user_agent("TennoLedger/0.1.8 (Warframe companion; public reference prices)")
            .build()
            .map_err(err)?;
        Ok(Arc::new(Self {
            db: Mutex::new(db),
            active: Mutex::new(HashSet::new()),
            stop: AtomicBool::new(false),
            client,
            revision: AtomicU64::new(if seeded { 1 } else { 0 }),
            snapshot_cache: Mutex::new(None),
            notifier: Mutex::new(None),
            last_notified: AtomicI64::new(0),
        }))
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
        // If the 2 most recent prior observations already moved above the spike
        // threshold, treat this as a genuine sustained price shift rather than noise.
        let sustained = history.len() >= 2
            && history[0] >= baseline * 1.8
            && history[1] >= baseline * 1.8;
        if sustained || raw_price < baseline * 2.2 || raw_price - baseline < 8.0 {
            return Ok(Some(q));
        }

        // Case A: lowest live ask still matches the recent baseline (e.g. [4, 29, 30]
        // where 1 real seller is outvoted by 2 overpriced 24/7 bots). Anchor to the
        // live asks consistent with history instead of letting bots hijack the median.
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
        let (price, count, error) = match &result {
            Ok(q) => (q["price"].as_f64(), q["sampleCount"].as_i64(), None),
            Err(e) => (None, None, Some(e.as_str())),
        };
        db.execute(
            "INSERT INTO price_observations VALUES(?1,?2,?3,?4,?5,?6,?7)",
            params![slug, platform, at, price, count, error, ALGORITHM],
        )
        .map_err(err)?;
        match result {
            Ok(q) => {
                if let Some(stabilized) =
                    Self::stabilize_quote_with_history(&db, slug, platform, q, at, &history)?
                {
                    db.execute("UPDATE price_quotes SET fetched=?3,attempted=?3,next_due=?4,quote=?5,error=NULL,failures=0,priority=0 WHERE slug=?1 AND platform=?2",params![slug,platform,at,at+600,stabilized.to_string()]).map_err(err)?;
                } else {
                    db.execute("UPDATE price_quotes SET attempted=?3,next_due=?4,error=NULL,failures=0,priority=0 WHERE slug=?1 AND platform=?2",params![slug,platform,at,at+600]).map_err(err)?;
                }
            }
            Err(error) => {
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
        let body: Value = response
            .error_for_status()
            .map_err(err)?
            .json()
            .map_err(err)?;
        if body.get("error").is_some_and(|v| !v.is_null()) {
            return Err("WM error response".into());
        }
        calculate(&body["data"])
    }
    pub fn start(self: &Arc<Self>) {
        for _ in 0..6 {
            let service = Arc::clone(self);
            std::thread::spawn(move || {
                while !service.stop.load(Ordering::Relaxed) {
                    match service.job() {
                        Ok(Some((slug, platform))) => {
                            let result = service.fetch(&slug, &platform);
                            if let Err(e) = service.record(&slug, &platform, result, now()) {
                                eprintln!("Price persistence failed: {e}");
                            }
                            if let Ok(mut active) = service.active.lock() {
                                active.remove(&(slug, platform));
                            }
                        }
                        _ => std::thread::sleep(Duration::from_millis(200)),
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
        let body: Value = response
            .error_for_status()
            .map_err(err)?
            .json()
            .map_err(err)?;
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
        self.bump_revision();
        Ok(())
    }
    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }
    pub fn snapshot(&self) -> Result<Value, String> {
        let rev = self.revision.load(Ordering::Acquire);
        let at = now();
        if let Ok(cache) = self.snapshot_cache.lock() {
            if let Some((cached_rev, built_at, value)) = cache.as_ref() {
                if *cached_rev == rev && at - *built_at < SNAPSHOT_CACHE_TTL_SECONDS {
                    return Ok(value.clone());
                }
            }
        }
        let db = self.db.lock().map_err(err)?;
        let mut statement=db.prepare("SELECT c.data,q.fetched,q.attempted,q.quote,q.error,q.required FROM price_catalog c LEFT JOIN price_quotes q ON c.slug=q.slug AND q.platform='pc' ORDER BY c.slug").map_err(err)?;
        let mut rows = vec![];
        let expected: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM price_quotes WHERE required=1 AND platform='pc'",
                [],
                |r| r.get(0),
            )
            .map_err(err)?;
        let (mut found, mut fresh, mut priced, mut failed, mut empty) = (0, 0, 0, 0, 0);
        let records = statement
            .query_map([], |r| {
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
                row[k] = q[k].clone();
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
        let payload = json!({"rows":rows,"fetchedAt":stamp(at),"platform":"pc","source":SOURCE,"algorithm":ALGORITHM,"coverage":{"required":expected,"fresh":fresh,"priced":priced,"failed":failed,"noOrders":empty,"missingCatalog":expected-found,"complete":expected>0&&fresh==expected&&failed==0,"targetAgeSeconds":900}});
        if self.revision.load(Ordering::Acquire) == rev {
            if let Ok(mut cache) = self.snapshot_cache.lock() {
                *cache = Some((rev, at, payload.clone()));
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
        if !age.is_some_and(|a| (0..=86400).contains(&a)) {
            q["price"] = Value::Null;
        }
        q["fetchedAt"] = json!(t.map(stamp).unwrap_or_default());
        q["stale"] = json!(!age.is_some_and(|a| (0..=900).contains(&a)));
        q["error"] = json!(error);
        Ok(q)
    }
}
