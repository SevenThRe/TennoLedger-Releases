//! Anonymous, bounded read-only access to the source used by the reference
//! weapon-family history chart. No account token or original app identity.
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::Read,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

type Cache = HashMap<String, (Instant, Value)>;
static CACHE: OnceLock<Mutex<Cache>> = OnceLock::new();
static LIST_CACHE: OnceLock<Mutex<Cache>> = OnceLock::new();
static SIMILAR_CACHE: OnceLock<Mutex<Cache>> = OnceLock::new();
static HTTP_CLIENT: OnceLock<Result<reqwest::blocking::Client, String>> = OnceLock::new();

fn http_client() -> Result<&'static reqwest::blocking::Client, String> {
    HTTP_CLIENT
        .get_or_init(|| {
            reqwest::blocking::Client::builder()
                .timeout(Duration::from_secs(20))
                .redirect(reqwest::redirect::Policy::none())
                .user_agent("MyFrame/0.1.0 public-riven-reader")
                .build()
                .map_err(|_| crate::i18n_error::code("RIVEN_HTTP_CLIENT_UNAVAILABLE"))
        })
        .as_ref()
        .map_err(Clone::clone)
}

fn cache_get(
    store: &OnceLock<Mutex<Cache>>,
    key: &str,
    ttl: Duration,
    lock_err: &str,
) -> Result<Option<Value>, String> {
    let cache = store
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .map_err(|_| crate::i18n_error::code(lock_err))?;
    Ok(cache
        .get(key)
        .filter(|(at, _)| at.elapsed() < ttl)
        .map(|(_, value)| value.clone()))
}

fn cache_put(
    store: &OnceLock<Mutex<Cache>>,
    key: String,
    value: Value,
    lock_err: &str,
) -> Result<(), String> {
    let mut cache = store
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .map_err(|_| crate::i18n_error::code(lock_err))?;
    if cache.len() >= 100 {
        cache.clear();
    }
    cache.insert(key, (Instant::now(), value));
    Ok(())
}

fn minimum_price(value: &Value) -> Option<u64> {
    let number = value.as_u64().or_else(|| value.as_str()?.parse().ok())?;
    (number > 0 && number <= 10_000_000).then_some(number)
}

fn slug(value: &str) -> Result<(), String> {
    if value.is_empty()
        || value.len() > 100
        || !value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
    {
        return Err(crate::i18n_error::code("RIVEN_WEAPON_SLUG_INVALID"));
    }
    Ok(())
}

#[tauri::command]
pub async fn riven_history(weapon_slug: String) -> Result<Value, String> {
    slug(&weapon_slug)?;
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(cached) = cache_get(
            &CACHE,
            &weapon_slug,
            Duration::from_secs(900),
            "RIVEN_CACHE_LOCK_FAILED",
        )? {
            return Ok(cached);
        }
        let client = http_client().map_err(|_| crate::i18n_error::code("RIVEN_HTTP_CLIENT_UNAVAILABLE"))?;
        let response = client
            .get("https://api.alecaframe.com/rivens/rivenWeaponHistory")
            .query(&[("weaponURLname", weapon_slug.as_str())])
            .send()
            .map_err(|_| crate::i18n_error::code("RIVEN_HISTORY_CONNECT_FAILED"))?;
        if !response.status().is_success() {
            return Err(crate::i18n_error::with_params("RIVEN_HISTORY_HTTP_ERROR", json!({"status": response.status().as_u16()})));
        }
        if response.content_length().is_some_and(|n| n > 4 * 1024 * 1024) {
            return Err(crate::i18n_error::code("RIVEN_SOURCE_RESPONSE_TOO_LARGE"));
        }
        let mut bytes = Vec::new();
        response
            .take(4 * 1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| crate::i18n_error::code("RIVEN_SOURCE_READ_FAILED"))?;
        if bytes.len() > 4 * 1024 * 1024 {
            return Err(crate::i18n_error::code("RIVEN_SOURCE_RESPONSE_TOO_LARGE"));
        }
        let data: Value = serde_json::from_slice(&bytes).map_err(|_| crate::i18n_error::code("RIVEN_SOURCE_JSON_INVALID"))?;
        if !data.as_array().is_some_and(|v| v.len() <= 20000) {
            return Err(crate::i18n_error::code("RIVEN_SOURCE_SCHEMA_CHANGED"));
        }
        // This independent endpoint has no publication timestamp. Its reading
        // time must never be inserted as a new point in the historical chart.
        let minimum = client
            .get("https://api.alecaframe.com/rivens/rivenMinimumPrice")
            .query(&[("weaponURLname", weapon_slug.as_str())])
            .send()
            .map_err(|e| e.to_string())
            .and_then(|response| {
                if !response.status().is_success() {
                    return Err(format!("HTTP {}", response.status().as_u16()));
                }
                let mut bytes = Vec::new();
                response
                    .take(4097)
                    .read_to_end(&mut bytes)
                    .map_err(|e| e.to_string())?;
                if bytes.len() > 4096 {
                    return Err(crate::i18n_error::code("RIVEN_SOURCE_RESPONSE_TOO_LARGE"));
                }
                let value: Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
                minimum_price(&value).ok_or_else(|| crate::i18n_error::code("RIVEN_MIN_PRICE_UNAVAILABLE"))
            });
        let minimum_at = chrono::Utc::now().to_rfc3339();
        let value = json!({
            "data": data,
            "fetchedAt": chrono::Utc::now().to_rfc3339(),
            "source": "AlecaFrame public weapon-family history",
            "sourceUrl": "https://api.alecaframe.com/rivens/rivenWeaponHistory",
            "weaponSlug": weapon_slug,
            "minimumPrice": minimum.as_ref().ok(),
            "minimumFetchedAt": minimum_at,
            "minimumError": minimum.err(),
            "minimumSourceTimestamp": null
        });
        cache_put(&CACHE, weapon_slug, value.clone(), "RIVEN_CACHE_LOCK_FAILED")?;
        Ok(value)
    })
    .await
    .map_err(|_| crate::i18n_error::code("RIVEN_TASK_FAILED"))?
}

// Complete Warframe internal riven modifier tags synchronized with riven-catalog.json
// and the 50 WFM v2 riven attributes (including Orokin/Scaldra/Techrot faction damage,
// combo count/extra combo/initial combo/heavy efficiency, heavy windup, ammo efficiency, etc.).
const SIMILAR_TAGS: &[&str] = &[
    "ComboDurationMod",
    "SlideAttackCritChanceMod",
    "WeaponAmmoEfficiencyMod",
    "WeaponAmmoMaxMod",
    "WeaponArmorPiercingDamageMod",
    "WeaponAutoReloadOnHolsterMod",
    "WeaponBlastDamageMod",
    "WeaponClipMaxMod",
    "WeaponCorrosiveDamageMod",
    "WeaponCritChanceMod",
    "WeaponCritDamageMod",
    "WeaponDamageAmountMod",
    "WeaponElectricityDamageMod",
    "WeaponFactionDamageCorpus",
    "WeaponFactionDamageCorrupted",
    "WeaponFactionDamageGrineer",
    "WeaponFactionDamageInfested",
    "WeaponFactionDamageOrokin",
    "WeaponFactionDamageScaldra",
    "WeaponFactionDamageTechrot",
    "WeaponFireDamageMod",
    "WeaponFireIterationsMod",
    "WeaponFireRateMod",
    "WeaponFreezeDamageMod",
    "WeaponGasDamageMod",
    "WeaponHeadshotCritChanceMod",
    "WeaponHeadshotDamageMod",
    "WeaponHolsterReloadMod",
    "WeaponImpactDamageMod",
    "WeaponMagneticDamageMod",
    "WeaponMeleeAttackSpeedMod",
    "WeaponMeleeChannelingDamageMod",
    "WeaponMeleeChannelingEfficiencyMod",
    "WeaponMeleeComboBonusOnHitMod",
    "WeaponMeleeComboDurationMod",
    "WeaponMeleeComboEfficiencyMod",
    "WeaponMeleeComboExtraChanceMod",
    "WeaponMeleeComboInitialBonusMod",
    "WeaponMeleeComboPointsOnHitMod",
    "WeaponMeleeDamageMod",
    "WeaponMeleeFactionDamageCorpus",
    "WeaponMeleeFactionDamageCorrupted",
    "WeaponMeleeFactionDamageGrineer",
    "WeaponMeleeFactionDamageInfested",
    "WeaponMeleeFactionDamageOrokin",
    "WeaponMeleeFactionDamageScaldra",
    "WeaponMeleeFactionDamageTechrot",
    "WeaponMeleeFinisherDamageMod",
    "WeaponMeleeHeavyAttackDamageMod",
    "WeaponMeleeHeavyAttackWindUpSpeedMod",
    "WeaponMeleeHeavyAttackWindupMod",
    "WeaponMeleeParryAngleMod",
    "WeaponMeleeRangeIncMod",
    "WeaponMeleeSlamAttackDamageMod",
    "WeaponMeleeSlamDamageMod",
    "WeaponProcDamageMod",
    "WeaponProcTimeMod",
    "WeaponProjectileSpeedMod",
    "WeaponPunctureDepthMod",
    "WeaponRadiationDamageMod",
    "WeaponRecoilReductionMod",
    "WeaponReloadSpeedMod",
    "WeaponSlashDamageMod",
    "WeaponStatusDamageMod",
    "WeaponStunChanceMod",
    "WeaponToxinDamageMod",
    "WeaponViralDamageMod",
    "WeaponWeakPointCritChanceMod",
    "WeaponWeakPointDamageMod",
    "WeaponZoomFovMod",
];

fn similar_request(weapon: &str, attrs: &Value, filters: &Value) -> Result<Value, String> {
    slug(weapon)?;
    let list = attrs
        .as_array()
        .filter(|a| a.len() <= 4)
        .ok_or_else(|| crate::i18n_error::code("RIVEN_SIMILAR_ATTR_LIMIT"))?;
    let mut seen = std::collections::HashSet::new();
    for item in list {
        let name = item["name"].as_str().ok_or_else(|| crate::i18n_error::code("MARKET_SEARCH_INVALID"))?;
        if !SIMILAR_TAGS.contains(&name)
            || !seen.insert(name)
            || !item["positive"].is_boolean()
            || !item["required"].is_boolean()
            || item.as_object().is_none_or(|o| o.len() != 3)
        {
            return Err(crate::i18n_error::code("RIVEN_SIMILAR_FILTER_INVALID"));
        }
    }
    let object = filters.as_object().ok_or_else(|| crate::i18n_error::code("RIVEN_SIMILAR_FILTER_INVALID"))?;
    let keys = [
        "minPrice",
        "maxPrice",
        "minSimilarity",
        "minRerolls",
        "maxRerolls",
        "negativeRequired",
    ];
    if object.len() != keys.len() || keys.iter().any(|key| !object.contains_key(*key)) {
        return Err(crate::i18n_error::code("RIVEN_SIMILAR_FILTER_INVALID"));
    }
    for key in &keys[..5] {
        if !filters[*key]
            .as_u64()
            .is_some_and(|n| n <= if *key == "minSimilarity" { 100 } else { 10_000_000 })
        {
            return Err(crate::i18n_error::code("MARKET_SEARCH_INVALID"));
        }
    }
    if !filters["negativeRequired"].is_boolean()
        || filters["minPrice"].as_u64() > filters["maxPrice"].as_u64()
        || filters["minRerolls"].as_u64() > filters["maxRerolls"].as_u64()
    {
        return Err(crate::i18n_error::code("MARKET_SEARCH_INVALID"));
    }
    Ok(json!({"weaponURLName": weapon, "source": 6, "attrs": attrs, "filters": filters}))
}

#[tauri::command]
pub async fn riven_similar(
    weapon_slug: String,
    attrs: Value,
    filters: Value,
) -> Result<Value, String> {
    let body = similar_request(&weapon_slug, &attrs, &filters)?;
    tauri::async_runtime::spawn_blocking(move || {
        let key = body.to_string();
        if let Some(cached) = cache_get(
            &SIMILAR_CACHE,
            &key,
            Duration::from_secs(120),
            "RIVEN_CACHE_LOCK_FAILED",
        )? {
            return Ok(cached);
        }
        let client = http_client().map_err(|_| crate::i18n_error::code("RIVEN_HTTP_CLIENT_UNAVAILABLE"))?;
        let response = client
            .post("https://api.alecaframe.com/rivens/similarRivens")
            .json(&body)
            .send()
            .map_err(|_| crate::i18n_error::code("RIVEN_SIMILAR_CONNECT_FAILED"))?;
        if !response.status().is_success() {
            return Err(crate::i18n_error::with_params("RIVEN_SIMILAR_HTTP_ERROR", json!({"status": response.status().as_u16()})));
        }
        let mut bytes = Vec::new();
        response
            .take(4 * 1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| crate::i18n_error::code("RIVEN_SOURCE_READ_FAILED"))?;
        if bytes.len() > 4 * 1024 * 1024 {
            return Err(crate::i18n_error::code("RIVEN_SOURCE_RESPONSE_TOO_LARGE"));
        }
        let data: Value = serde_json::from_slice(&bytes).map_err(|_| crate::i18n_error::code("RIVEN_SOURCE_JSON_INVALID"))?;
        if !data["similarRivens"]
            .as_array()
            .is_some_and(|rows| rows.len() <= 1000)
        {
            return Err(crate::i18n_error::code("RIVEN_SOURCE_SCHEMA_CHANGED"));
        }
        let value = json!({
            "data": data["similarRivens"],
            "fetchedAt": chrono::Utc::now().to_rfc3339(),
            "weaponSlug": weapon_slug,
            "platform": "pc",
            "source": "AlecaFrame public merged WFM + Riven.market",
            "sourceUrl": "https://api.alecaframe.com/rivens/similarRivens"
        });
        cache_put(&SIMILAR_CACHE, key, value.clone(), "RIVEN_CACHE_LOCK_FAILED")?;
        Ok(value)
    })
    .await
    .map_err(|_| crate::i18n_error::code("RIVEN_TASK_FAILED"))?
}

fn attribute(input: &str, key: &str) -> Option<String> {
    let marker = format!("data-{key}=\"");
    let rest = input.split_once(&marker)?.1;
    Some(
        rest.split('"')
            .next()?
            .replace("&quot;", "\"")
            .replace("&#039;", "'")
            .replace("&gt;", ">")
            .replace("&lt;", "<")
            .replace("&amp;", "&"),
    )
}

fn parse_list(input: &str, weapon: &str, platform: &str) -> Result<Vec<Value>, String> {
    let mut rows = Vec::new();
    for section in input.split("id=\"riven_").skip(1).take(25) {
        let id = section.split('"').next().unwrap_or("");
        if id.is_empty() || !id.bytes().all(|b| b.is_ascii_digit()) {
            continue;
        }
        let number = |key: &str| attribute(section, key).and_then(|v| v.parse::<u64>().ok());
        let Some(price) = number("price").filter(|n| *n > 0) else {
            continue;
        };
        let Some(rank) = number("rank").filter(|n| *n <= 8) else {
            continue;
        };
        let Some(mastery) = number("mr").filter(|n| *n <= 100) else {
            continue;
        };
        let Some(rerolls) = number("rerolls") else {
            continue;
        };
        let Some(name) = attribute(section, "name") else {
            continue;
        };
        let Some(found_weapon) = attribute(section, "weapon") else {
            continue;
        };
        if !found_weapon.eq_ignore_ascii_case(weapon) {
            continue;
        }
        let mut attributes = Vec::new();
        for index in 1..=4 {
            let code = attribute(section, &format!("stat{index}"));
            let value = attribute(section, &format!("stat{index}val"))
                .and_then(|v| v.parse::<f64>().ok());
            if let (Some(code), Some(value)) = (code, value) {
                if !code.is_empty() && value.is_finite() {
                    attributes.push(json!({"code": code, "value": value, "positive": index != 4}));
                }
            }
        }
        if attributes.is_empty() {
            continue;
        }
        let mut link = reqwest::Url::parse("https://riven.market/").map_err(|_| crate::i18n_error::code("RIVEN_MARKET_URL_INVALID"))?;
        link.path_segments_mut()
            .map_err(|_| crate::i18n_error::code("RIVEN_MARKET_URL_INVALID"))?
            .extend(["list", platform, weapon]);
        link.set_fragment(Some(&format!("riven_{id}")));
        rows.push(json!({
            "id": id,
            "weapon": found_weapon,
            "name": name,
            "price": price,
            "rank": rank,
            "masteryLevel": mastery,
            "rerolls": rerolls,
            "polarity": attribute(section, "polarity"),
            "attributes": attributes,
            "source": "riven.market",
            "link": link.as_str(),
            "age": attribute(section, "age")
        }));
    }
    if rows.is_empty() {
        let matching_entries = input.split("id=\"riven_").skip(1).any(|section| {
            attribute(section, "weapon").is_some_and(|name| name.eq_ignore_ascii_case(weapon))
        });
        if matching_entries
            || !input.contains("riven-list") && !input.to_lowercase().contains("no rivens")
        {
            return Err(crate::i18n_error::code("RIVEN_MARKET_SCHEMA_CHANGED"));
        }
    }
    Ok(rows)
}

fn riven_market_platform(platform: &str) -> Result<&'static str, String> {
    match platform {
        "pc" => Ok("PC"),
        "ps4" => Ok("PS4"),
        "xbox" => Ok("XB1"),
        "switch" => Ok("NSW"),
        "mobile" => Err(crate::i18n_error::code("RIVEN_MARKET_MOBILE_UNSUPPORTED")),
        _ => Err(crate::i18n_error::code("RIVEN_MARKET_PLATFORM_INVALID")),
    }
}

#[tauri::command]
pub async fn riven_market_list(
    weapon_name: String,
    platform: String,
    page: u32,
) -> Result<Value, String> {
    if weapon_name.trim().is_empty()
        || weapon_name.len() > 100
        || !weapon_name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || " '&-().".contains(c))
        || !(1..=100).contains(&page)
    {
        return Err(crate::i18n_error::code("RIVEN_MARKET_QUERY_INVALID"));
    }
    let platform = riven_market_platform(&platform)?;
    tauri::async_runtime::spawn_blocking(move || {
        let key = format!("riven-market:{platform}:{weapon_name}:{page}");
        if let Some(cached) = cache_get(
            &LIST_CACHE,
            &key,
            Duration::from_secs(120),
            "RIVEN_CACHE_LOCK_FAILED",
        )? {
            return Ok(cached);
        }
        let client = http_client().map_err(|_| crate::i18n_error::code("RIVEN_HTTP_CLIENT_UNAVAILABLE"))?;
        let page_text = page.to_string();
        let query = [
            ("baseurl", "Lw=="),
            ("platform", platform),
            ("limit", "25"),
            ("recency", "-1"),
            ("veiled", "false"),
            ("onlinefirst", "true"),
            ("polarity", "all"),
            ("rank", "all"),
            ("mastery", "16"),
            ("weapon", weapon_name.as_str()),
            ("stats", "Any"),
            ("neg", "all"),
            ("price", "99999"),
            ("rerolls", "-1"),
            ("sort", "price"),
            ("direction", "ASC"),
            ("page", page_text.as_str()),
        ];
        let response = client
            .get("https://riven.market/_modules/riven/showrivens.php")
            .query(&query)
            .send()
            .map_err(|_| crate::i18n_error::code("RIVEN_MARKET_CONNECT_FAILED"))?;
        if !response.status().is_success() {
            return Err(format!("Riven.market HTTP {}", response.status().as_u16()));
        }
        let mut bytes = Vec::new();
        response
            .take(2 * 1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| crate::i18n_error::code("RIVEN_SOURCE_READ_FAILED"))?;
        if bytes.len() > 2 * 1024 * 1024 {
            return Err(crate::i18n_error::code("RIVEN_SOURCE_RESPONSE_TOO_LARGE"));
        }
        let html = String::from_utf8(bytes).map_err(|_| crate::i18n_error::code("RIVEN_MARKET_UTF8_INVALID"))?;
        let rows = parse_list(&html, &weapon_name, platform)?;
        let has_more = html.split("id=\"riven_").count().saturating_sub(1) >= 25;
        let value = json!({
            "data": rows,
            "fetchedAt": chrono::Utc::now().to_rfc3339(),
            "source": "riven.market public listing page",
            "page": page,
            "coverage": "page",
            "limit": 25,
            "hasMore": has_more
        });
        cache_put(&LIST_CACHE, key, value.clone(), "RIVEN_CACHE_LOCK_FAILED")?;
        Ok(value)
    })
    .await
    .map_err(|_| crate::i18n_error::code("RIVEN_TASK_FAILED"))?
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    #[test]
    fn history_accepts_only_market_weapon_slugs() {
        for value in ["torid", "rubico_prime"] {
            assert!(super::slug(value).is_ok());
        }
        for value in ["", "../token", "Torid", "x?token=a", "https://example.com"] {
            assert!(super::slug(value).is_err());
        }
    }

    #[test]
    fn minimum_accepts_the_actual_numeric_string_and_rejects_unknown() {
        assert_eq!(super::minimum_price(&json!("200")), Some(200));
        assert_eq!(super::minimum_price(&json!(200)), Some(200));
        for value in [
            json!(null),
            json!(0),
            json!(-1),
            json!(""),
            json!("NaN"),
            json!({"price": 200}),
            json!(10000001),
        ] {
            assert_eq!(super::minimum_price(&value), None);
        }
    }

    #[test]
    fn similarity_uses_original_tags_and_fixed_public_source_without_credentials() {
        let attrs = json!([
            {"name": "WeaponCritChanceMod", "positive": true, "required": true},
            {"name": "WeaponZoomFovMod", "positive": false, "required": true}
        ]);
        let filters = json!({
            "minPrice": 0,
            "maxPrice": 10000000,
            "minSimilarity": 0,
            "minRerolls": 0,
            "maxRerolls": 10000000,
            "negativeRequired": true
        });
        let body = super::similar_request("torid", &attrs, &filters).unwrap();
        assert_eq!(body["source"], 6);
        assert_eq!(body["weaponURLName"], "torid");
        assert!(body.get("token").is_none());
        assert!(super::similar_request(
            "torid",
            &json!([{"name": "critical_chance", "positive": true, "required": true}]),
            &filters
        )
        .is_err());
        let mut extra = filters.clone();
        extra["token"] = json!("never send");
        assert!(super::similar_request("torid", &attrs, &extra).is_err());
        extra = filters.clone();
        extra["minPrice"] = json!(10000001);
        assert!(super::similar_request("torid", &attrs, &extra).is_err());
        assert!(super::similar_request("torid", &json!([]), &filters).is_ok());
    }

    #[test]
    fn similarity_accepts_expanded_warframe_tags_and_mobile_platform_error_is_clear() {
        let filters = json!({
            "minPrice": 0,
            "maxPrice": 10000000,
            "minSimilarity": 0,
            "minRerolls": 0,
            "maxRerolls": 10000000,
            "negativeRequired": false
        });
        for tag in [
            "WeaponFactionDamageOrokin",
            "WeaponMeleeFactionDamageOrokin",
            "WeaponFactionDamageScaldra",
            "WeaponMeleeFactionDamageScaldra",
            "WeaponFactionDamageTechrot",
            "WeaponMeleeFactionDamageTechrot",
            "WeaponMeleeComboPointsOnHitMod",
            "WeaponMeleeComboBonusOnHitMod",
            "WeaponMeleeComboInitialBonusMod",
            "WeaponMeleeComboEfficiencyMod",
            "WeaponMeleeHeavyAttackWindupMod",
            "WeaponAmmoEfficiencyMod",
        ] {
            let attrs = json!([{"name": tag, "positive": true, "required": true}]);
            assert!(
                super::similar_request("torid", &attrs, &filters).is_ok(),
                "expected tag to be accepted: {tag}"
            );
        }
        assert_eq!(super::riven_market_platform("pc").unwrap(), "PC");
        let mobile_err = super::riven_market_platform("mobile").unwrap_err();
        assert_eq!(mobile_err, "ERR::RIVEN_MARKET_MOBILE_UNSUPPORTED");
        assert!(super::riven_market_platform("unknown").is_err());
    }
}

#[cfg(test)]
mod list_tests {
    #[test]
    fn parses_real_listing_attribute_contract_without_executing_html() {
        let html = r#"<div id="riven-list"><div id="riven_2353750" data-weapon="Torid" data-name="Acri-critadex" data-price="900" data-rank="8" data-mr="16" data-polarity="naramon" data-rerolls="438" data-stat1="CritChance" data-stat1val="200.5" data-stat4="Corpus" data-stat4val="0.6"><script>ignored()</script></div>"#;
        let rows = super::parse_list(html, "Torid", "PC").unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["price"], 900);
        assert_eq!(rows[0]["attributes"][1]["value"], 0.6);
        assert_eq!(rows[0]["attributes"][1]["positive"], false);
        assert!(rows[0]["link"]
            .as_str()
            .unwrap()
            .starts_with("https://riven.market/list/PC/Torid#riven_"));
        assert!(super::parse_list(html, "Rubico", "PC").unwrap().is_empty());
        assert!(super::parse_list("<html>Access denied</html>", "Torid", "PC").is_err());
        assert!(super::parse_list(
            &html.replace("data-price=\"900\"", "data-price=\"unknown\""),
            "Torid",
            "PC"
        )
        .is_err());
    }

    #[test]
    #[ignore = "explicit anonymous public-source smoke; no account or notification writes"]
    fn public_sources_read_only_smoke() {
        let history = tauri::async_runtime::block_on(super::riven_history("torid".into()))
            .expect("public weapon history");
        let listings = tauri::async_runtime::block_on(super::riven_market_list(
            "Torid".into(),
            "pc".into(),
            1,
        ))
        .expect("public listing page");
        assert!(history["data"].is_array());
        assert!(listings["data"].is_array());
        assert_eq!(listings["coverage"], "page");
        println!(
            "public history rows={}, cross-source page rows={}, page=1",
            history["data"].as_array().unwrap().len(),
            listings["data"].as_array().unwrap().len()
        );
    }
}
