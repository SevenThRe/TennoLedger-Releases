//! Public AlecaFrame price service. Contains public slugs only; never market credentials or inventory.
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    io::Read,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

const URL: &str = "https://api.alecaframe.com/prices/priceData";
const RATE_SPACING: Duration = Duration::from_millis(500);
const CACHE_TTL: Duration = Duration::from_secs(900);

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Price {
    pub slug: String,
    pub post: Option<u32>,
    pub insta: Option<u32>,
    pub post_max: Option<u32>,
    pub min_r0: Option<u32>,
    pub min_r_max: Option<u32>,
    pub volume: Option<u64>,
    pub fetched_at: String,
}

struct Cache {
    items: HashMap<String, (Instant, Price)>,
    next_slot: Instant,
}

impl Cache {
    fn new() -> Self {
        Self {
            items: HashMap::new(),
            next_slot: Instant::now(),
        }
    }

    fn reserve_slot(&mut self, spacing: Duration) -> Instant {
        let now = Instant::now();
        let slot = self.next_slot.max(now);
        self.next_slot = slot + spacing;
        slot
    }
}

static CLIENT: OnceLock<Mutex<Option<(String, reqwest::blocking::Client)>>> = OnceLock::new();
static CACHE: OnceLock<Mutex<Cache>> = OnceLock::new();

fn http_client() -> Result<reqwest::blocking::Client, String> {
    let cache = CLIENT.get_or_init(|| Mutex::new(None));
    crate::assistant_proxy::cached_system_blocking_client(cache, |builder| {
        builder
            .timeout(Duration::from_secs(20))
            .redirect(reqwest::redirect::Policy::none())
            .user_agent("TennoLedger/0.1 public-price-reader")
    })
    .map_err(|_| crate::i18n_error::code("ALECA_TLS_INIT_FAILED"))
}

fn cache_lock() -> &'static Mutex<Cache> {
    CACHE.get_or_init(|| Mutex::new(Cache::new()))
}

fn valid_slugs(slugs: &[String]) -> Result<(), String> {
    if slugs.is_empty()
        || slugs.len() > 200
        || slugs.iter().any(|s| {
            s.is_empty()
                || s.len() > 100
                || !s
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
        })
    {
        return Err(crate::i18n_error::code("ALECA_SLUGS_INVALID"));
    }
    Ok(())
}

fn decode(body: &str, slugs: &[String], at: &str) -> Result<Vec<Price>, String> {
    let values: Vec<serde_json::Value> =
        serde_json::from_str(body).map_err(|_| crate::i18n_error::code("ALECA_RESPONSE_SCHEMA_CHANGED"))?;
    if values.len() != slugs.len() {
        return Err(crate::i18n_error::code("ALECA_RESPONSE_COUNT_MISMATCH"));
    }
    values
        .into_iter()
        .zip(slugs)
        .map(|(value, slug)| {
            if !value.is_null() && !value.is_object() {
                return Err(crate::i18n_error::code("ALECA_RESPONSE_SCHEMA_CHANGED"));
            }
            let number = |field: &str| -> Result<Option<u32>, String> {
                let Some(v) = value.get(field).filter(|v| !v.is_null()) else {
                    return Ok(None);
                };
                let n = v
                    .as_u64()
                    .filter(|n| *n <= 2147483647)
                    .ok_or_else(|| crate::i18n_error::code("ALECA_PRICE_VALUE_INVALID"))?;
                Ok(Some(n as u32))
            };
            let volume = match value.get("volume").filter(|v| !v.is_null()) {
                Some(v) => Some(
                    v.as_u64()
                        .filter(|n| *n <= 9007199254740991)
                        .ok_or_else(|| crate::i18n_error::code("ALECA_PRICE_VALUE_INVALID"))?,
                ),
                None => None,
            };
            Ok(Price {
                slug: slug.clone(),
                post: number("post")?,
                insta: number("insta")?,
                post_max: number("postMax")?,
                min_r0: number("minR0")?,
                min_r_max: number("minRMax")?,
                volume,
                fetched_at: at.into(),
            })
        })
        .collect()
}

fn fetch_remote(missing: &[String]) -> Result<Vec<Price>, String> {
    let client = http_client()?;
    let response = client
        .post(URL)
        .json(missing)
        .send()
        .map_err(|_| crate::i18n_error::code("ALECA_CONNECT_FAILED"))?;
    if !response.status().is_success() {
        return Err(crate::i18n_error::with_params("ALECA_HTTP_ERROR", serde_json::json!({"status": response.status().as_u16()})));
    }
    let mut bytes = Vec::new();
    response
        .take(262145)
        .read_to_end(&mut bytes)
        .map_err(|_| crate::i18n_error::code("ALECA_RESPONSE_READ_FAILED"))?;
    if bytes.len() > 262144 {
        return Err(crate::i18n_error::code("ALECA_RESPONSE_TOO_LARGE"));
    }
    let body = std::str::from_utf8(&bytes).map_err(|_| crate::i18n_error::code("ALECA_RESPONSE_UTF8_INVALID"))?;
    decode(body, missing, &chrono::Utc::now().to_rfc3339())
}

fn read_with(
    cache_mutex: &Mutex<Cache>,
    slugs: Vec<String>,
    platform: &str,
    spacing: Duration,
    fetcher: impl FnOnce(&[String]) -> Result<Vec<Price>, String>,
) -> Result<Vec<Price>, String> {
    valid_slugs(&slugs)?;
    if platform != "pc" {
        return Err(crate::i18n_error::code("ALECA_PC_ONLY"));
    }
    let (missing, slot, cached_hits) = {
        let mut cache = cache_mutex.lock().map_err(|_| crate::i18n_error::code("ALECA_LOCK_FAILED"))?;
        cache.items.retain(|_, (time, _)| time.elapsed() < CACHE_TTL);
        let mut cached_hits: HashMap<String, Price> = HashMap::new();
        let mut missing: Vec<String> = Vec::new();
        for slug in &slugs {
            if let Some((_, price)) = cache.items.get(slug) {
                cached_hits.insert(slug.clone(), price.clone());
            } else {
                missing.push(slug.clone());
            }
        }
        missing.sort();
        missing.dedup();
        if missing.is_empty() {
            return slugs
                .into_iter()
                .map(|slug| {
                    cached_hits
                        .get(&slug)
                        .cloned()
                        .ok_or_else(|| crate::i18n_error::code("ALECA_SLUG_NOT_RETURNED"))
                })
                .collect();
        }
        let slot = cache.reserve_slot(spacing);
        (missing, slot, cached_hits)
    };

    let wait = slot.saturating_duration_since(Instant::now());
    if !wait.is_zero() {
        std::thread::sleep(wait);
    }
    let fetched = fetcher(&missing)?;

    let mut cache = cache_mutex.lock().map_err(|_| crate::i18n_error::code("ALECA_LOCK_FAILED"))?;
    let inserted_at = Instant::now();
    for price in fetched {
        cache.items.insert(price.slug.clone(), (inserted_at, price));
    }
    slugs
        .into_iter()
        .map(|slug| {
            cache
                .items
                .get(&slug)
                .map(|(_, p)| p.clone())
                .or_else(|| cached_hits.get(&slug).cloned())
                .ok_or_else(|| crate::i18n_error::code("ALECA_SLUG_NOT_RETURNED"))
        })
        .collect()
}

fn read(slugs: Vec<String>, platform: &str) -> Result<Vec<Price>, String> {
    let _ = http_client()?;
    read_with(cache_lock(), slugs, platform, RATE_SPACING, fetch_remote)
}

#[tauri::command]
pub async fn market_aleca_prices(slugs: Vec<String>, platform: String) -> Result<Vec<Price>, String> {
    tauri::async_runtime::spawn_blocking(move || read(slugs, &platform))
        .await
        .map_err(|_| crate::i18n_error::code("ALECA_TASK_FAILED"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn public_payload_is_bounded_slugs_only() {
        assert!(valid_slugs(&["serration".into(), "arcane_energize".into()]).is_ok());
        for s in ["Bearer token", "../account", "https://x", "中文"] {
            assert!(valid_slugs(&[s.into()]).is_err());
        }
        assert!(valid_slugs(&vec!["x".into(); 201]).is_err());
    }

    #[test]
    fn observed_public_response_decodes_positionally_and_retains_unknown() {
        let rows = decode(
            r#"[{"post":2,"insta":0,"postMax":40,"minR0":2,"minRMax":40,"volume":6},null]"#,
            &["serration".into(), "unknown".into()],
            "now",
        )
        .unwrap();
        assert_eq!(rows[0].min_r_max, Some(40));
        assert_eq!(rows[0].insta, Some(0));
        assert_eq!(rows[1].min_r0, None);
        assert_eq!(rows[1].slug, "unknown");
        assert!(decode("[]", &["a".into()], "now").is_err());
        assert!(decode(r#"[{"minR0":-1}]"#, &["a".into()], "now").is_err());
    }

    #[test]
    fn cache_mutex_is_released_during_remote_fetch() {
        let cache = Arc::new(Mutex::new(Cache::new()));
        {
            let mut guard = cache.lock().unwrap();
            guard.items.insert(
                "serration".into(),
                (
                    Instant::now(),
                    Price {
                        slug: "serration".into(),
                        post: Some(10),
                        ..Default::default()
                    },
                ),
            );
        }
        let cache_for_check = Arc::clone(&cache);
        let result = read_with(
            &cache,
            vec!["arcane_energize".into()],
            "pc",
            Duration::from_millis(10),
            move |missing| {
                // While fetcher runs, another thread/caller must be able to lock and read cached items.
                let cached = read_with(
                    &cache_for_check,
                    vec!["serration".into()],
                    "pc",
                    Duration::from_millis(10),
                    |_| panic!("cached slug must not hit network"),
                )
                .unwrap();
                assert_eq!(cached[0].post, Some(10));
                Ok(missing
                    .iter()
                    .map(|slug| Price {
                        slug: slug.clone(),
                        post: Some(500),
                        ..Default::default()
                    })
                    .collect())
            },
        )
        .unwrap();
        assert_eq!(result[0].post, Some(500));
    }

    #[test]
    fn cached_hit_slug_evicted_during_remote_fetch_does_not_fail_batch() {
        let cache = Arc::new(Mutex::new(Cache::new()));
        {
            let mut g = cache.lock().unwrap();
            g.items.insert(
                "serration".into(),
                (
                    Instant::now(),
                    Price {
                        slug: "serration".into(),
                        post: Some(15),
                        ..Default::default()
                    },
                ),
            );
        }
        let cache_evict = Arc::clone(&cache);
        let result = read_with(
            &cache,
            vec!["serration".into(), "arcane_energize".into()],
            "pc",
            Duration::from_millis(1),
            move |missing| {
                assert_eq!(missing, &["arcane_energize"]);
                cache_evict.lock().unwrap().items.remove("serration");
                Ok(vec![Price {
                    slug: "arcane_energize".into(),
                    post: Some(500),
                    ..Default::default()
                }])
            },
        )
        .unwrap();
        assert_eq!(result.len(), 2);
        assert_eq!(result[0].slug, "serration");
        assert_eq!(result[0].post, Some(15));
        assert_eq!(result[1].slug, "arcane_energize");
        assert_eq!(result[1].post, Some(500));
    }
}
