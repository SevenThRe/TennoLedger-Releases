use serde_json::{json, Value};
use tauri::{Emitter, Manager};
use std::path::PathBuf;
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc, Mutex, OnceLock,
    },
    time::{Duration, Instant},
};
#[derive(Clone, Copy)]
struct WriteGuard {
    id: u64,
    in_flight: bool,
    updated_at: Instant,
}
impl WriteGuard {
    fn new(id: u64) -> Self {
        Self {
            id,
            in_flight: true,
            updated_at: Instant::now(),
        }
    }
    fn blocks(&self) -> bool {
        self.in_flight || self.updated_at.elapsed() < Duration::from_secs(30)
    }
}
struct Gateway {
    client: reqwest::blocking::Client,
    cache: HashMap<String, (Instant, Value)>,
    verified_orders: Option<(u64, String, Instant, Value)>,
    session: Option<Session>,
    writes: HashMap<String, WriteGuard>,
    credential_path: Option<PathBuf>,
    restore_attempt: Option<Instant>,
    restore_allowed: bool,
    restore_in_flight: bool,
    refresh_in_flight: bool,
    remembered: bool,
    remembered_platform: Option<String>,
    restore_failures: u32,
    last_token_refresh: Option<Instant>,
    last_keepalive_attempt: Option<Instant>,
    session_error: Option<String>,
}
static GATE: OnceLock<Mutex<Gateway>> = OnceLock::new();
static LAST_RIVEN: OnceLock<Mutex<Option<Instant>>> = OnceLock::new();
static CRED_IO_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static APP_HANDLE: OnceLock<tauri::AppHandle> = OnceLock::new();
static SESSION_STOP: OnceLock<Mutex<Option<mpsc::SyncSender<()>>>> = OnceLock::new();
static SESSION_EPOCH: AtomicU64 = AtomicU64::new(1);
static NEXT_WRITE_ID: AtomicU64 = AtomicU64::new(1);
const MAX_RESPONSE_BYTES: usize = 16 * 1024 * 1024;
fn invalidate_presence_on(epoch_counter: &AtomicU64, notify_presence: bool) {
    epoch_counter.fetch_add(1, Ordering::SeqCst);
    if notify_presence {
        crate::market_presence::invalidate();
    }
}
fn invalidate_presence() {
    invalidate_presence_on(&SESSION_EPOCH, true);
}
fn emit_session_changed() {
    if let Some(app) = APP_HANDLE.get() {
        let _ = app.emit("market-session-changed", ());
    }
}
pub(crate) fn app_handle() -> Option<&'static tauri::AppHandle> {
    APP_HANDLE.get()
}

fn segment(s: &str) -> Result<&str, String> {
    if s.is_empty()
        || s.len() > 100
        || !s
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err(crate::i18n_error::code("MARKET_SLUG_INVALID"));
    }
    Ok(s)
}
fn weapon_slug(s: &str) -> Result<&str, String> {
    if s.is_empty()
        || s.len() > 100
        || !s
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'(' | b')'))
    {
        return Err(crate::i18n_error::code("MARKET_SLUG_INVALID"));
    }
    Ok(s)
}
fn profile_slug(s: &str) -> Result<&str, String> {
    let trimmed = s.trim();
    if trimmed.is_empty()
        || trimmed.len() > 100
        || matches!(trimmed, "." | "..")
        || !trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
    {
        return Err(crate::i18n_error::code("MARKET_SLUG_INVALID"));
    }
    Ok(trimmed)
}
fn auctions_mine_path(profile: &Value) -> Result<String, String> {
    let slug = profile_slug(profile["slug"].as_str().ok_or_else(|| crate::i18n_error::code("MARKET_ACCOUNT_SLUG_MISSING"))?)?;
    Ok(format!("/v1/profile/{slug}/auctions"))
}
// Strict format validation for WFM riven attribute slugs so future game updates
// never break searches/auctions while still preventing path/query injection.
fn attribute_slug(s: &str) -> Result<&str, String> {
    if s.is_empty()
        || s.len() > 80
        || s.contains("..")
        || s.starts_with('/')
        || s.ends_with('/')
        || s.contains("//")
        || !s
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'_' | b'/' | b'-'))
    {
        return Err(crate::i18n_error::code("MARKET_RIVEN_ATTR_INVALID"));
    }
    Ok(s)
}
fn verification(profile: &Value) -> Option<bool> {
    profile.get("verification").and_then(Value::as_bool)
}
fn authorize_profile(profile: &Value, write: bool) -> Result<(), String> {
    if write {
        match verification(profile) {
            Some(true) => {}
            Some(false) => return Err(crate::i18n_error::code("MARKET_ACCOUNT_NOT_VERIFIED")),
            None => {
                return Err(
                    crate::i18n_error::code("MARKET_VERIFICATION_UNKNOWN")
                        .into(),
                )
            }
        }
    }
    Ok(())
}
fn reputation_partner(key: &str) -> Result<String, String> {
    let partner=key.trim().to_lowercase();
    if partner.is_empty() || partner.len()>64 || matches!(partner.as_str(),"."|"..") || !partner.bytes().all(|b|b.is_ascii_alphanumeric()||matches!(b,b'_'|b'-'|b'.')) {return Err(crate::i18n_error::code("MARKET_PARTNER_INVALID"));}
    Ok(partner)
}
fn route(action: &str, key: &str) -> Result<(&'static str, String, bool), String> {
    Ok(match action {
        "items" => ("GET", "/v2/items".into(), false),
        "book" => ("GET", format!("/v2/orders/item/{}", segment(key)?), false),
        "book_top" => ("GET", format!("/v2/orders/item/{}/top", segment(key)?), false),
        "mine" => ("GET", "/v2/orders/my".into(), true),
        // Same explicit reputation contract as AlecaFrame SendWFMReputation.
        // Legacy v1 availability is not asserted; HTTP failures remain visible.
        "review" => ("POST", format!("/v1/profile/{}/review", reputation_partner(key)?), true),
        "create" => ("POST", "/v2/order".into(), true),
        "update" => ("PATCH", format!("/v2/order/{}", segment(key)?), true),
        "update_group" => {
            if matches!(key, "all" | "ungrouped") {
                ("PATCH", format!("/v2/orders/group/{key}"), true)
            } else {
                return Err(crate::i18n_error::code("MARKET_GROUP_UNSUPPORTED"));
            }
        }
        "delete" => ("DELETE", format!("/v2/order/{}", segment(key)?), true),
        "close" => ("POST", format!("/v2/order/{}/close", segment(key)?), true),
        "auction" => (
            "GET",
            format!("/v1/auctions/entry/{}", segment(key)?),
            false,
        ),
        "auction_create" => ("POST", "/v1/auctions/create".into(), true),
        "auction_update" => ("PUT", format!("/v1/auctions/entry/{}", segment(key)?), true),
        "auction_close" => (
            "PUT",
            format!("/v1/auctions/entry/{}/close", segment(key)?),
            true,
        ),
        "auctions_mine" => ("GET", "".into(), true),
        "riven_attributes" => ("GET", "/v2/riven/attributes".into(), false),
        "riven_weapons" => ("GET", "/v2/riven/weapons".into(), false),
        "rivens" => ("GET", "/v1/auctions/search".into(), false),
        "ducats" => ("GET", "/v1/tools/ducats".into(), false),
        _ => return Err(crate::i18n_error::code("MARKET_ACTION_UNSUPPORTED")),
    })
}
fn book_top_path(key: &str, body: &Value) -> Result<(String, bool), String> {
    let slug = segment(key)?;
    if body.is_null() {
        return Ok((format!("/v2/orders/item/{slug}/top"), true));
    }
    let obj = body
        .as_object()
        .ok_or_else(|| crate::i18n_error::code("MARKET_ORDER_OBJECT_REQUIRED"))?;
    let mut params: Vec<String> = Vec::new();
    let mut is_base = true;
    for k in ["rank", "charges", "amberStars", "cyanStars", "subtype"] {
        let Some(v) = obj.get(k) else {
            continue;
        };
        if v.is_null() {
            continue;
        }
        if k == "subtype" {
            let Some(s) = v.as_str().filter(|s| {
                !s.is_empty()
                    && s.len() <= 40
                    && s.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
            }) else {
                return Err(crate::i18n_error::with_params(
                    "MARKET_ORDER_FIELD_INVALID",
                    json!({ "field": k }),
                ));
            };
            is_base = false;
            params.push(format!("subtype={s}"));
        } else {
            let Some(n) = v.as_u64().filter(|n| *n <= 100) else {
                return Err(crate::i18n_error::with_params(
                    "MARKET_ORDER_FIELD_INVALID",
                    json!({ "field": k }),
                ));
            };
            if (k == "charges" && n != 3) || (k != "charges" && n != 0) {
                is_base = false;
            }
            params.push(format!("{k}={n}"));
        }
    }
    for k in obj.keys() {
        if !matches!(
            k.as_str(),
            "rank" | "charges" | "amberStars" | "cyanStars" | "subtype"
        ) {
            return Err(crate::i18n_error::code("MARKET_ORDER_FIELD_UNKNOWN"));
        }
    }
    if params.is_empty() {
        Ok((format!("/v2/orders/item/{slug}/top"), is_base))
    } else {
        Ok((
            format!("/v2/orders/item/{slug}/top?{}", params.join("&")),
            is_base,
        ))
    }
}

fn validate(action: &str, body: &Value) -> Result<(), String> {
    if action=="review" {
        let o=body.as_object().ok_or_else(|| crate::i18n_error::code("MARKET_REVIEW_INVALID"))?;
        if o.len()!=2 || body["review_type"].as_u64()!=Some(1) || !body["text"].as_str().is_some_and(|text|text.chars().count()<=500 && !text.contains('\0')) {return Err(crate::i18n_error::code("MARKET_REVIEW_INVALID"));}
        return Ok(());
    }
    if action.starts_with("auction_") {
        return validate_auction(action, body);
    }
    if action == "update_group" {
        let o = body.as_object().ok_or_else(|| crate::i18n_error::code("MARKET_GROUP_UNSUPPORTED"))?;
        if o.len() != 1 || body.get("visible").and_then(Value::as_bool).is_none() {
            return Err(crate::i18n_error::code("MARKET_GROUP_ONLY_VISIBILITY"));
        }
        return Ok(());
    }
    if matches!(action, "create" | "update" | "close") {
        let o = body.as_object().ok_or_else(|| crate::i18n_error::code("MARKET_ORDER_OBJECT_REQUIRED"))?;
        for (k, v) in o {
            let max = match k.as_str() {
                "platinum" => 900000,
                "quantity" => 9999,
                "perTrade" => 6,
                "rank" | "charges" | "amberStars" | "cyanStars" => 100,
                _ => 0,
            };
            if max > 0
                && !v.as_u64().is_some_and(|n| {
                    n <= max
                        && (n > 0 || !matches!(k.as_str(), "platinum" | "quantity" | "perTrade"))
                })
            {
                return Err(crate::i18n_error::with_params("MARKET_ORDER_FIELD_INVALID", serde_json::json!({ "field": k })));
            }
            if k == "visible" && !v.is_boolean() {
                return Err(crate::i18n_error::with_params(
                    "MARKET_ORDER_FIELD_INVALID",
                    serde_json::json!({ "field": k }),
                ));
            }
            if k == "subtype"
                && !v.as_str().is_some_and(|s| {
                    !s.is_empty()
                        && s.len() <= 64
                        && s.bytes().all(|b| b.is_ascii_graphic() || b == b' ')
                })
            {
                return Err(crate::i18n_error::with_params(
                    "MARKET_ORDER_FIELD_INVALID",
                    serde_json::json!({ "field": k }),
                ));
            }
            if !matches!(
                k.as_str(),
                "itemId"
                    | "type"
                    | "platinum"
                    | "quantity"
                    | "visible"
                    | "perTrade"
                    | "rank"
                    | "charges"
                    | "subtype"
                    | "amberStars"
                    | "cyanStars"
            ) {
                return Err(crate::i18n_error::code("MARKET_ORDER_FIELD_UNKNOWN"));
            }
        }
        if action == "update" && o.is_empty() {
            return Err(crate::i18n_error::code("MARKET_ORDER_REQUIRED_FIELDS"));
        }
        if action == "create" {
            segment(body["itemId"].as_str().ok_or_else(|| crate::i18n_error::code("MARKET_ORDER_ITEM_ID_MISSING"))?)?;
            if !matches!(body["type"].as_str(), Some("sell" | "buy"))
                || body.get("platinum").is_none()
                || body.get("quantity").is_none()
            {
                return Err(crate::i18n_error::code("MARKET_ORDER_REQUIRED_FIELDS"));
            }
        }
        if action == "close" && (o.len() != 1 || body.get("quantity").is_none()) {
            return Err(crate::i18n_error::code("MARKET_CLOSE_QUANTITY_REQUIRED"));
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn login_failures_preserve_status_and_parse_server_errors() {
        for status in [400,401,403,422,429,500,503] {
            let error=validate_login_response(status,None).unwrap_err();
            assert!(error.contains(&status.to_string()));
            assert!(!error.contains("挂单"));
            assert!(!error.contains("连接会话"));
        }
        assert!(validate_login_response(200,None).is_err());
        assert!(validate_login_response(200,Some(&json!("bad"))).is_err());
        let error=validate_login_response(401,Some(&json!({"error":{"email":["Invalid credentials"]},"token":"SECRET_RESPONSE"}))).unwrap_err();
        assert!(error.contains("401"));
        assert!(error.contains("email: Invalid credentials"));
        assert!(!error.contains("SECRET_RESPONSE"));
        let error=validate_login_response(200,Some(&json!({"errors":[{"message":"Account suspended","code":"account_suspended","password":"SECRET_RESPONSE"}]}))).unwrap_err();
        assert!(error.contains("Account suspended"));
        assert!(error.contains("account_suspended"));
        assert!(!error.contains("SECRET_RESPONSE"));
        assert!(validate_login_response(200,Some(&json!({"errors":[]}))).is_ok());
        assert!(validate_login_response(200,Some(&json!({"error":false}))).is_ok());
        assert!(validate_login_response(403,Some(&json!({"message":"Verification required"}))).unwrap_err().contains("Verification required"));
        assert!(validate_login_response(400,Some(&json!({"error":"x".repeat(1000)}))).unwrap_err().chars().count()<400);
        assert!(validate_login_response(200,Some(&json!({"payload":{},"error":null}))).is_ok());
    }
    #[test]
    fn book_top_route_whitelists_variant_filters_and_rejects_injection() {
        assert_eq!(
            route("book_top", "primed_flow").unwrap(),
            ("GET", "/v2/orders/item/primed_flow/top".into(), false)
        );
        assert!(route("book_top", "../auth").is_err());
        let (p_base, is_base) = book_top_path("primed_flow", &json!({"rank": 0})).unwrap();
        assert_eq!(p_base, "/v2/orders/item/primed_flow/top?rank=0");
        assert!(is_base);
        let (p_max, is_max_base) =
            book_top_path("primed_flow", &json!({"rank": 10, "subtype": "crafted"})).unwrap();
        assert_eq!(
            p_max,
            "/v2/orders/item/primed_flow/top?rank=10&subtype=crafted"
        );
        assert!(!is_max_base);
        assert!(book_top_path("primed_flow", &json!({"rank": 999})).is_err());
        assert!(book_top_path("primed_flow", &json!({"subtype": "a&admin=1"})).is_err());
        assert!(book_top_path("primed_flow", &json!({"evil": 1})).is_err());
    }
    #[test]
    #[ignore = "explicit public network smoke"]
    fn public_smoke() {
        let a = request("items".into(), "".into(), "pc".into(), "".into(), json!({})).unwrap();
        assert!(a["data"].as_array().unwrap().len() > 100);
        let core=a["data"].as_array().unwrap().iter().find(|item|item["slug"]=="legendary_fusion_core").unwrap();
        assert_eq!(core["i18n"]["zh-hans"]["name"],"传说核心");
        assert_eq!(core["i18n"]["en"]["name"],"Legendary Fusion Core");
        let cached = request("items".into(), "".into(), "pc".into(), "".into(), json!({})).unwrap();
        assert_eq!(a, cached);
        // Exercise the order-book route used by relic and mastery price quotes.
        let book = request(
            "book".into(),
            "braton_prime_set".into(),
            "pc".into(),
            "".into(),
            json!({}),
        ).unwrap();
        let orders = book["data"].as_array().expect("v2 order list");
        assert!(!orders.is_empty(), "active reference item should have orders");
        assert!(orders.iter().any(|o| {
            o["platinum"].as_u64().is_some_and(|n| n > 0)
                && o["quantity"].as_u64().is_some_and(|n| n > 0)
                && matches!(o["type"].as_str(), Some("buy" | "sell"))
                && o["user"]["status"].is_string()
        }), "orders must expose the fields used by price filtering");
        let r = request(
            "rivens".into(),
            "torid".into(),
            "pc".into(),
            "".into(),
            json!({}),
        )
        .unwrap();
        assert!(r["data"].is_array());
        // The dictionary refresh button consumes v2 slugs, names, and type/unit metadata.
        // Verify this separately from the legacy v1 auction search response above.
        let weapons = request("riven_weapons".into(), "".into(), "pc".into(), "".into(), json!({})).unwrap();
        let weapons = weapons["data"].as_array().expect("v2 riven weapons array");
        assert!(weapons.len() > 100);
        let torid = weapons.iter().find(|w| w["slug"] == "torid").expect("Torid dictionary entry");
        assert!(torid["i18n"]["en"]["name"].as_str().is_some_and(|s| !s.is_empty()));
        assert!(torid["rivenType"].as_str().is_some_and(|s| !s.is_empty()));
        let attributes = request("riven_attributes".into(), "".into(), "pc".into(), "".into(), json!({})).unwrap();
        let attributes = attributes["data"].as_array().expect("v2 riven attributes array");
        assert!(attributes.len() > 10);
        let multishot = attributes.iter().find(|a| a["slug"] == "multishot").expect("Multishot dictionary entry");
        assert!(multishot["i18n"]["en"]["name"].as_str().is_some_and(|s| !s.is_empty()));
        assert!(multishot["unit"].is_string(), "attribute unit required for correct display");
    }
    #[test]
    fn restricted_routes() {
        assert!(route("book", "../auth").is_err());
        assert!(route("login", "").is_err());
        assert_eq!(route("close", "abc").unwrap().1, "/v2/order/abc/close");
    }
    #[test]
    fn order_validation() {
        assert!(validate(
            "create",
            &json!({"itemId":"abc","type":"sell","platinum":0,"quantity":1})
        )
        .is_err());
        assert!(validate("close", &json!({"quantity":1})).is_ok());
        assert!(validate(
            "create",
            &json!({"itemId":"abc","type":"sell","platinum":12,"quantity":1})
        )
        .is_ok());
    }
}
// Plaintext account secrets stay in Rust; remembered sessions use user-bound DPAPI.
struct Session {
    token: String,
    platform: String,
    profile: Value,
}
static MARKET_CLIENT_CACHE: OnceLock<Mutex<Option<(String, reqwest::blocking::Client)>>> =
    OnceLock::new();

fn market_http_client(fallback: &reqwest::blocking::Client) -> reqwest::blocking::Client {
    let cache = MARKET_CLIENT_CACHE.get_or_init(|| Mutex::new(None));
    crate::assistant_proxy::cached_system_blocking_client(cache, |builder| {
        builder
            .timeout(Duration::from_secs(25))
            .redirect(reqwest::redirect::Policy::none())
            .user_agent("MyFrame/0.5.0 (desktop companion)")
    })
    .unwrap_or_else(|_| fallback.clone())
}

fn new_gateway()->Gateway {
    Gateway {
            client: reqwest::blocking::Client::builder()
                .timeout(Duration::from_secs(25))
                .redirect(reqwest::redirect::Policy::none())
                .user_agent("MyFrame/0.5.0 (desktop companion)")
                .build()
                .expect("HTTP client"),
            cache: HashMap::new(),
            verified_orders: None,
            session: None,
            writes: HashMap::new(),
            credential_path: None,
            restore_attempt: None,
            restore_allowed: true,
            restore_in_flight: false,
            refresh_in_flight: false,
            remembered: false,
            remembered_platform: None,
            restore_failures: 0,
            last_token_refresh: None,
            last_keepalive_attempt: None,
            session_error: None,
        }
}
fn gate() -> &'static Mutex<Gateway> {GATE.get_or_init(||Mutex::new(new_gateway()))}
fn platform_check(p: &str) -> Result<(), String> {
    if ["pc", "ps4", "xbox", "switch", "mobile"].contains(&p) {
        Ok(())
    } else {
        Err(crate::i18n_error::code("MARKET_PLATFORM_UNSUPPORTED"))
    }
}
fn token_check(t: &str) -> Result<String, String> {
    let trimmed = t.trim();
    if trimmed.eq_ignore_ascii_case("jwt") || trimmed.eq_ignore_ascii_case("bearer") {
        return Err(crate::i18n_error::code("MARKET_TOKEN_INVALID"));
    }
    let stripped = if trimmed.get(..4).is_some_and(|prefix| prefix.eq_ignore_ascii_case("jwt ")) {
        &trimmed[4..]
    } else if trimmed.get(..7).is_some_and(|prefix| prefix.eq_ignore_ascii_case("bearer ")) {
        &trimmed[7..]
    } else {
        trimmed
    }
    .trim();
    if stripped.is_empty() || stripped.len() > 8192 || !stripped.bytes().all(|b| b.is_ascii_graphic()) {
        Err(crate::i18n_error::code("MARKET_TOKEN_INVALID"))
    } else {
        Ok(stripped.into())
    }
}
fn extract_rotated_token(headers: &reqwest::header::HeaderMap) -> Option<String> {
    headers
        .get(reqwest::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|raw| token_check(raw).ok())
}
pub(super) struct PresenceCredential { pub account_id: String, pub platform: String, pub token: String, pub epoch: u64 }
pub(super) fn presence_credential(account: &str, platform: &str, write: bool) -> Result<PresenceCredential, String> {
    let g = gate().lock().map_err(|_| crate::i18n_error::code("MARKET_GATE_LOCK_FAILED"))?;
    let s = g.session.as_ref().ok_or_else(|| crate::i18n_error::code("MARKET_LOGIN_REQUIRED"))?;
    authorize_context(&s.profile, &s.platform, account, platform)?;
    authorize_profile(&s.profile, write)?;
    Ok(PresenceCredential { account_id: account.into(), platform: platform.into(), token: s.token.clone(), epoch: SESSION_EPOCH.load(std::sync::atomic::Ordering::SeqCst) })
}
pub(super) fn presence_epoch_current(epoch: u64) -> bool { SESSION_EPOCH.load(std::sync::atomic::Ordering::SeqCst) == epoch }
fn session_account_id(profile: &Value) -> Option<&str> {
    ["id", "_id", "slug"].iter().find_map(|key| profile.get(*key).and_then(Value::as_str).filter(|id| !id.trim().is_empty()))
}
fn authorize_context(profile: &Value, actual_platform: &str, expected_account: &str, expected_platform: &str) -> Result<(), String> {
    if expected_account.is_empty() || session_account_id(profile) != Some(expected_account) || actual_platform != expected_platform {
        return Err(crate::i18n_error::code("MARKET_ACCOUNT_CHANGED"));
    }
    Ok(())
}
fn session_view(s: Option<&Session>) -> Value {
    match s {
        Some(s) => {
            json!({"connected":true,"accountId":session_account_id(&s.profile),"sessionGeneration":SESSION_EPOCH.load(std::sync::atomic::Ordering::SeqCst),"ingameName":s.profile["ingameName"],"verified":verification(&s.profile),"verificationReason":if verification(&s.profile).is_none(){Some(crate::i18n_error::code("MARKET_VERIFICATION_UNKNOWN"))}else{None},"platform":s.platform})
        }
        None => json!({"connected":false}),
    }
}
fn wait_riven_cooldown() -> Result<(), String> {
    let lock = LAST_RIVEN.get_or_init(|| Mutex::new(None));
    let mut last = lock.lock().map_err(|_| crate::i18n_error::code("MARKET_GATE_LOCK_FAILED"))?;
    let d = Duration::from_millis(6100);
    if let Some(at) = *last {
        let elapsed = at.elapsed();
        if elapsed < d {
            std::thread::sleep(d - elapsed);
        }
    }
    *last = Some(Instant::now());
    Ok(())
}
fn pace(riven: bool) -> Result<(), String> {
    pace_with_priority(riven, false)
}
fn pace_with_priority(riven: bool, bulk: bool) -> Result<(), String> {
    if riven {
        wait_riven_cooldown()?;
    }
    if bulk {
        crate::wm_rate::wait_bulk()
    } else {
        crate::wm_rate::wait_interactive()
    }
}
fn cache_ttl(key: &str) -> Duration {
    Duration::from_secs(if key.ends_with("/v2/items") {
        3600
    } else if key.ends_with("/v1/tools/ducats") {
        600
    } else {
        60
    })
}
fn insert_cache(cache: &mut HashMap<String, (Instant, Value)>, key: String, value: Value) {
    let now = Instant::now();
    if cache.len() >= 100 && !cache.contains_key(&key) {
        cache.retain(|k, (at, _)| now.saturating_duration_since(*at) < cache_ttl(k));
        while cache.len() >= 100 {
            let victim = cache
                .iter()
                .filter(|(k, _)| !k.ends_with("/v2/items"))
                .min_by_key(|(_, (at, _))| *at)
                .map(|(k, _)| k.clone())
                .or_else(|| {
                    cache
                        .iter()
                        .min_by_key(|(_, (at, _))| *at)
                        .map(|(k, _)| k.clone())
                });
            let Some(k) = victim else {
                break;
            };
            cache.remove(&k);
        }
    }
    cache.insert(key, (now, value));
}
fn retry_after_seconds(headers: &reqwest::header::HeaderMap) -> u64 {
    headers
        .get(reqwest::header::RETRY_AFTER)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<u64>().ok())
        .map(|s| s.clamp(1, 3600))
        .unwrap_or(10)
}
fn clear_opposite_group_write(
    writes: &mut HashMap<String, WriteGuard>,
    key: &str,
    platform: &str,
    body: &Value,
) {
    if let Some(vis) = body.get("visible").and_then(Value::as_bool) {
        let opposite = format!("update_group:{key}:{platform}:{}", json!({"visible": !vis}));
        if writes.get(&opposite).is_some_and(|w| !w.in_flight) {
            writes.remove(&opposite);
        }
    }
}
fn should_release_write_fingerprint(status: u16, result: &Result<Value, String>) -> bool {
    result.is_ok()
        || definite_rejection(status)
        || result
            .as_ref()
            .err()
            .is_some_and(|e| e.starts_with("ERR::MARKET_BUSINESS_REJECTED"))
}
fn is_platform_order_book_cache_key(key: &str, platform: &str) -> bool {
    let Some(rest) = key.strip_prefix(platform) else {
        return false;
    };
    rest.starts_with("/v2/orders/item/")
        || rest
            .strip_prefix(":cp=1:")
            .or_else(|| rest.strip_prefix(":cp=0:"))
            .is_some_and(|p| p.starts_with("/v2/orders/item/"))
}
fn evict_platform_order_book_cache(cache: &mut HashMap<String, (Instant, Value)>, platform: &str) {
    cache.retain(|k, _| !is_platform_order_book_cache_key(k, platform));
}
fn definite_rejection(status:u16)->bool {matches!(status,400|401|403|404|405|409|410|413|415|422|429)}
fn error_codes(body:&Value)->Vec<String>{
    fn code(value:&Value)->Option<String>{let s=value.as_str()?;
        ((s.starts_with("app.errors.")||s.starts_with("app.field."))&&s.len()<=120&&s.bytes().all(|b|b.is_ascii_alphanumeric()||matches!(b,b'.'|b'_'|b'-'))).then(||s.to_string())}
    let error=body.get("error").or_else(||body.get("errors")).unwrap_or(&Value::Null);
    let mut codes=Vec::new();if let Some(v)=code(error){codes.push(v);}
    if let Some(request)=error.get("request") {if let Some(v)=code(request){codes.push(v);}if let Some(rows)=request.as_array(){codes.extend(rows.iter().filter_map(code));}}
    if let Some(inputs)=error.get("inputs").and_then(Value::as_object){
        for (field,value) in inputs {if ["itemId","type","platinum","quantity","visible","perTrade","rank","charges","subtype","amberStars","cyanStars"].contains(&field.as_str()) {if let Some(value)=code(value){codes.push(format!("{field}: {value}"));}}}
    }
    codes.sort();codes.dedup();codes.truncate(8);codes
}
#[derive(Debug)]
enum ProfileFetchError {
    Expired(String),
    Transient(String),
}
impl ProfileFetchError {
    fn into_message(self) -> String {
        match self {
            Self::Expired(msg) | Self::Transient(msg) => msg,
        }
    }
}
fn is_html_response(r: &reqwest::blocking::Response) -> bool {
    r.headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|s| s.to_ascii_lowercase().contains("text/html"))
}
fn http_error(status:u16,body:&Value,html:bool)->String{
    if status == 401 && html {
        return crate::i18n_error::with_params("MARKET_HTTP_WAF_BLOCKED", json!({"status": status}));
    }
    let codes=error_codes(body);let lower=codes.join(" ").to_ascii_lowercase();
    let code_name=if lower.contains("notverified")||lower.contains("unverified") {"MARKET_HTTP_NOT_VERIFIED"}
    else if lower.contains("banned") {"MARKET_HTTP_BANNED"}
    else if lower.contains("orderlimit") {"MARKET_HTTP_ORDER_LIMIT"}
    else if lower.contains("alreadyexists") {"MARKET_HTTP_ALREADY_EXISTS"}
    else if status==403&&html {"MARKET_HTTP_WAF_BLOCKED"}
    else {match status {
        400|422=>"MARKET_HTTP_INVALID_FIELDS",
        401=>"MARKET_HTTP_SESSION_EXPIRED",
        403=>"MARKET_HTTP_FORBIDDEN",
        409=>"MARKET_HTTP_CONFLICT",
        429=>"MARKET_HTTP_RATE_LIMITED",
        _=>"MARKET_HTTP_FAILED",
    }};
    let detail=if codes.is_empty(){String::new()}else{format!(" [{}]",codes.join("; "))};
    crate::i18n_error::with_params(code_name, json!({"status": status, "detail": detail}))
}
fn read_bounded_json_reader(
    reader: impl std::io::Read,
    content_length: Option<u64>,
) -> Result<Value, String> {
    use std::io::Read;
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
    serde_json::from_slice(&bytes).map_err(|_| crate::i18n_error::code("MARKET_RESPONSE_INVALID_JSON"))
}
fn read_bounded_json(r: reqwest::blocking::Response) -> Result<Value, String> {
    let content_length = r.content_length();
    read_bounded_json_reader(r, content_length)
}
fn response(r: reqwest::blocking::Response) -> Result<Value, String> {
    let status = r.status();
    if status == reqwest::StatusCode::NO_CONTENT {
        return Ok(Value::Null);
    }
    let html = is_html_response(&r);
    let body = read_bounded_json(r);
    if !status.is_success() {
        return Err(http_error(status.as_u16(), &body.unwrap_or(Value::Null), html));
    }
    let v = body?;
    if v.get("error").is_some_and(login_has_error)
        || v.get("errors").is_some_and(login_has_error)
    {
        let codes = error_codes(&v);
        let detail = if codes.is_empty() {
            String::new()
        } else {
            format!(" [{}]", codes.join("; "))
        };
        return Err(crate::i18n_error::with_detail("MARKET_BUSINESS_REJECTED", detail));
    }
    Ok(v)
}
fn cred_io_lock() -> std::sync::MutexGuard<'static, ()> {
    CRED_IO_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}
fn stage_rotated_token(
    g: &mut Gateway,
    new_token: String,
) -> Option<(PathBuf, crate::market_credentials::SavedSession)> {
    g.last_token_refresh = Some(Instant::now());
    let rotated_platform = match g.session.as_mut() {
        Some(session) if session.token != new_token => {
            session.token = new_token.clone();
            Some(session.platform.clone())
        }
        _ => None,
    };
    if let Some(platform) = rotated_platform {
        if g.remembered {
            if let Some(path) = g.credential_path.clone() {
                return Some((
                    path,
                    crate::market_credentials::SavedSession {
                        token: new_token,
                        platform,
                    },
                ));
            }
        }
    }
    None
}
#[cfg(test)]
fn apply_rotated_token(g: &mut Gateway, new_token: String) {
    if let Some((path, saved)) = stage_rotated_token(g, new_token) {
        match crate::market_credentials::save(&path, &saved) {
            Ok(()) => g.session_error = None,
            Err(error) => g.session_error = Some(error),
        }
    }
}
fn persist_rotated_token_outside_gate_on(
    target_gate: &Mutex<Gateway>,
    epoch_counter: &AtomicU64,
    session_epoch: u64,
) {
    let _io = cred_io_lock();
    let pending = {
        let Ok(g) = target_gate.lock() else {
            return;
        };
        if epoch_counter.load(Ordering::SeqCst) != session_epoch || !g.remembered {
            None
        } else if let (Some(path), Some(session)) =
            (g.credential_path.as_ref(), g.session.as_ref())
        {
            Some((
                path.clone(),
                crate::market_credentials::SavedSession {
                    token: session.token.clone(),
                    platform: session.platform.clone(),
                },
            ))
        } else {
            None
        }
    };
    let Some((path, saved)) = pending else {
        return;
    };
    let outcome = crate::market_credentials::save(&path, &saved);
    if let Ok(mut g) = target_gate.lock() {
        if epoch_counter.load(Ordering::SeqCst) == session_epoch {
            match outcome {
                Ok(()) => g.session_error = None,
                Err(error) => g.session_error = Some(error),
            }
        }
    }
}
fn persist_rotated_token_outside_gate(session_epoch: u64) {
    persist_rotated_token_outside_gate_on(gate(), &SESSION_EPOCH, session_epoch);
}
fn clear_expired_credentials_outside_gate_on(
    target_gate: &Mutex<Gateway>,
    epoch_counter: &AtomicU64,
    expected_epoch: Option<u64>,
    path: PathBuf,
) {
    let _io = cred_io_lock();
    let should_clear = target_gate
        .lock()
        .map(|g| {
            g.session.is_none()
                && !g.remembered
                && expected_epoch.is_none_or(|e| epoch_counter.load(Ordering::SeqCst) == e)
        })
        .unwrap_or(false);
    if !should_clear {
        return;
    }
    if let Err(error) = crate::market_credentials::clear(&path) {
        if let Ok(mut g) = target_gate.lock() {
            if g.session.is_none()
                && !g.remembered
                && expected_epoch.is_none_or(|e| epoch_counter.load(Ordering::SeqCst) == e)
            {
                g.session_error = Some(error);
            }
        }
    }
}
fn clear_expired_credentials_outside_gate(path: PathBuf) {
    clear_expired_credentials_outside_gate_on(gate(), &SESSION_EPOCH, None, path);
}
#[cfg(test)]
fn handle_market_response_with(
    g: &mut Gateway,
    auth: bool,
    is_v2: bool,
    write: bool,
    fingerprint: &str,
    r: reqwest::blocking::Response,
    mut probe: impl FnMut(&mut Gateway, &str, &str) -> Result<(Value, Option<String>), ProfileFetchError>,
) -> Result<Value, String> {
    let status = r.status().as_u16();
    let html = is_html_response(&r);
    let rotated = if auth && (200..300).contains(&status) {
        extract_rotated_token(r.headers())
    } else {
        None
    };
    let retry_after = (status == 429).then(|| retry_after_seconds(r.headers()));
    let result = response(r);
    if let Some(seconds) = retry_after {
        crate::wm_rate::backoff(seconds);
    }
    if result.is_ok() {
        if let Some(new_token) = rotated {
            apply_rotated_token(g, new_token);
        }
    } else if status == 401 && auth && !html {
        if is_v2 {
            expire_session(g);
        } else if let Some((token, platform, expected)) = g.session.as_ref().map(|s| {
            (
                s.token.clone(),
                s.platform.clone(),
                session_account_id(&s.profile).map(str::to_string),
            )
        }) {
            match probe(g, &token, &platform) {
                Ok((profile, probe_rotated)) => {
                    if session_account_id(&profile).map(str::to_string) == expected {
                        if let Some(session) = g.session.as_mut() {
                            session.profile = profile;
                        }
                        g.last_token_refresh = Some(Instant::now());
                        if let Some(new_token) = probe_rotated {
                            apply_rotated_token(g, new_token);
                        }
                    }
                }
                Err(ProfileFetchError::Expired(_)) => expire_session(g),
                Err(ProfileFetchError::Transient(_)) => {}
            }
        }
    }
    if write && should_release_write_fingerprint(status, &result) {
        g.writes.remove(fingerprint);
    }
    result
}
#[cfg(test)]
fn handle_market_response(
    g: &mut Gateway,
    auth: bool,
    is_v2: bool,
    write: bool,
    fingerprint: &str,
    r: reqwest::blocking::Response,
) -> Result<Value, String> {
    handle_market_response_with(g, auth, is_v2, write, fingerprint, r, fetch_profile)
}
fn expire_session_memory_on(
    g: &mut Gateway,
    epoch_counter: &AtomicU64,
    notify_presence: bool,
) -> Option<PathBuf> {
    invalidate_presence_on(epoch_counter, notify_presence);
    g.session = None;
    g.cache.clear();
    g.verified_orders = None;
    g.writes.clear();
    g.remembered = false;
    g.remembered_platform = None;
    g.restore_allowed = false;
    g.restore_failures = 0;
    g.last_token_refresh = None;
    g.last_keepalive_attempt = None;
    g.restore_attempt = Some(Instant::now());
    g.session_error = Some(crate::i18n_error::code("MARKET_SESSION_EXPIRED"));
    g.credential_path.clone()
}
fn expire_session_memory(g: &mut Gateway) -> Option<PathBuf> {
    expire_session_memory_on(g, &SESSION_EPOCH, true)
}
fn expire_session_for_epoch_on(
    target_gate: &Mutex<Gateway>,
    epoch_counter: &AtomicU64,
    notify_presence: bool,
    epoch: u64,
) -> bool {
    let clear_path = {
        let Ok(mut g) = target_gate.lock() else {
            return false;
        };
        if epoch_counter.load(Ordering::SeqCst) != epoch
            || (g.session.is_none() && !g.remembered)
        {
            return false;
        }
        expire_session_memory_on(&mut g, epoch_counter, notify_presence)
    };
    if let Some(path) = clear_path {
        clear_expired_credentials_outside_gate_on(target_gate, epoch_counter, None, path);
    }
    true
}
pub(crate) fn expire_session_for_epoch(epoch: u64) {
    if expire_session_for_epoch_on(gate(), &SESSION_EPOCH, true, epoch) {
        emit_session_changed();
    }
}
#[cfg(test)]
fn expire_session(g: &mut Gateway) {
    if let Some(path) = expire_session_memory(g) {
        if let Err(error) = crate::market_credentials::clear(&path) {
            g.session_error = Some(error);
        }
    }
}
fn format_profile_trace_error(error: String, trace_id: &str) -> String {
    crate::i18n_error::with_params(
        "MARKET_LOGIN_WITH_TRACE",
        json!({ "detail": error, "traceId": trace_id }),
    )
}
fn fetch_profile_with_client(
    client: &reqwest::blocking::Client,
    token: &str,
    platform: &str,
) -> Result<(Value, Option<String>), ProfileFetchError> {
    pace(false).map_err(ProfileFetchError::Transient)?;
    let mut trace = crate::diagnostics::RequestTrace::begin("session_validate", platform, true, None, &Value::Null);
    let r = client
        .get("https://api.warframe.market/v2/me")
        .bearer_auth(token)
        .header("Accept", "application/json")
        .header("Language", "en")
        .header("Platform", platform)
        .send()
        .map_err(|e| {
            trace.network(&e);
            ProfileFetchError::Transient(crate::i18n_error::with_params("MARKET_PROFILE_CONNECT_FAILED", json!({"traceId": trace.id()})))
        })?;
    let status = r.status().as_u16();
    if status == 429 {
        crate::wm_rate::backoff(retry_after_seconds(r.headers()));
    }
    let html = is_html_response(&r);
    let rotated = if (200..300).contains(&status) {
        extract_rotated_token(r.headers())
    } else {
        None
    };
    let result = response(r);
    trace.response(status, html, &result);
    let v = match result {
        Ok(v) => v,
        Err(e) => {
            let formatted = format_profile_trace_error(e, &trace.id());
            return Err(if status == 401 && !html {
                ProfileFetchError::Expired(formatted)
            } else {
                ProfileFetchError::Transient(formatted)
            });
        }
    };
    let profile = v
        .get("data")
        .cloned()
        .ok_or_else(|| ProfileFetchError::Transient(crate::i18n_error::code("MARKET_PROFILE_SCHEMA_CHANGED")))?;
    if profile["slug"].as_str().is_none() {
        return Err(ProfileFetchError::Transient(crate::i18n_error::code("MARKET_PROFILE_NAME_MISSING")));
    }
    Ok((profile, rotated))
}
#[cfg(test)]
fn fetch_profile(g: &mut Gateway, token: &str, platform: &str) -> Result<(Value, Option<String>), ProfileFetchError> {
    fetch_profile_with_client(&g.client, token, platform)
}
pub(crate) fn diagnostic_state()->Value {
    match gate().lock(){Ok(g)=>json!({"connected":g.session.is_some(),"verified":g.session.as_ref().and_then(|s|verification(&s.profile)),"platform":g.session.as_ref().map(|s|s.platform.as_str()),"remembered":g.remembered,"hasSessionError":g.session_error.is_some()}),Err(_)=>json!({"unavailable":true})}
}
fn session_status(g: &Gateway) -> Value {
    let mut view = session_view(g.session.as_ref());
    view["remembered"] = json!(g.remembered);
    view["restoring"] = json!(g.restore_in_flight);
    view["sessionError"] = json!(g.session_error);
    if g.session.is_none() && g.remembered {
        if let Some(platform) = &g.remembered_platform {
            view["platform"] = json!(platform);
        }
    }
    view
}
#[cfg(test)]
fn remember_session(g: &mut Gateway, path: PathBuf, remember: bool) {
    g.credential_path = Some(path.clone());
    g.restore_attempt = Some(Instant::now());
    g.restore_failures = 0;
    g.last_token_refresh = Some(Instant::now());
    g.last_keepalive_attempt = None;
    let (result, platform) = if remember {
        let session = g.session.as_ref().expect("validated login");
        (
            crate::market_credentials::save(
                &path,
                &crate::market_credentials::SavedSession {
                    token: session.token.clone(),
                    platform: session.platform.clone(),
                },
            ),
            Some(session.platform.clone()),
        )
    } else {
        (crate::market_credentials::clear(&path), None)
    };
    g.remembered = remember && result.is_ok();
    g.remembered_platform = if g.remembered { platform } else { None };
    g.restore_allowed = g.remembered;
    g.session_error = match result {
        Ok(()) => None,
        Err(error) => Some(match crate::market_credentials::clear(&path) {
            Ok(()) => error,
            Err(clear_error) => format!("{error}；{clear_error}"),
        }),
    };
}
#[cfg(test)]
fn restore_session_with(
    g: &mut Gateway,
    path: Option<PathBuf>,
    mut connect: impl FnMut(&mut Gateway, String, String) -> Result<Value, ProfileFetchError>,
) {
    if let Some(path) = path {
        g.credential_path = Some(path);
    }
    if !g.restore_allowed
        || g.session.is_some()
        || g.restore_attempt.is_some_and(|at| at.elapsed() < Duration::from_secs(30))
    {
        return;
    }
    let Some(path) = g.credential_path.clone() else {
        return;
    };
    g.restore_attempt = Some(Instant::now());
    match crate::market_credentials::load(&path) {
        Ok(Some(saved)) => {
            let original_token = saved.token.clone();
            let saved_platform = saved.platform.clone();
            g.remembered = true;
            g.remembered_platform = Some(saved_platform.clone());
            match connect(g, saved.token, saved.platform) {
                Ok(_) => {
                    g.session_error = None;
                    g.restore_failures = 0;
                    g.last_token_refresh = Some(Instant::now());
                    if let Some(s) = g.session.as_ref().filter(|s| s.token != original_token) {
                        if let Err(err) = crate::market_credentials::save(
                            &path,
                            &crate::market_credentials::SavedSession {
                                token: s.token.clone(),
                                platform: s.platform.clone(),
                            },
                        ) {
                            g.session_error = Some(err);
                        }
                    }
                }
                Err(ProfileFetchError::Expired(_)) => {
                    g.remembered = false;
                    g.remembered_platform = None;
                    g.restore_allowed = false;
                    g.restore_failures = 0;
                    g.session_error = Some(match crate::market_credentials::clear(&path) {
                        Ok(()) => crate::i18n_error::code("MARKET_SAVED_SESSION_EXPIRED"),
                        Err(e) => e,
                    });
                }
                Err(ProfileFetchError::Transient(error)) => {
                    g.remembered = true;
                    g.restore_allowed = true;
                    g.restore_failures = g.restore_failures.saturating_add(1);
                    g.session_error = Some(crate::i18n_error::with_detail(
                        "MARKET_SESSION_RESTORE_FAILED",
                        error,
                    ));
                }
            }
        }
        Ok(None) => {
            g.remembered = false;
            g.remembered_platform = None;
            g.restore_failures = 0;
            g.session_error = None;
        }
        Err(error) => {
            g.remembered = false;
            g.remembered_platform = None;
            g.restore_failures = 0;
            g.session_error = Some(error);
        }
    }
}
enum InFlightFlag<'a> {
    Restore(&'a Mutex<Gateway>),
    Refresh(&'a Mutex<Gateway>),
}
impl Drop for InFlightFlag<'_> {
    fn drop(&mut self) {
        match self {
            Self::Restore(target_gate) => {
                if let Ok(mut g) = target_gate.lock() {
                    g.restore_in_flight = false;
                }
            }
            Self::Refresh(target_gate) => {
                if let Ok(mut g) = target_gate.lock() {
                    g.refresh_in_flight = false;
                }
            }
        }
    }
}
fn restore_session_with_gate(
    target_gate: &Mutex<Gateway>,
    epoch_counter: &AtomicU64,
    notify_presence: bool,
    path: Option<PathBuf>,
    bypass_cooldown: bool,
    fetch: impl FnOnce(&reqwest::blocking::Client, &str, &str) -> Result<(Value, Option<String>), ProfileFetchError>,
) {
    let snapshot = {
        let Ok(mut g) = target_gate.lock() else {
            return;
        };
        if let Some(path) = path {
            g.credential_path = Some(path);
        }
        if !g.restore_allowed
            || g.session.is_some()
            || g.restore_in_flight
            || (!bypass_cooldown
                && g.restore_attempt
                    .is_some_and(|at| at.elapsed() < restore_backoff(g.restore_failures)))
        {
            return;
        }
        let Some(cred_path) = g.credential_path.clone() else {
            return;
        };
        g.restore_in_flight = true;
        g.restore_attempt = Some(Instant::now());
        (
            g.client.clone(),
            cred_path,
            epoch_counter.load(Ordering::SeqCst),
        )
    };
    let (fallback_client, cred_path, expected_epoch) = snapshot;
    let client = market_http_client(&fallback_client);
    let in_flight = InFlightFlag::Restore(target_gate);

    let loaded = {
        let _io = cred_io_lock();
        crate::market_credentials::load(&cred_path)
    };
    let saved = match loaded {
        Ok(Some(saved)) => {
            if let Ok(mut g) = target_gate.lock() {
                if epoch_counter.load(Ordering::SeqCst) == expected_epoch {
                    g.remembered = true;
                    g.remembered_platform = Some(saved.platform.clone());
                }
            }
            saved
        }
        Ok(None) => {
            if let Ok(mut g) = target_gate.lock() {
                g.restore_in_flight = false;
                std::mem::forget(in_flight);
                if epoch_counter.load(Ordering::SeqCst) == expected_epoch {
                    g.remembered = false;
                    g.remembered_platform = None;
                    g.restore_failures = 0;
                    g.session_error = None;
                }
            }
            return;
        }
        Err(error) => {
            if let Ok(mut g) = target_gate.lock() {
                g.restore_in_flight = false;
                std::mem::forget(in_flight);
                if epoch_counter.load(Ordering::SeqCst) == expected_epoch {
                    g.remembered = false;
                    g.remembered_platform = None;
                    g.restore_failures = 0;
                    g.session_error = Some(error);
                }
            }
            return;
        }
    };

    let original_token = saved.token.clone();
    let saved_platform = saved.platform.clone();
    let fetch_outcome = match platform_check(&saved_platform)
        .and_then(|()| token_check(&original_token))
    {
        Ok(validated_token) => fetch(&client, &validated_token, &saved_platform),
        Err(msg) => Err(ProfileFetchError::Expired(msg)),
    };

    enum RestoreFollowUp {
        None,
        PersistRotated(u64),
        ClearExpired(PathBuf),
    }

    let follow_up = {
        let Ok(mut g) = target_gate.lock() else {
            return;
        };
        g.restore_in_flight = false;
        std::mem::forget(in_flight);
        if epoch_counter.load(Ordering::SeqCst) != expected_epoch
            || g.session.is_some()
            || !g.restore_allowed
        {
            return;
        }
        match fetch_outcome {
            Ok((profile, rotated)) => {
                let token_changed = rotated
                    .as_ref()
                    .is_some_and(|new_token| new_token != &original_token);
                let final_token = rotated.unwrap_or(original_token);
                invalidate_presence_on(epoch_counter, notify_presence);
                let new_epoch = epoch_counter.load(Ordering::SeqCst);
                g.session = Some(Session {
                    token: final_token,
                    platform: saved_platform.clone(),
                    profile,
                });
                g.cache.clear();
                g.verified_orders = None;
                g.remembered = true;
                g.remembered_platform = Some(saved_platform);
                g.session_error = None;
                g.restore_failures = 0;
                g.last_token_refresh = Some(Instant::now());
                if token_changed {
                    RestoreFollowUp::PersistRotated(new_epoch)
                } else {
                    RestoreFollowUp::None
                }
            }
            Err(ProfileFetchError::Expired(_)) => {
                g.remembered = false;
                g.remembered_platform = None;
                g.restore_allowed = false;
                g.restore_failures = 0;
                g.session_error = Some(crate::i18n_error::code("MARKET_SAVED_SESSION_EXPIRED"));
                RestoreFollowUp::ClearExpired(cred_path)
            }
            Err(ProfileFetchError::Transient(error)) => {
                g.remembered = true;
                g.remembered_platform = Some(saved_platform);
                g.restore_allowed = true;
                g.restore_failures = g.restore_failures.saturating_add(1);
                g.session_error = Some(crate::i18n_error::with_detail(
                    "MARKET_SESSION_RESTORE_FAILED",
                    error,
                ));
                RestoreFollowUp::None
            }
        }
    };

    match follow_up {
        RestoreFollowUp::None => {}
        RestoreFollowUp::PersistRotated(new_epoch) => {
            persist_rotated_token_outside_gate_on(target_gate, epoch_counter, new_epoch);
        }
        RestoreFollowUp::ClearExpired(path) => {
            clear_expired_credentials_outside_gate_on(
                target_gate,
                epoch_counter,
                Some(expected_epoch),
                path,
            );
        }
    }
}
fn restore_session_outside_gate(path: Option<PathBuf>, bypass_cooldown: bool) {
    restore_session_with_gate(
        gate(),
        &SESSION_EPOCH,
        true,
        path,
        bypass_cooldown,
        fetch_profile_with_client,
    );
}
// Do not rely on the installer or a UI unmount to flush a remembered login.
// Opted-out sessions remain memory-only; never create a second credential copy.
fn prepare_session_update(g:&Gateway,path:&std::path::Path)->Result<(),String>{
    if !g.remembered { return Ok(()); }
    if let Some(session)=&g.session {
        crate::market_credentials::save(path,&crate::market_credentials::SavedSession{
            token:session.token.clone(),platform:session.platform.clone(),
        })?;
    }
    crate::market_credentials::load(path)?.ok_or_else(|| crate::i18n_error::code("MARKET_UPDATE_CRED_MISSING"))?;
    Ok(())
}
pub(crate) fn prepare_update(path:&std::path::Path)->Result<(),String>{
    let _io = cred_io_lock();
    let g=gate().lock().map_err(|_|crate::i18n_error::code("MARKET_GATE_LOCK_FAILED"))?;
    prepare_session_update(&g,path)
}
async fn read_session(path:Option<PathBuf>)->Result<Value,String> {
    tauri::async_runtime::spawn_blocking(move || {
        restore_session_outside_gate(path, false);
        let g = gate().lock().map_err(|_| crate::i18n_error::code("MARKET_GATE_LOCK_FAILED"))?;
        Ok(session_status(&g))
    }).await.map_err(|_|crate::i18n_error::code("MARKET_TASK_FAILED"))?
}
#[tauri::command]
pub async fn market_session(app:tauri::AppHandle) -> Result<Value, String> {
    read_session(Some(crate::market_credentials::path(&app.path().app_data_dir().map_err(|_|crate::i18n_error::code("MARKET_CRED_PATH_UNAVAILABLE"))?))).await
}
fn logout_inner(g: &mut Gateway, path: Option<PathBuf>) -> Result<Value, String> {
    if let Some(path) = path {
        g.credential_path = Some(path);
    }
    invalidate_presence();
    g.session = None;
    g.cache.clear();
    g.verified_orders = None;
    g.writes.clear();
    g.remembered = false;
    g.remembered_platform = None;
    g.restore_allowed = false;
    g.restore_failures = 0;
    g.last_token_refresh = None;
    g.last_keepalive_attempt = None;
    g.restore_attempt = Some(Instant::now());
    g.session_error = None;
    if let Some(path) = &g.credential_path {
        if let Err(error) = crate::market_credentials::clear(path) {
            g.session_error = Some(error.clone());
            return Err(error);
        }
    }
    Ok(session_status(g))
}
async fn logout(path:Option<PathBuf>)->Result<Value,String> {
    let result = tauri::async_runtime::spawn_blocking(move || {
        let _io = cred_io_lock();
        let mut g = gate().lock().map_err(|_| crate::i18n_error::code("MARKET_GATE_LOCK_FAILED"))?;
        logout_inner(&mut g, path)
    }).await.map_err(|_|crate::i18n_error::code("MARKET_TASK_FAILED"))?;
    emit_session_changed();
    result
}
#[tauri::command]
pub async fn market_logout(app:tauri::AppHandle) -> Result<Value, String> {
    logout(Some(crate::market_credentials::path(&app.path().app_data_dir().map_err(|_|crate::i18n_error::code("MARKET_CRED_PATH_UNAVAILABLE"))?))).await
}
#[cfg(test)]
fn refresh_connected_session_with(
    g: &mut Gateway,
    mut fetch: impl FnMut(&mut Gateway, &str, &str) -> Result<(Value, Option<String>), ProfileFetchError>,
) -> Result<(), ProfileFetchError> {
    let Some(session) = &g.session else {
        return Ok(());
    };
    let token = session.token.clone();
    let platform = session.platform.clone();
    let expected = session_account_id(&session.profile).map(str::to_string);
    match fetch(g, &token, &platform) {
        Ok((profile, rotated)) => {
            if session_account_id(&profile).map(str::to_string) != expected {
                return Err(ProfileFetchError::Transient(crate::i18n_error::code(
                    "MARKET_SESSION_ACCOUNT_CHANGED",
                )));
            }
            if let Some(session) = g.session.as_mut() {
                session.profile = profile;
            }
            g.session_error = None;
            if let Some(new_token) = rotated {
                apply_rotated_token(g, new_token);
            } else {
                g.last_token_refresh = Some(Instant::now());
            }
            Ok(())
        }
        Err(ProfileFetchError::Expired(err)) => {
            expire_session(g);
            Err(ProfileFetchError::Expired(err))
        }
        Err(ProfileFetchError::Transient(err)) => {
            g.session_error = Some(err.clone());
            Err(ProfileFetchError::Transient(err))
        }
    }
}
fn refresh_connected_session_with_gate(
    target_gate: &Mutex<Gateway>,
    epoch_counter: &AtomicU64,
    notify_presence: bool,
    fetch: impl FnOnce(&reqwest::blocking::Client, &str, &str) -> Result<(Value, Option<String>), ProfileFetchError>,
) -> Result<(), ProfileFetchError> {
    let snapshot = {
        let Ok(mut g) = target_gate.lock() else {
            return Err(ProfileFetchError::Transient(crate::i18n_error::code("MARKET_GATE_LOCK_FAILED")));
        };
        if g.refresh_in_flight {
            return Ok(());
        }
        let Some(session) = g.session.as_ref() else {
            return Ok(());
        };
        let snap = (
            g.client.clone(),
            session.token.clone(),
            session.platform.clone(),
            session_account_id(&session.profile).map(str::to_string),
            epoch_counter.load(Ordering::SeqCst),
        );
        g.refresh_in_flight = true;
        snap
    };
    let (fallback_client, token, platform, expected, expected_epoch) = snapshot;
    let client = market_http_client(&fallback_client);
    let in_flight = InFlightFlag::Refresh(target_gate);

    let outcome = fetch(&client, &token, &platform);

    enum RefreshFollowUp {
        None,
        PersistRotated,
        ClearExpired(Option<PathBuf>),
    }

    let (result, follow_up) = {
        let Ok(mut g) = target_gate.lock() else {
            return Err(ProfileFetchError::Transient(crate::i18n_error::code("MARKET_GATE_LOCK_FAILED")));
        };
        g.refresh_in_flight = false;
        std::mem::forget(in_flight);
        if epoch_counter.load(Ordering::SeqCst) != expected_epoch || g.session.is_none() {
            return Ok(());
        }
        match outcome {
            Ok((profile, rotated)) => {
                if session_account_id(&profile).map(str::to_string) != expected {
                    let msg = crate::i18n_error::code("MARKET_SESSION_ACCOUNT_CHANGED");
                    g.session_error = Some(msg.clone());
                    (Err(ProfileFetchError::Transient(msg)), RefreshFollowUp::None)
                } else {
                    if let Some(session) = g.session.as_mut() {
                        session.profile = profile;
                    }
                    g.session_error = None;
                    if let Some(new_token) = rotated {
                        let should_persist = stage_rotated_token(&mut g, new_token).is_some();
                        (
                            Ok(()),
                            if should_persist {
                                RefreshFollowUp::PersistRotated
                            } else {
                                RefreshFollowUp::None
                            },
                        )
                    } else {
                        g.last_token_refresh = Some(Instant::now());
                        (Ok(()), RefreshFollowUp::None)
                    }
                }
            }
            Err(ProfileFetchError::Expired(err)) => {
                let clear_path = expire_session_memory_on(&mut g, epoch_counter, notify_presence);
                (
                    Err(ProfileFetchError::Expired(err)),
                    RefreshFollowUp::ClearExpired(clear_path),
                )
            }
            Err(ProfileFetchError::Transient(err)) => {
                g.session_error = Some(err.clone());
                (Err(ProfileFetchError::Transient(err)), RefreshFollowUp::None)
            }
        }
    };

    match follow_up {
        RefreshFollowUp::None => {}
        RefreshFollowUp::PersistRotated => {
            persist_rotated_token_outside_gate_on(target_gate, epoch_counter, expected_epoch);
        }
        RefreshFollowUp::ClearExpired(Some(path)) => {
            clear_expired_credentials_outside_gate_on(
                target_gate,
                epoch_counter,
                None,
                path,
            );
        }
        RefreshFollowUp::ClearExpired(None) => {}
    }

    result
}
fn refresh_connected_session_outside_gate() -> Result<(), ProfileFetchError> {
    refresh_connected_session_with_gate(
        gate(),
        &SESSION_EPOCH,
        true,
        fetch_profile_with_client,
    )
}
const KEEPALIVE_POLL: Duration = Duration::from_secs(60);
const TOKEN_REFRESH_INTERVAL: Duration = Duration::from_secs(4 * 60 * 60);
const KEEPALIVE_RETRY_COOLDOWN: Duration = Duration::from_secs(10 * 60);
fn restore_backoff(failures: u32) -> Duration {
    match failures {
        0 => Duration::from_secs(30),
        1 => Duration::from_secs(60),
        2 => Duration::from_secs(120),
        _ => Duration::from_secs(300),
    }
}
pub(crate) fn start_background_session_service(app: tauri::AppHandle) {
    let _ = APP_HANDLE.set(app.clone());
    let Ok(data_dir) = app.path().app_data_dir() else {
        return;
    };
    let cred_path = crate::market_credentials::path(&data_dir);
    let slot = SESSION_STOP.get_or_init(|| Mutex::new(None));
    let Ok(mut guard) = slot.lock() else {
        return;
    };
    if guard.is_some() {
        return;
    }
    let (tx, rx) = mpsc::sync_channel::<()>(1);
    *guard = Some(tx);
    drop(guard);

    let _ = std::thread::Builder::new()
        .name("wm-session-keepalive".into())
        .spawn(move || {
            restore_session_outside_gate(Some(cred_path.clone()), false);
            let initial_emit = gate()
                .lock()
                .map(|g| g.session.is_some() || g.remembered || g.session_error.is_some())
                .unwrap_or(false);
            if initial_emit {
                emit_session_changed();
            }

            loop {
                match rx.recv_timeout(KEEPALIVE_POLL) {
                    Ok(()) | Err(mpsc::RecvTimeoutError::Disconnected) => break,
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                }
                enum KeepaliveAction {
                    None,
                    Refresh,
                    Restore,
                }
                let action = match gate().lock() {
                    Ok(mut g) => {
                        if g.session.is_some()
                            && g.remembered
                            && !g.refresh_in_flight
                            && g.last_token_refresh
                                .is_none_or(|at| at.elapsed() >= TOKEN_REFRESH_INTERVAL)
                            && g.last_keepalive_attempt
                                .is_none_or(|at| at.elapsed() >= KEEPALIVE_RETRY_COOLDOWN)
                        {
                            g.last_keepalive_attempt = Some(Instant::now());
                            KeepaliveAction::Refresh
                        } else if g.session.is_none()
                            && g.remembered
                            && g.restore_allowed
                            && !g.restore_in_flight
                            && g.restore_attempt
                                .is_none_or(|at| at.elapsed() >= restore_backoff(g.restore_failures))
                        {
                            KeepaliveAction::Restore
                        } else {
                            KeepaliveAction::None
                        }
                    }
                    Err(_) => KeepaliveAction::None,
                };
                let should_emit = match action {
                    KeepaliveAction::None => false,
                    KeepaliveAction::Refresh => {
                        let outcome = refresh_connected_session_outside_gate();
                        matches!(outcome, Err(ProfileFetchError::Expired(_)))
                    }
                    KeepaliveAction::Restore => {
                        restore_session_outside_gate(Some(cred_path.clone()), true);
                        gate()
                            .lock()
                            .map(|g| g.session.is_some() || !g.remembered)
                            .unwrap_or(false)
                    }
                };
                if should_emit {
                    emit_session_changed();
                }
            }
        });
}
pub(crate) fn stop_background_session_service() {
    if let Some(slot) = SESSION_STOP.get() {
        if let Ok(mut guard) = slot.lock() {
            if let Some(tx) = guard.take() {
                let _ = tx.try_send(());
            }
        }
    }
}
#[tauri::command]
pub async fn market_refresh_session(app: tauri::AppHandle) -> Result<Value, String> {
    let path = crate::market_credentials::path(&app.path().app_data_dir().map_err(|_| crate::i18n_error::code("MARKET_CRED_PATH_UNAVAILABLE"))?);
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        let connected = gate()
            .lock()
            .map_err(|_| crate::i18n_error::code("MARKET_GATE_LOCK_FAILED"))?
            .session
            .is_some();
        if connected {
            refresh_connected_session_outside_gate()
                .map_err(ProfileFetchError::into_message)?;
        } else {
            restore_session_outside_gate(Some(path), true);
        }
        let g = gate().lock().map_err(|_| crate::i18n_error::code("MARKET_GATE_LOCK_FAILED"))?;
        Ok(session_status(&g))
    })
    .await
    .map_err(|_| crate::i18n_error::code("MARKET_TASK_FAILED"))?;
    emit_session_changed();
    outcome
}
#[tauri::command]
pub async fn market_login(
    email: String,
    password: String,
    platform: String,
    remember: Option<bool>,
    app: tauri::AppHandle,
) -> Result<Value, String> {
    let path = crate::market_credentials::path(
        &app.path()
            .app_data_dir()
            .map_err(|_| crate::i18n_error::code("MARKET_CRED_PATH_UNAVAILABLE"))?,
    );
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        platform_check(&platform)?;
        if !email.contains('@')
            || email.len() > 254
            || password.is_empty()
            || password.len() > 1024
        {
            return Err(crate::i18n_error::code("MARKET_LOGIN_INPUT_INVALID"));
        }
        let (fallback_client, login_epoch) = {
            let g = gate().lock().map_err(|_| crate::i18n_error::code("MARKET_GATE_LOCK_FAILED"))?;
            (g.client.clone(), SESSION_EPOCH.load(Ordering::SeqCst))
        };
        let client = market_http_client(&fallback_client);
        pace(false)?;
        let mut trace = crate::diagnostics::RequestTrace::begin(
            "signin",
            &platform,
            false,
            None,
            &Value::Null,
        );
        let r = client
            .post("https://api.warframe.market/v1/auth/signin")
            .header("Authorization", "JWT")
            .header("auth_type", "header")
            .header("Platform", &platform)
            .json(&json!({"email":email,"password":password,"auth_type":"header"}))
            .send()
            .map_err(|error| {
                trace.network(&error);
                if error.is_timeout() {
                    crate::i18n_error::code("MARKET_LOGIN_TIMEOUT")
                } else if error.is_connect() {
                    crate::i18n_error::code("MARKET_LOGIN_CONNECT_FAILED")
                } else {
                    crate::i18n_error::code("MARKET_LOGIN_SEND_FAILED")
                }
            })?;
        let token = r
            .headers()
            .get("authorization")
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned);
        let status = r.status().as_u16();
        if status == 429 {
            crate::wm_rate::backoff(retry_after_seconds(r.headers()));
        }
        let html = is_html_response(&r);
        let body = read_bounded_json(r).ok();
        let validation = validate_login_response_full(status, body.as_ref(), html, &email, &password);
        trace.response(
            status,
            false,
            &validation
                .as_ref()
                .map(|_| Value::Null)
                .map_err(|_| "authentication_rejected".to_string()),
        );
        validation.map_err(|message| {
            crate::i18n_error::with_params("MARKET_LOGIN_WITH_TRACE", json!({"detail": message, "traceId": trace.id()}))
        })?;
        let raw_token = token.ok_or_else(|| crate::i18n_error::code("MARKET_LOGIN_NO_SESSION"))?;
        let validated_token = token_check(&raw_token)?;
        let (profile, rotated) =
            fetch_profile_with_client(&client, &validated_token, &platform)
                .map_err(ProfileFetchError::into_message)?;
        let final_token = rotated.unwrap_or(validated_token);
        let remember_flag = remember.unwrap_or(true);

        let new_epoch = {
            let mut g = gate().lock().map_err(|_| crate::i18n_error::code("MARKET_GATE_LOCK_FAILED"))?;
            if SESSION_EPOCH.load(Ordering::SeqCst) != login_epoch {
                return Err(crate::i18n_error::code("MARKET_LOGIN_SESSION_CHANGED"));
            }
            invalidate_presence();
            let new_epoch = SESSION_EPOCH.load(Ordering::SeqCst);
            g.session = Some(Session {
                token: final_token.clone(),
                platform: platform.clone(),
                profile,
            });
            g.cache.clear();
            g.verified_orders = None;
            g.writes.clear();
            g.credential_path = Some(path.clone());
            g.restore_attempt = Some(Instant::now());
            g.restore_failures = 0;
            g.last_token_refresh = Some(Instant::now());
            g.last_keepalive_attempt = None;
            g.remembered = remember_flag;
            g.remembered_platform = remember_flag.then(|| platform.clone());
            g.restore_allowed = remember_flag;
            g.session_error = None;
            new_epoch
        };

        {
            let _io = cred_io_lock();
            if SESSION_EPOCH.load(Ordering::SeqCst) == new_epoch {
                if remember_flag {
                    if let Err(error) = crate::market_credentials::save(
                        &path,
                        &crate::market_credentials::SavedSession {
                            token: final_token,
                            platform,
                        },
                    ) {
                        let clear_res = crate::market_credentials::clear(&path);
                        if let Ok(mut g) = gate().lock() {
                            if SESSION_EPOCH.load(Ordering::SeqCst) == new_epoch {
                                g.remembered = false;
                                g.remembered_platform = None;
                                g.restore_allowed = false;
                                g.session_error = Some(match clear_res {
                                    Ok(()) => error,
                                    Err(clear_error) => format!("{error}；{clear_error}"),
                                });
                            }
                        }
                    }
                } else if let Err(error) = crate::market_credentials::clear(&path) {
                    if let Ok(mut g) = gate().lock() {
                        if SESSION_EPOCH.load(Ordering::SeqCst) == new_epoch {
                            g.session_error = Some(error);
                        }
                    }
                }
            }
        }

        let g = gate().lock().map_err(|_| crate::i18n_error::code("MARKET_GATE_LOCK_FAILED"))?;
        Ok(session_status(&g))
    })
    .await
    .map_err(|_| crate::i18n_error::code("MARKET_TASK_FAILED"))?;
    emit_session_changed();
    outcome
}
fn scrub_login_detail(detail: &str, email: &str, password: &str) -> String {
    let mut out = detail.to_string();
    if !password.is_empty() {
        out = out.replace(password, "[REDACTED]");
    }
    if !email.is_empty() {
        out = out.replace(email, "[REDACTED]");
    }
    out
}

fn validate_login_response_full(
    status: u16,
    body: Option<&Value>,
    html: bool,
    email: &str,
    password: &str,
) -> Result<(), String> {
    let raw_detail = body.map(login_error_detail).unwrap_or_default();
    let detail = scrub_login_detail(&raw_detail, email, password);
    if !(200..300).contains(&status) {
        let code_or_detail = if detail.is_empty() {
            if html && matches!(status, 401 | 403) {
                crate::i18n_error::with_params("MARKET_HTTP_WAF_BLOCKED", json!({"status": status}))
            } else {
                match status {
                    400 | 422 => crate::i18n_error::code("MARKET_LOGIN_INPUT_INVALID"),
                    401 => crate::i18n_error::with_params("MARKET_HTTP_SESSION_EXPIRED", json!({"status": status, "detail": ""})),
                    403 => crate::i18n_error::with_params("MARKET_HTTP_FORBIDDEN", json!({"status": status, "detail": ""})),
                    429 => crate::i18n_error::with_params("MARKET_HTTP_RATE_LIMITED", json!({"status": status, "detail": ""})),
                    _ => crate::i18n_error::with_params("MARKET_HTTP_FAILED", json!({"status": status, "detail": ""})),
                }
            }
        } else {
            detail
        };
        return Err(crate::i18n_error::with_params("MARKET_LOGIN_HTTP_ERROR", json!({"status": status, "detail": code_or_detail})));
    }
    let body = body.filter(|value| value.is_object()).ok_or_else(|| crate::i18n_error::code("MARKET_LOGIN_RESPONSE_INVALID"))?;
    if ["error", "errors"].iter().any(|key| body.get(key).is_some_and(login_has_error)) {
        let detail_val = if detail.is_empty() { crate::i18n_error::code("MARKET_LOGIN_NO_SESSION") } else { detail };
        return Err(crate::i18n_error::with_detail("MARKET_LOGIN_FAILED", detail_val));
    }
    Ok(())
}

#[cfg(test)]
fn validate_login_response(status: u16, body: Option<&Value>) -> Result<(), String> {
    validate_login_response_full(status, body, false, "", "")
}
fn login_has_error(value: &Value) -> bool {
    match value {
        Value::Null | Value::Bool(false) => false,
        Value::String(text) => !text.trim().is_empty(),
        Value::Array(items) => items.iter().any(login_has_error),
        Value::Object(fields) => fields.values().any(login_has_error),
        _ => true,
    }
}
fn login_error_detail(body: &Value) -> String {
    fn collect(value: &Value, label: &str, depth: usize, output: &mut Vec<String>) {
        if depth > 4 || output.len() >= 4 { return; }
        match value {
            Value::String(text) if !text.trim().is_empty() => {
                let text: String = text.chars().filter(|ch| !ch.is_control()).take(240).collect();
                let message = if label.is_empty() { text } else { format!("{label}: {text}") };
                if !output.contains(&message) { output.push(message); }
            }
            Value::Array(items) => for item in items.iter().take(4) { collect(item, label, depth + 1, output); },
            Value::Object(fields) => for (key, value) in fields {
                let normalized = key.to_ascii_lowercase();
                if normalized == "password" {
                    let collect_safe_code = |v: &Value, out: &mut Vec<String>| {
                        if let Some(s) = v.as_str() {
                            if s.starts_with("app.")
                                && s.len() <= 120
                                && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
                            {
                                let msg = format!("password: {s}");
                                if !out.contains(&msg) && out.len() < 4 {
                                    out.push(msg);
                                }
                            }
                        }
                    };
                    match value {
                        Value::String(_) => collect_safe_code(value, output),
                        Value::Array(items) => {
                            for item in items.iter().take(4) {
                                collect_safe_code(item, output);
                            }
                        }
                        _ => {}
                    }
                    continue;
                }
                if ["token", "authorization", "secret", "cookie", "jwt"].iter().any(|name| normalized.contains(name)) { continue; }
                let label = if ["error", "errors", "message", "detail", "code"].contains(&key.as_str()) { label } else { key.as_str() };
                collect(value, label, depth + 1, output);
            },
            _ => {},
        }
    }
    let mut messages = Vec::new();
    for key in ["error", "errors", "message", "detail"] {
        if let Some(value) = body.get(key) { collect(value, "", 0, &mut messages); }
    }
    messages.join("；").chars().take(320).collect()
}
fn validate_auction(action: &str, b: &Value) -> Result<(), String> {
    if action == "auction_close" {
        if b.as_object().is_some_and(|o| o.is_empty()) {
            return Ok(());
        }
        return Err(crate::i18n_error::code("MARKET_AUCTION_CLOSE_NO_FIELDS"));
    }
    let o = b.as_object().ok_or_else(|| crate::i18n_error::code("MARKET_AUCTION_OBJECT_REQUIRED"))?;
    for (k, v) in o {
        match k.as_str() {
            "visible" | "private" => {
                if !v.is_boolean() {
                    return Err(crate::i18n_error::code("MARKET_AUCTION_VISIBLE_BOOL"));
                }
            }
            "starting_price" | "minimal_reputation" | "buyout_price" => {
                if !(k == "buyout_price" && v.is_null())
                    && !v
                        .as_u64()
                        .is_some_and(|n| n <= 9999999 && (k != "starting_price" || n > 0))
                {
                    return Err(crate::i18n_error::code("MARKET_AUCTION_PRICE_INVALID"));
                }
            }
            "note" => {
                if !v.as_str().is_some_and(|s| s.chars().count() <= 500) {
                    return Err(crate::i18n_error::code("MARKET_AUCTION_DESC_TOO_LONG"));
                }
            }
            "item" if action == "auction_create" => {}
            _ => return Err(crate::i18n_error::with_params("MARKET_AUCTION_FIELD_UNSUPPORTED", serde_json::json!({ "field": k }))),
        }
    }
    if let (Some(start), Some(buy)) = (b["starting_price"].as_u64(), b["buyout_price"].as_u64()) {
        if buy < start {
            return Err(crate::i18n_error::code("MARKET_AUCTION_BUYOUT_LT_START"));
        }
    }
    if action == "auction_create" {
        if b["starting_price"].as_u64().is_none() {
            return Err(crate::i18n_error::code("MARKET_AUCTION_PRICE_MISSING"));
        }
        let i = b["item"].as_object().ok_or_else(|| crate::i18n_error::code("MARKET_AUCTION_RIVEN_MISSING"))?;
        if i.keys().any(|k| {
            ![
                "weapon_url_name",
                "name",
                "type",
                "mastery_level",
                "mod_rank",
                "re_rolls",
                "polarity",
                "attributes",
            ]
            .contains(&k.as_str())
        }) {
            return Err(crate::i18n_error::code("MARKET_AUCTION_RIVEN_FIELD_UNKNOWN"));
        }
        weapon_slug(
            b["item"]["weapon_url_name"]
                .as_str()
                .ok_or_else(|| crate::i18n_error::code("MARKET_AUCTION_WEAPON_MISSING"))?,
        )?;
        if b["item"]["type"] != "riven"
            || !b["item"]["name"]
                .as_str()
                .is_some_and(|s| !s.trim().is_empty() && s.chars().count() <= 100)
        {
            return Err(crate::i18n_error::code("MARKET_AUCTION_RIVEN_NAME_INVALID"));
        }
        for (k, max) in [("mastery_level", 18), ("mod_rank", 8), ("re_rolls", 999999)] {
            if !b["item"][k]
                .as_u64()
                .is_some_and(|n| n <= max && (k != "mastery_level" || n >= 8))
            {
                return Err(crate::i18n_error::with_params("MARKET_AUCTION_RIVEN_FIELD_INVALID", serde_json::json!({ "field": k })));
            }
        }
        if !matches!(
            b["item"]["polarity"].as_str(),
            Some("madurai" | "vazarin" | "naramon" | "zenurik" | "unairu" | "penjaga")
        ) {
            return Err(crate::i18n_error::code("MARKET_AUCTION_POLARITY_INVALID"));
        }
        let attrs = b["item"]["attributes"].as_array().ok_or_else(|| crate::i18n_error::code("MARKET_AUCTION_ATTRS_MISSING"))?;
        if !(2..=4).contains(&attrs.len()) {
            return Err(crate::i18n_error::code("MARKET_AUCTION_ATTRS_COUNT"));
        }
        let mut names = std::collections::HashSet::new();
        let mut positive = 0;
        let mut negative = 0;
        for a in attrs {
            let o = a.as_object().ok_or_else(|| crate::i18n_error::code("MARKET_AUCTION_ATTR_INVALID"))?;
            if o.len() != 3
                || !a["value"]
                    .as_f64()
                    .is_some_and(|n| n.is_finite() && n.abs() <= 100000.)
            {
                return Err(crate::i18n_error::code("MARKET_AUCTION_ATTR_INVALID"));
            }
            let name = attribute_slug(a["url_name"].as_str().ok_or_else(|| crate::i18n_error::code("MARKET_AUCTION_ATTR_INVALID"))?)?;
            if !names.insert(name) {
                return Err(crate::i18n_error::code("MARKET_AUCTION_ATTR_DUP"));
            }
            match a["positive"].as_bool() {
                Some(true) => positive += 1,
                Some(false) => negative += 1,
                _ => return Err(crate::i18n_error::code("MARKET_AUCTION_ATTR_SIGN_MISSING")),
            }
        }
        if positive < 2 || positive > 3 || negative > 1 {
            return Err(crate::i18n_error::code("MARKET_AUCTION_ATTR_SIGN_RULES"));
        }
    } else if o.is_empty() {
        return Err(crate::i18n_error::code("MARKET_AUCTION_NO_CHANGES"));
    }
    Ok(())
}
fn search_path(key: &str, b: &Value) -> Result<String, String> {
    let weapon = b["weapon"].as_str().unwrap_or(key);
    weapon_slug(weapon)?;
    let mut url = reqwest::Url::parse("https://api.warframe.market/v1/auctions/search").unwrap();
    {
        let mut q = url.query_pairs_mut();
        q.append_pair("type", "riven")
            .append_pair("weapon_url_name", weapon);
        let o = b.as_object().ok_or_else(|| crate::i18n_error::code("MARKET_SEARCH_INVALID"))?;
        for (k, v) in o {
            match k.as_str() {
                "weapon" => {}
                "positive_stats" | "negative_stats" => {
                    let a = v.as_array().ok_or_else(|| crate::i18n_error::code("MARKET_SEARCH_INVALID"))?;
                    if a.len() > 3 {
                        return Err(crate::i18n_error::code("MARKET_SEARCH_INVALID"));
                    }
                    let mut slugs = Vec::new();
                    for s in a {
                        slugs.push(attribute_slug(s.as_str().ok_or_else(|| crate::i18n_error::code("MARKET_SEARCH_INVALID"))?)?);
                    }
                    if !slugs.is_empty() {
                        q.append_pair(k, &slugs.join(","));
                    }
                }
                "mastery_rank_min" | "mastery_rank_max" | "re_rolls_min" | "re_rolls_max" => {
                    let n = v.as_u64().filter(|n| *n <= 999999).ok_or_else(|| crate::i18n_error::code("MARKET_SEARCH_INVALID"))?;
                    q.append_pair(k, &n.to_string());
                }
                "polarity" => {
                    q.append_pair(k, segment(v.as_str().ok_or_else(|| crate::i18n_error::code("MARKET_SEARCH_INVALID"))?)?);
                }
                "buyout_policy" => {
                    if !matches!(v.as_str(), Some("direct" | "with" | "without")) {
                        return Err(crate::i18n_error::code("MARKET_SEARCH_INVALID"));
                    }
                    q.append_pair(k, v.as_str().unwrap());
                }
                "sort_by" => {
                    if !matches!(v.as_str(), Some("price_asc" | "price_desc")) {
                        return Err(crate::i18n_error::code("MARKET_SEARCH_INVALID"));
                    }
                    q.append_pair(k, v.as_str().unwrap());
                }
                _ => return Err(crate::i18n_error::with_params("MARKET_SEARCH_FILTER_UNKNOWN", serde_json::json!({ "field": k }))),
            }
        }
        if !o.contains_key("sort_by") {
            q.append_pair("sort_by", "price_asc");
        }
    }
    Ok(format!("{}?{}", url.path(), url.query().unwrap_or("")))
}

// Compare only order identity, tradable variant, price, quantity and visibility.
fn single_order_state_entry(row: &Value) -> Option<(String, Value)> {
    let id = row["id"].as_str().filter(|s| !s.is_empty())?;
    row["itemId"].as_str().filter(|s| !s.is_empty())?;
    if !matches!(row["type"].as_str(), Some("sell" | "buy")) {
        return None;
    }
    row["quantity"].as_u64().filter(|n| *n > 0)?;
    row["platinum"].as_u64().filter(|n| *n > 0)?;
    let fields = json!([
        row["itemId"],
        row["type"],
        row["quantity"],
        row["platinum"],
        row["visible"].as_bool().unwrap_or(true),
        row["rank"],
        row["subtype"],
        row["perTrade"].as_u64().unwrap_or(1),
        row["charges"],
        row["amberStars"],
        row["cyanStars"]
    ]);
    Some((id.to_owned(), fields))
}

fn listing_order_state(value:&Value)->Result<Value,String>{
    let rows:Vec<&Value>=if let Some(rows)=value.as_array(){rows.iter().collect()}else{
        let sell=value["sell"].as_array().ok_or_else(|| crate::i18n_error::code("MARKET_ORDERS_FORMAT_INVALID"))?;let buy=value["buy"].as_array().ok_or_else(|| crate::i18n_error::code("MARKET_ORDERS_FORMAT_INVALID"))?;sell.iter().chain(buy.iter()).collect()
    };
    let mut state=std::collections::BTreeMap::new();
    for row in rows{
        let (id, fields) = single_order_state_entry(row).ok_or_else(|| crate::i18n_error::code("MARKET_ORDERS_FORMAT_INVALID"))?;
        if state.insert(id, fields).is_some(){return Err(crate::i18n_error::code("MARKET_ORDERS_FORMAT_INVALID"));}
    }
    serde_json::to_value(state).map_err(|_|crate::i18n_error::code("MARKET_ORDERS_FORMAT_INVALID"))
}

const VERIFIED_ORDER_STATE_TTL: Duration = Duration::from_secs(20);

fn apply_write_to_verified_order_state(
    verified: &mut Option<(u64, String, Instant, Value)>,
    epoch: u64,
    platform: &str,
    action: &str,
    key: &str,
    envelope_data: Option<&Value>,
) {
    let Some((cached_epoch, cached_platform, verified_at, cached_state)) = verified.as_mut() else {
        return;
    };
    if *cached_epoch != epoch || cached_platform != platform {
        *verified = None;
        return;
    }
    let Some(map) = cached_state.as_object_mut() else {
        *verified = None;
        return;
    };
    match action {
        "create" | "update" => {
            if let Some((id, fields)) = envelope_data.and_then(single_order_state_entry) {
                map.insert(id, fields);
                *verified_at = Instant::now();
            } else {
                *verified = None;
            }
        }
        "delete" => {
            map.remove(key);
            *verified_at = Instant::now();
        }
        "close" => match envelope_data {
            Some(Value::Null) | None => {
                map.remove(key);
                *verified_at = Instant::now();
            }
            Some(row) => {
                if let Some((id, fields)) = single_order_state_entry(row) {
                    map.insert(id, fields);
                    *verified_at = Instant::now();
                } else {
                    *verified = None;
                }
            }
        },
        _ => {
            *verified = None;
        }
    }
}

fn listing_inventory_guard_matches(current: &Value, expected: &Value) -> bool {
    if expected.get("kind").and_then(|v| v.as_str()) != Some("listing_parts_v1") {
        return current == expected;
    }
    if current.get("complete").and_then(|v| v.as_bool()) != Some(true) {
        return false;
    }
    let Some(expected_scope) = expected
        .get("accountScope")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
    else {
        return false;
    };
    if current.get("accountScope").and_then(|v| v.as_str()) != Some(expected_scope) {
        return false;
    }
    let Some(expected_counts) = expected.get("counts").and_then(|v| v.as_object()) else {
        return false;
    };
    let Some(current_counts) = current.get("counts").and_then(|v| v.as_object()) else {
        return false;
    };
    for (part_id, expected_qty) in expected_counts {
        let Some(expected_n) = expected_qty.as_u64() else {
            return false;
        };
        let live_n = match current_counts.get(part_id) {
            Some(v) => match v.as_u64() {
                Some(n) => n,
                None => return false,
            },
            None => 0,
        };
        if live_n < expected_n {
            return false;
        }
    }
    let Some(expected_pending) = expected.get("pendingRecipes").and_then(|v| v.as_object()) else {
        return false;
    };
    let Some(current_pending) = current.get("pendingRecipes").and_then(|v| v.as_object()) else {
        return false;
    };
    for (part_id, expected_qty) in expected_pending {
        let Some(expected_n) = expected_qty.as_u64() else {
            return false;
        };
        let live_n = match current_pending.get(part_id) {
            Some(v) => match v.as_u64() {
                Some(n) => n,
                None => return false,
            },
            None => 0,
        };
        if live_n > expected_n {
            return false;
        }
    }
    if let Some(expected_ranks) = expected.get("upgradeRanks").and_then(|v| v.as_object()) {
        let Some(current_ranks) = current
            .get("upgradeCountsByRank")
            .and_then(|v| v.as_object())
        else {
            return false;
        };
        for (lotus_id, rank_map_val) in expected_ranks {
            let Some(rank_map) = rank_map_val.as_object() else {
                return false;
            };
            let Some(live_rank_map) = current_ranks.get(lotus_id).and_then(|v| v.as_object()) else {
                return false;
            };
            for (rank_str, exp_qty_val) in rank_map {
                let Some(exp_qty) = exp_qty_val.as_u64() else {
                    return false;
                };
                let live_qty = match live_rank_map.get(rank_str) {
                    Some(v) => match v.as_u64() {
                        Some(n) => n,
                        None => return false,
                    },
                    None => 0,
                };
                if live_qty < exp_qty {
                    return false;
                }
            }
        }
    }
    if let Some(expected_unranked) = expected
        .get("unrankedEquipmentCounts")
        .and_then(|v| v.as_object())
    {
        let Some(current_unranked) = current
            .get("unrankedEquipmentCounts")
            .and_then(|v| v.as_object())
        else {
            return false;
        };
        for (part_id, expected_qty) in expected_unranked {
            let Some(expected_n) = expected_qty.as_u64() else {
                return false;
            };
            let Some(live_n) = current_unranked.get(part_id).and_then(|v| v.as_u64()) else {
                return false;
            };
            if live_n < expected_n {
                return false;
            }
        }
    }
    if let Some(expected_loose) = expected
        .get("looseUnrankedMods")
        .and_then(|v| v.as_object())
    {
        let Some(current_loose) = current
            .get("looseUnrankedMods")
            .and_then(|v| v.as_object())
        else {
            return false;
        };
        for (mod_id, expected_qty) in expected_loose {
            let Some(expected_n) = expected_qty.as_u64() else {
                return false;
            };
            let Some(live_n) = current_loose.get(mod_id).and_then(|v| v.as_u64()) else {
                return false;
            };
            if live_n < expected_n {
                return false;
            }
        }
    }
    if expected
        .get("keepFavorites")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
    {
        let Some(current_favs) = current.get("favorites").and_then(|v| v.as_array()) else {
            return false;
        };
        let Some(expected_favs) = expected.get("favorites").and_then(|v| v.as_array()) else {
            return false;
        };
        let Some(watch_ids) = expected.get("watchIds").and_then(|v| v.as_array()) else {
            return false;
        };
        let expected_set: std::collections::HashSet<&str> = expected_favs
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        let watch_set: std::collections::HashSet<&str> = watch_ids
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        for fav in current_favs.iter().filter_map(|v| v.as_str()) {
            if watch_set.contains(fav) && !expected_set.contains(fav) {
                return false;
            }
        }
    }
    true
}

fn release_write_fingerprint(write: bool, fingerprint: &str, write_id: u64) {
    if write {
        if let Ok(mut g) = gate().lock() {
            if g.writes.get(fingerprint).is_some_and(|w| w.id == write_id) {
                g.writes.remove(fingerprint);
            }
        }
    }
}
fn finish_write_in_flight(write: bool, fingerprint: &str, write_id: u64) {
    if write {
        if let Ok(mut g) = gate().lock() {
            if let Some(entry) = g.writes.get_mut(fingerprint) {
                if entry.id == write_id {
                    entry.in_flight = false;
                    entry.updated_at = Instant::now();
                }
            }
        }
    }
}
fn extract_market_envelope(action: &str, path: &str, write: bool, result: &Value) -> Option<Value> {
    let data = if path.starts_with("/v1/") {
        match action {
            "rivens" => result.pointer("/payload/auctions").cloned(),
            "auction" | "auction_create" | "auction_update" | "auction_close" => result
                .pointer("/payload/auction")
                .cloned()
                .or_else(|| result.get("payload").cloned()),
            "auctions_mine" => result.pointer("/payload/auctions").cloned(),
            "ducats" => result.get("payload").cloned(),
            _ => None,
        }
    } else {
        result.get("data").cloned()
    }
    .or_else(|| if write { Some(Value::Null) } else { None })?;
    Some(json!({"data": data, "fetchedAt": chrono::Utc::now().to_rfc3339()}))
}
#[cfg(test)]
fn request(action: String, key: String, platform: String, token: String, body: Value) -> Result<Value, String> {
    request_scoped(action, key, platform, token, body, None, None, false, false, true)
}
fn request_scoped(
    action: String,
    key: String,
    platform: String,
    _token: String,
    body: Value,
    expected: Option<(String, String, Option<u64>)>,
    guards: Option<(tauri::AppHandle, Value, Value)>,
    force_refresh: bool,
    bulk_priority: bool,
    crossplay: bool,
) -> Result<Value, String> {
    let (method, mut path, auth) = route(&action, &key)?;
    platform_check(&platform)?;
    validate(&action, &body)?;
    let mut book_top_is_base = false;
    if action == "rivens" {
        path = search_path(&key, &body)?;
    } else if action == "book_top" {
        let (top_p, is_base) = book_top_path(&key, &body)?;
        path = top_p;
        book_top_is_base = is_base;
    }
    if guards.is_some()
        && (!matches!(action.as_str(), "create" | "update")
            || expected.as_ref().and_then(|v| v.2).is_none())
    {
        return Err(crate::i18n_error::code("MARKET_BULK_GUARD_INVALID"));
    }
    let write = method != "GET";
    let fingerprint = format!("{action}:{key}:{platform}:{body}");

    let (fallback_client, mut token, session_epoch, has_session, verification_state, ck, write_id) = {
        let mut g = gate().lock().map_err(|_| crate::i18n_error::code("MARKET_GATE_LOCK_FAILED"))?;
        let session_epoch = SESSION_EPOCH.load(std::sync::atomic::Ordering::SeqCst);
        // Compare while holding the same lock as login/logout before snapshotting credentials.
        if let Some((account, expected_platform, generation)) = expected.as_ref() {
            if generation.is_some_and(|epoch| epoch != session_epoch) {
                return Err(crate::i18n_error::code("MARKET_SESSION_CHANGED_PREVIEW"));
            }
            let session = g.session.as_ref().ok_or_else(|| crate::i18n_error::code("MARKET_LOGIN_REQUIRED"))?;
            authorize_context(&session.profile, &session.platform, account, expected_platform)?;
            if &platform != expected_platform {
                return Err(crate::i18n_error::code("MARKET_PLATFORM_MISMATCH"));
            }
        }
        if auth {
            let s = g.session.as_ref().ok_or_else(|| crate::i18n_error::code("MARKET_LOGIN_REQUIRED"))?;
            if s.platform != platform {
                return Err(crate::i18n_error::code("MARKET_PLATFORM_MISMATCH"));
            }
            authorize_profile(&s.profile, write)?;
            if action == "auctions_mine" {
                path = auctions_mine_path(&s.profile)?;
            }
        }
        let ck = if path.ends_with("/v2/items") || !path.starts_with("/v2/") {
            format!("{platform}{path}")
        } else {
            format!("{platform}:cp={}:{path}", if crossplay { "1" } else { "0" })
        };
        if !auth && !force_refresh {
            if let Some((at, v)) = g.cache.get(&ck) {
                if at.elapsed() < cache_ttl(&ck) {
                    return Ok(v.clone());
                }
            }
        }
        let mut write_id = 0u64;
        if write {
            if g.writes
                .get(&fingerprint)
                .is_some_and(WriteGuard::blocks)
            {
                return Err(crate::i18n_error::code("MARKET_WRITE_DUPLICATE"));
            }
            if g.writes.len() > 200 {
                g.writes.retain(|_, guard| guard.blocks());
            }
            write_id = NEXT_WRITE_ID.fetch_add(1, Ordering::Relaxed);
            g.writes.insert(fingerprint.clone(), WriteGuard::new(write_id));
        }
        (
            g.client.clone(),
            g.session.as_ref().map(|s| s.token.clone()),
            session_epoch,
            g.session.is_some(),
            g.session.as_ref().and_then(|s| verification(&s.profile)),
            ck,
            write_id,
        )
    };
    let client = market_http_client(&fallback_client);

    if let Some((app, expected_inventory, expected_orders)) = guards.as_ref() {
        let guard_result: Result<(), String> = (|| {
            let wanted = listing_order_state(expected_orders)?;
            let cached_match = {
                let Ok(g) = gate().lock() else {
                    return Err(crate::i18n_error::code("MARKET_GATE_LOCK_FAILED"));
                };
                g.verified_orders.as_ref().is_some_and(|(ep, plat, at, st)| {
                    *ep == session_epoch
                        && plat == &platform
                        && at.elapsed() < VERIFIED_ORDER_STATE_TTL
                        && st == &wanted
                })
            };
            if !cached_match {
                pace_with_priority(false, bulk_priority)?;
                if SESSION_EPOCH.load(std::sync::atomic::Ordering::SeqCst) != session_epoch {
                    return Err(crate::i18n_error::code("MARKET_SESSION_CHANGED_PREVIEW"));
                }
                let guard_token = token.as_deref().ok_or_else(|| crate::i18n_error::code("MARKET_LOGIN_REQUIRED"))?;
                let pre_res = client
                    .get("https://api.warframe.market/v2/orders/my")
                    .header("Platform", &platform)
                    .header("Crossplay", if crossplay { "true" } else { "false" })
                    .header("Accept", "application/json")
                    .header("Language", "en")
                    .bearer_auth(guard_token)
                    .send()
                    .map_err(|_| crate::i18n_error::code("MARKET_PRECHECK_FAILED"))?;
                let pre_status = pre_res.status().as_u16();
                let pre_html = is_html_response(&pre_res);
                let pre_retry = (pre_status == 429).then(|| retry_after_seconds(pre_res.headers()));
                let rotated_guard = if (200..300).contains(&pre_status) {
                    extract_rotated_token(pre_res.headers())
                } else {
                    None
                };
                let pre_parsed = response(pre_res);
                if let Some(seconds) = pre_retry {
                    crate::wm_rate::backoff(seconds);
                }
                let value = match pre_parsed {
                    Ok(v) => v,
                    Err(_) => {
                        if pre_status == 401 && !pre_html {
                            let (clear_path, expired) = {
                                let Ok(mut g) = gate().lock() else {
                                    return Err(crate::i18n_error::code("MARKET_GATE_LOCK_FAILED"));
                                };
                                if SESSION_EPOCH.load(std::sync::atomic::Ordering::SeqCst) == session_epoch
                                    && g.session.is_some()
                                {
                                    (expire_session_memory(&mut g), true)
                                } else {
                                    (None, false)
                                }
                            };
                            if let Some(p) = clear_path {
                                clear_expired_credentials_outside_gate(p);
                            }
                            if expired {
                                emit_session_changed();
                            }
                        }
                        return Err(crate::i18n_error::code("MARKET_PRECHECK_REJECTED"));
                    }
                };
                if let Some(new_token) = rotated_guard {
                    let should_persist = {
                        let Ok(mut g) = gate().lock() else {
                            return Err(crate::i18n_error::code("MARKET_GATE_LOCK_FAILED"));
                        };
                        SESSION_EPOCH.load(std::sync::atomic::Ordering::SeqCst) == session_epoch
                            && stage_rotated_token(&mut g, new_token.clone()).is_some()
                    };
                    if should_persist {
                        persist_rotated_token_outside_gate(session_epoch);
                    }
                    token = Some(new_token);
                }
                let live_state = listing_order_state(
                    value
                        .get("data")
                        .ok_or_else(|| crate::i18n_error::code("MARKET_ORDERS_FORMAT_INVALID"))?,
                )?;
                if let Ok(mut g) = gate().lock() {
                    if SESSION_EPOCH.load(std::sync::atomic::Ordering::SeqCst) == session_epoch {
                        g.verified_orders = Some((
                            session_epoch,
                            platform.clone(),
                            Instant::now(),
                            live_state.clone(),
                        ));
                    }
                }
                if live_state != wanted {
                    return Err(crate::i18n_error::code("MARKET_ORDERS_CHANGED_PREVIEW"));
                }
            }
            let current = app
                .state::<crate::AppState>()
                .0
                .lock()
                .map_err(|_| crate::i18n_error::code("MARKET_INVENTORY_BUSY"))?
                .load_collection()?
                .ok_or_else(|| crate::i18n_error::code("MARKET_INVENTORY_UNAVAILABLE"))?;
            let current = serde_json::to_value(current).map_err(|_| crate::i18n_error::code("MARKET_INVENTORY_UNAVAILABLE"))?;
            if !listing_inventory_guard_matches(&current, expected_inventory) {
                return Err(crate::i18n_error::code("MARKET_INVENTORY_CHANGED_PREVIEW"));
            }
            Ok(())
        })();
        if let Err(error) = guard_result {
            release_write_fingerprint(write, &fingerprint, write_id);
            return Err(error);
        }
    }

    if let Err(error) = pace_with_priority(action == "rivens", bulk_priority && !write) {
        release_write_fingerprint(write, &fingerprint, write_id);
        return Err(error);
    }
    if (auth || expected.is_some())
        && SESSION_EPOCH.load(std::sync::atomic::Ordering::SeqCst) != session_epoch
    {
        release_write_fingerprint(write, &fingerprint, write_id);
        return Err(crate::i18n_error::code("MARKET_SESSION_CHANGED_PREVIEW"));
    }

    let mut trace = crate::diagnostics::RequestTrace::begin(
        &action,
        &platform,
        has_session,
        verification_state,
        &body,
    );
    let mut req = client
        .request(
            method.parse().unwrap(),
            format!("https://api.warframe.market{path}"),
        )
        .header("Platform", &platform)
        // The public catalog returns the requested locale plus English. Keep
        // English protocol names while making Chinese labels available offline
        // from this same cached response. Account/write routes stay unchanged.
        .header("Language", if action == "items" { "zh-hans" } else { "en" });
    if path.starts_with("/v2/") {
        req = req.header("Crossplay", if crossplay { "true" } else { "false" });
    } else {
        req = req.header("auth_type", "header");
    }
    if auth {
        let Some(t) = token.as_deref() else {
            release_write_fingerprint(write, &fingerprint, write_id);
            return Err(crate::i18n_error::code("MARKET_LOGIN_REQUIRED"));
        };
        req = req.header(
            "Authorization",
            format!(
                "{} {t}",
                if path.starts_with("/v2/") {
                    "Bearer"
                } else {
                    "JWT"
                }
            ),
        );
    }
    if write && method != "DELETE" && action != "auction_close" {
        req = req.json(&body);
    }
    let r = req.send().map_err(|e| {
        finish_write_in_flight(write, &fingerprint, write_id);
        if write {
            if let Ok(mut g) = gate().lock() {
                g.verified_orders = None;
            }
        }
        trace.network(&e);
        let err_code = if write {
            "MARKET_WRITE_CONNECT_FAILED"
        } else {
            "MARKET_READ_CONNECT_FAILED"
        };
        crate::i18n_error::with_params(err_code, json!({"traceId": trace.id()}))
    })?;

    let status = r.status().as_u16();
    let html = is_html_response(&r);
    let is_v2 = path.starts_with("/v2/");
    let rotated = if auth && (200..300).contains(&status) {
        extract_rotated_token(r.headers())
    } else {
        None
    };
    let retry_after = (status == 429).then(|| retry_after_seconds(r.headers()));
    let result = response(r);
    if let Some(seconds) = retry_after {
        crate::wm_rate::backoff(seconds);
    }

    let v1_probe = if result.is_err() && status == 401 && auth && !html && !is_v2 {
        let probe_target = {
            let g = gate().lock().map_err(|_| crate::i18n_error::code("MARKET_GATE_LOCK_FAILED"))?;
            if SESSION_EPOCH.load(std::sync::atomic::Ordering::SeqCst) == session_epoch {
                g.session.as_ref().map(|s| {
                    (
                        s.token.clone(),
                        s.platform.clone(),
                        session_account_id(&s.profile).map(str::to_string),
                    )
                })
            } else {
                None
            }
        };
        probe_target.map(|(probe_token, probe_platform, expected_id)| {
            (
                expected_id,
                fetch_profile_with_client(&client, &probe_token, &probe_platform),
            )
        })
    } else {
        None
    };

    let prepared_envelope = result
        .as_ref()
        .ok()
        .and_then(|v| extract_market_envelope(&action, &path, write, v));

    let (pending_save, pending_clear_path, session_expired) = {
        let mut g = gate().lock().map_err(|_| crate::i18n_error::code("MARKET_GATE_LOCK_FAILED"))?;
        let epoch_matches =
            SESSION_EPOCH.load(std::sync::atomic::Ordering::SeqCst) == session_epoch;
        let mut pending_save = false;
        let mut pending_clear_path = None;
        let mut session_expired = false;

        if result.is_ok() {
            if let Some(new_token) = rotated {
                if epoch_matches && stage_rotated_token(&mut g, new_token).is_some() {
                    pending_save = true;
                }
            }
            if epoch_matches && action == "mine" {
                if let Some(state) = prepared_envelope
                    .as_ref()
                    .and_then(|env| env.get("data"))
                    .and_then(|d| listing_order_state(d).ok())
                {
                    g.verified_orders =
                        Some((session_epoch, platform.clone(), Instant::now(), state));
                }
            } else if epoch_matches
                && matches!(
                    action.as_str(),
                    "create" | "update" | "delete" | "close" | "update_group"
                )
            {
                apply_write_to_verified_order_state(
                    &mut g.verified_orders,
                    session_epoch,
                    &platform,
                    &action,
                    &key,
                    prepared_envelope.as_ref().and_then(|env| env.get("data")),
                );
            }
            if action == "update_group" {
                clear_opposite_group_write(&mut g.writes, &key, &platform, &body);
            }
            if matches!(
                action.as_str(),
                "create" | "update" | "delete" | "close" | "update_group"
            ) {
                evict_platform_order_book_cache(&mut g.cache, &platform);
            }
        } else {
            if write && epoch_matches {
                g.verified_orders = None;
            }
            if status == 401 && auth && !html && epoch_matches {
            if is_v2 {
                if g.session.is_some() {
                    session_expired = true;
                    pending_clear_path = expire_session_memory(&mut g);
                }
            } else if let Some((expected_id, probe_outcome)) = v1_probe {
                match probe_outcome {
                    Ok((profile, probe_rotated)) => {
                        if session_account_id(&profile).map(str::to_string) == expected_id {
                            if let Some(session) = g.session.as_mut() {
                                session.profile = profile;
                            }
                            g.last_token_refresh = Some(Instant::now());
                            if let Some(new_token) = probe_rotated {
                                if stage_rotated_token(&mut g, new_token).is_some() {
                                    pending_save = true;
                                }
                            }
                        }
                    }
                    Err(ProfileFetchError::Expired(_)) => {
                        if g.session.is_some() {
                            session_expired = true;
                            pending_clear_path = expire_session_memory(&mut g);
                        }
                    }
                    Err(ProfileFetchError::Transient(_)) => {}
                }
            }
            }
        }

        if write {
            if should_release_write_fingerprint(status, &result) {
                if g.writes.get(&fingerprint).is_some_and(|w| w.id == write_id) {
                    g.writes.remove(&fingerprint);
                }
            } else if let Some(entry) = g.writes.get_mut(&fingerprint) {
                if entry.id == write_id {
                    entry.in_flight = false;
                    entry.updated_at = Instant::now();
                }
            }
        }

        if !auth {
            if let Some(ref env) = prepared_envelope {
                insert_cache(&mut g.cache, ck, env.clone());
            }
        }

        (pending_save, pending_clear_path, session_expired)
    };

    if (action == "book" || (action == "book_top" && book_top_is_base)) && !session_expired {
        if prepared_envelope.is_some() {
            crate::price_feed::enqueue_public_refresh_hint(&key, &platform);
        }
    }

    if pending_save {
        persist_rotated_token_outside_gate(session_epoch);
    }
    if let Some(clear_path) = pending_clear_path {
        clear_expired_credentials_outside_gate(clear_path);
    }

    trace.response(status, html, &result);
    if session_expired {
        emit_session_changed();
        if let Err(message) = result {
            return Err(crate::i18n_error::with_params("MARKET_LOGIN_WITH_TRACE", json!({"detail": message, "traceId": trace.id()})));
        }
        return Err(crate::i18n_error::with_params("MARKET_SESSION_EXPIRED_TRACE", json!({"traceId": trace.id()})));
    }
    let _ = result.map_err(|e| crate::i18n_error::with_params("MARKET_LOGIN_WITH_TRACE", json!({"detail": e, "traceId": trace.id()})))?;
    prepared_envelope.ok_or_else(|| crate::i18n_error::code("MARKET_SCHEMA_CHANGED"))
}
#[tauri::command]
pub async fn market_request(
    action: String,
    key: String,
    platform: String,
    token: String,
    body: Value,
    force_refresh: Option<bool>,
    priority: Option<String>,
    crossplay: Option<bool>,
) -> Result<Value, String> {
    let bulk_priority = priority.as_deref() == Some("bulk");
    let cp = crossplay.unwrap_or(true);
    tauri::async_runtime::spawn_blocking(move || {
        request_scoped(
            action,
            key,
            platform,
            token,
            body,
            None,
            None,
            force_refresh.unwrap_or(false),
            bulk_priority,
            cp,
        )
    })
    .await
    .map_err(|_| crate::i18n_error::code("MARKET_TASK_FAILED"))?
}
#[tauri::command]
pub async fn market_request_scoped(
    action: String, key: String, platform: String, body: Value,
    expected_account: String, expected_platform: String, expected_generation: Option<u64>,
    expected_inventory:Option<Value>, expected_orders:Option<Value>, force_refresh:Option<bool>,
    priority: Option<String>, crossplay: Option<bool>, app:tauri::AppHandle,
) -> Result<Value, String> {
    let guards=match(expected_inventory,expected_orders){(Some(inventory),Some(orders))=>Some((app,inventory,orders)),(None,None)=>None,_=>return Err(crate::i18n_error::code("MARKET_BULK_GUARD_INVALID"))};
    let bulk_priority = priority.as_deref() == Some("bulk");
    let cp = crossplay.unwrap_or(true);
    tauri::async_runtime::spawn_blocking(move || request_scoped(action, key, platform, String::new(), body, Some((expected_account, expected_platform, expected_generation)),guards,force_refresh.unwrap_or(false), bulk_priority, cp))
        .await.map_err(|_| crate::i18n_error::code("MARKET_TASK_FAILED"))?
}
#[cfg(test)]
mod bulk_context_tests {
    use super::*;
    #[test] fn listing_guard_compares_quantities_prices_variants_and_rejects_malformed_orders(){
        let row=json!({"id":"1","itemId":"item","type":"sell","quantity":2,"platinum":7});
        let a=listing_order_state(&json!([row.clone()])).unwrap();
        assert_eq!(a,listing_order_state(&json!({"sell":[row.clone()],"buy":[]})).unwrap());
        for (key,value) in [("quantity",json!(3)),("platinum",json!(8)),("rank",json!(0)),("visible",json!(false))]{let mut changed=row.clone();changed[key]=value;assert_ne!(a,listing_order_state(&json!([changed])).unwrap());}
        assert!(listing_order_state(&json!([row.clone(),row])).is_err());
        assert!(listing_order_state(&json!({"sell":[]})).is_err());
        assert!(listing_order_state(&json!([{"id":"1","quantity":0}])).is_err());
    }

    #[test]
    fn listing_inventory_guard_allows_unrelated_sync_changes_and_blocks_relevant_decreases() {
        let guard = json!({
            "kind": "listing_parts_v1",
            "accountScope": "acc-1",
            "counts": { "part_a": 3 },
            "pendingRecipes": { "part_a": 0 },
            "favorites": [],
            "watchIds": ["set_a", "parent_a", "part_a"],
            "keepFavorites": true
        });
        let base = json!({
            "complete": true,
            "accountScope": "acc-1",
            "capturedAt": "2026-12-06T12:00:00Z",
            "counts": { "part_a": 3, "unrelated": 10 },
            "pendingRecipes": {},
            "favorites": []
        });
        assert!(listing_inventory_guard_matches(&base, &guard));

        let synced_unrelated = json!({
            "complete": true,
            "accountScope": "acc-1",
            "capturedAt": "2026-12-06T12:01:00Z",
            "counts": { "part_a": 4, "unrelated": 99 },
            "pendingRecipes": { "other_bp": 1 },
            "favorites": ["other_item"]
        });
        assert!(listing_inventory_guard_matches(&synced_unrelated, &guard));

        let decreased = json!({
            "complete": true,
            "accountScope": "acc-1",
            "counts": { "part_a": 2 },
            "pendingRecipes": {},
            "favorites": []
        });
        assert!(!listing_inventory_guard_matches(&decreased, &guard));

        let newly_pending = json!({
            "complete": true,
            "accountScope": "acc-1",
            "counts": { "part_a": 3 },
            "pendingRecipes": { "part_a": 1 },
            "favorites": []
        });
        assert!(!listing_inventory_guard_matches(&newly_pending, &guard));

        let newly_favorited = json!({
            "complete": true,
            "accountScope": "acc-1",
            "counts": { "part_a": 3 },
            "pendingRecipes": {},
            "favorites": ["parent_a"]
        });
        assert!(!listing_inventory_guard_matches(&newly_favorited, &guard));
    }

    #[test]
    fn reputation_is_explicit_positive_only_and_cannot_escape_partner_path() {
        assert_eq!(route("review","Tenno.Name").unwrap().1,"/v1/profile/tenno.name/review");
        assert!(route("review","../me").is_err());assert!(route("review","..").is_err());
        assert!(validate("review",&json!({"review_type":1,"text":"Thanks"})).is_ok());
        assert!(validate("review",&json!({"review_type":-1,"text":""})).is_err());
        assert!(validate("review",&json!({"review_type":1,"text":"x".repeat(501)})).is_err());
    }

    #[test]
    fn task_identity_uses_stable_id_and_refuses_changed_account_or_platform() {
        let profile = json!({"id":"stable-a", "slug":"slug-a", "ingameName":"Name"});
        assert_eq!(session_account_id(&profile), Some("stable-a"));
        assert!(authorize_context(&profile, "pc", "stable-a", "pc").is_ok());
        assert!(authorize_context(&profile, "pc", "stable-b", "pc").is_err());
        assert!(authorize_context(&profile, "xbox", "stable-a", "pc").is_err());
        assert!(authorize_context(&json!({}), "pc", "", "pc").is_err());
    }
    #[test]
    fn session_public_view_exposes_identity_but_not_token() {
        let session = Session { token:"SECRET".into(), platform:"pc".into(), profile:json!({"id":"a"}) };
        let view = session_view(Some(&session));
        assert_eq!(view["accountId"], "a"); assert!(!view.to_string().contains("SECRET"));
    }

    #[test]
    fn update_group_allows_only_expected_groups_and_visible_flag() {
        assert_eq!(route("update_group", "all").unwrap(), ("PATCH", "/v2/orders/group/all".into(), true));
        assert_eq!(route("update_group", "ungrouped").unwrap(), ("PATCH", "/v2/orders/group/ungrouped".into(), true));
        for bad in ["", "../all", "custom", "all/extra"] {
            assert!(route("update_group", bad).is_err(), "expected rejection for {bad}");
        }
        assert!(validate("update_group", &json!({"visible": true})).is_ok());
        assert!(validate("update_group", &json!({"visible": false})).is_ok());
        for bad in [
            json!(null),
            json!({}),
            json!({"visible": "true"}),
            json!({"visible": 1}),
            json!({"visible": true, "platinum": 10}),
        ] {
            assert!(validate("update_group", &bad).is_err(), "expected invalid body rejection for {bad}");
        }
    }

    #[test]
    fn clear_opposite_group_write_resets_only_inverted_visibility() {
        let mut writes = HashMap::new();
        let hide_fp = "update_group:all:pc:{\"visible\":false}".to_string();
        let show_fp = "update_group:all:pc:{\"visible\":true}".to_string();
        let other_fp = "update:o1:pc:{\"visible\":false}".to_string();
        writes.insert(hide_fp.clone(), WriteGuard { id: 1, in_flight: false, updated_at: Instant::now() });
        writes.insert(show_fp.clone(), WriteGuard { id: 2, in_flight: false, updated_at: Instant::now() });
        writes.insert(other_fp.clone(), WriteGuard { id: 3, in_flight: false, updated_at: Instant::now() });

        clear_opposite_group_write(&mut writes, "all", "pc", &json!({"visible": true}));
        assert!(!writes.contains_key(&hide_fp));
        assert!(writes.contains_key(&show_fp));
        assert!(writes.contains_key(&other_fp));
    }

    #[test]
    fn verified_order_state_cache_advances_deterministically_on_confirmed_writes_and_invalidates_on_ambiguity() {
        let row1 = json!({"id":"o1","itemId":"item_a","type":"sell","quantity":2,"platinum":15,"visible":true});
        let initial = listing_order_state(&json!([row1.clone()])).unwrap();
        let mut verified = Some((7u64, "pc".to_string(), Instant::now(), initial));

        // Confirmed create adds o2 cleanly and matches full listing_order_state([row1, row2]).
        let row2 = json!({"id":"o2","itemId":"item_b","type":"sell","quantity":1,"platinum":40,"visible":true});
        apply_write_to_verified_order_state(&mut verified, 7, "pc", "create", "", Some(&row2));
        let expected_after_create = listing_order_state(&json!([row1.clone(), row2.clone()])).unwrap();
        assert_eq!(verified.as_ref().unwrap().3, expected_after_create);

        // Confirmed update on o1 updates price/quantity cleanly.
        let row1_updated = json!({"id":"o1","itemId":"item_a","type":"sell","quantity":3,"platinum":18,"visible":true});
        apply_write_to_verified_order_state(&mut verified, 7, "pc", "update", "o1", Some(&row1_updated));
        let expected_after_update = listing_order_state(&json!([row1_updated.clone(), row2.clone()])).unwrap();
        assert_eq!(verified.as_ref().unwrap().3, expected_after_update);

        // Confirmed delete removes o2 cleanly.
        apply_write_to_verified_order_state(&mut verified, 7, "pc", "delete", "o2", None);
        let expected_after_delete = listing_order_state(&json!([row1_updated])).unwrap();
        assert_eq!(verified.as_ref().unwrap().3, expected_after_delete);

        // Group updates or malformed payloads fail closed by invalidating the cache.
        apply_write_to_verified_order_state(&mut verified, 7, "pc", "update_group", "all", None);
        assert!(verified.is_none());
    }
}
#[cfg(test)]
mod riven_tests {
    use super::*;
    fn listing() -> Value {
        json!({"visible":true,"private":false,"starting_price":100,"buyout_price":100,"minimal_reputation":0,"note":"","item":{"weapon_url_name":"torid","name":"Visi-crita","type":"riven","mastery_level":12,"mod_rank":8,"re_rolls":3,"polarity":"madurai","attributes":[{"url_name":"base_damage_/_melee_damage","value":123.4,"positive":true},{"url_name":"critical_chance","value":100.0,"positive":true}]}})
    }
    #[test]
    fn create_requires_valid_riven() {
        let mut b = listing();
        assert!(validate_auction("auction_create", &b).is_ok());
        b["item"]["mod_rank"] = json!(9);
        assert!(validate_auction("auction_create", &b).is_err());
        b = listing();
        b["item"]["attributes"][1]["url_name"] = json!("base_damage_/_melee_damage");
        assert!(validate_auction("auction_create", &b).is_err());
        b = listing();
        b["buyout_price"] = json!(90);
        assert!(validate_auction("auction_create", &b).is_err());
    }
    #[test]
    fn update_does_not_replace_item() {
        assert!(validate_auction("auction_update", &listing()).is_err());
        assert!(validate_auction("auction_update", &json!({"visible":false})).is_ok());
        assert!(validate_auction("auction_update", &json!({})).is_err());
        assert!(validate_auction("auction_close", &json!({})).is_ok());
    }
    #[test]
    fn search_whitelist_and_encoding() {
        let p = search_path(
            "torid",
            &json!({"positive_stats":["base_damage_/_melee_damage","critical_chance"],"buyout_policy":"direct"}),
        )
        .unwrap();
        assert!(p.contains("positive_stats=base_damage_%2F_melee_damage%2Ccritical_chance"));
        assert!(search_path("torid", &json!({"url":"https://evil.test"})).is_err());
        assert!(search_path("../auth", &json!({})).is_err());
    }
    #[test]
    fn session_view_never_returns_secret() {
        let s = Session {
            token: "TOP_SECRET".into(),
            platform: "pc".into(),
            profile: json!({"slug":"example","ingameName":"Example","verification":true}),
        };
        let v = session_view(Some(&s));
        assert_eq!(v["connected"], true);
        assert!(!v.to_string().contains("TOP_SECRET"));
        assert!(token_check("JWT abc\r\ndef").is_err());
    }
    #[test]
    fn auction_routes_use_observed_v1_contract() {
        assert_eq!(route("auction_close", "abc").unwrap().0, "PUT");
        assert_eq!(
            route("auction_update", "abc").unwrap().1,
            "/v1/auctions/entry/abc"
        );
        assert!(route("auction_delete", "abc").is_err());
    }
    #[test]
    fn auctions_mine_profile_slug_allows_dots_and_rejects_traversal() {
        assert_eq!(
            auctions_mine_path(&json!({"slug": "Tenno.Prime-01_x"})).unwrap(),
            "/v1/profile/Tenno.Prime-01_x/auctions"
        );
        assert_eq!(
            auctions_mine_path(&json!({"slug": "  dot.user  "})).unwrap(),
            "/v1/profile/dot.user/auctions"
        );
        assert_eq!(
            profile_slug(&"a".repeat(100)).unwrap().len(),
            100
        );
        let too_long = "a".repeat(101);
        for bad in [
            "",
            "   ",
            ".",
            "..",
            "../admin",
            "a/b",
            "a\\b",
            "bad slug",
            "slug?x=1",
            "slug#frag",
            too_long.as_str(),
        ] {
            assert!(
                profile_slug(bad).is_err(),
                "expected profile_slug rejection for {bad:?}"
            );
            assert!(
                auctions_mine_path(&json!({"slug": bad})).is_err(),
                "expected auctions_mine_path rejection for {bad:?}"
            );
        }
        assert!(auctions_mine_path(&json!({})).is_err());
    }
}
#[cfg(test)]
mod permission_tests {
    use super::*;
    #[test]
    fn real_slash_attributes_are_values_not_paths() {
        for slug in [
            "base_damage_/_melee_damage",
            "fire_rate_/_attack_speed",
            "future_new_stat",
            "damage-to-murmur_2",
        ] {
            assert!(attribute_slug(slug).is_ok(), "expected valid slug: {slug}");
            if slug.contains('/') {
                assert!(segment(slug).is_err());
                let p = search_path("torid", &json!({"positive_stats":[slug]})).unwrap();
                assert!(p.contains("%2F"));
            }
        }
        let too_long = "a".repeat(81);
        for bad in [
            "",
            "../../auth",
            "/leading",
            "trailing/",
            "double//slash",
            "UpperCase",
            "has space",
            "has,comma",
            "ctrl\nchar",
            "中文",
            too_long.as_str(),
        ] {
            assert!(attribute_slug(bad).is_err(), "expected invalid slug: {bad:?}");
        }
        assert!(platform_check("mobile").is_ok());
        assert!(platform_check("invalid").is_err());
    }
    #[test]
    fn read_permission_does_not_require_verification() {
        assert!(authorize_profile(&json!({}), false).is_ok());
        assert!(authorize_profile(&json!({"verification":false}), false).is_ok());
        assert_eq!(
            authorize_profile(&json!({}), true).unwrap_err(),
            "ERR::MARKET_VERIFICATION_UNKNOWN"
        );
        assert!(authorize_profile(&json!({"verification":false}), true).is_err());
        assert!(authorize_profile(&json!({"verification":true}), true).is_ok());
        let s = Session {
            token: "secret".into(),
            platform: "pc".into(),
            profile: json!({"slug":"example"}),
        };
        assert!(session_view(Some(&s))["verified"].is_null());
        assert!(session_view(Some(&s))["verificationReason"].is_string());
    }
}

#[cfg(test)]
mod async_session_tests {
    #[test]
    fn async_session_first_load_is_safe() {
        // Run this filtered test in a fresh process to exercise OnceLock initialization.
        tauri::async_runtime::block_on(async {
            assert_eq!(super::read_session(None).await.unwrap()["connected"], false);
            assert_eq!(super::logout(None).await.unwrap()["connected"], false);
        });
    }
}

#[cfg(test)] mod rejection_tests {
    use super::*;
    #[test] fn forbidden_errors_keep_machine_reason_without_inventing_verification_failure(){
        let error=http_error(403,&json!({"error":{"request":["app.errors.forbidden"]}}),false);
        assert!(error.contains("app.errors.forbidden"));assert!(!error.contains("MARKET_HTTP_NOT_VERIFIED"));
        assert!(http_error(403,&json!({"error":{"request":["app.errors.notVerified"]}}),false).starts_with("ERR::MARKET_HTTP_NOT_VERIFIED::"));
        assert!(http_error(403,&Value::Null,true).starts_with("ERR::MARKET_HTTP_WAF_BLOCKED::"));
        let secret="synthetic-private-jwt";let error=http_error(403,&json!({"error":{"request":[secret],"inputs":{"password":secret,"platinum":"app.field.tooSmall"}},"message":secret}),false);
        assert!(!error.contains(secret));assert!(error.contains("platinum: app.field.tooSmall"));
    }
    #[test] fn only_definite_rejections_release_write_deduplication(){
        for status in [400,401,403,404,405,409,410,413,415,422,429]{assert!(definite_rejection(status));}
        for status in [200,408,500,502,503,504]{assert!(!definite_rejection(status));}
    }

    #[test]
    fn retry_after_header_parses_and_clamps_bounds() {
        let mut headers = reqwest::header::HeaderMap::new();
        assert_eq!(retry_after_seconds(&headers), 10);

        headers.insert(reqwest::header::RETRY_AFTER, "5".parse().unwrap());
        assert_eq!(retry_after_seconds(&headers), 5);

        headers.insert(reqwest::header::RETRY_AFTER, "0".parse().unwrap());
        assert_eq!(retry_after_seconds(&headers), 1);

        headers.insert(reqwest::header::RETRY_AFTER, "9999".parse().unwrap());
        assert_eq!(retry_after_seconds(&headers), 3600);

        headers.insert(reqwest::header::RETRY_AFTER, "Wed, 21 Oct 2026 07:28:00 GMT".parse().unwrap());
        assert_eq!(retry_after_seconds(&headers), 10);
    }
}

#[cfg(all(test,windows))] mod remembered_session_tests {
    #[test] fn update_flush_restores_missing_record_and_new_gateway_recovers_it(){
        let (mut g,path)=fixture();remember_session(&mut g,path.clone(),true);
        crate::market_credentials::clear(&path).unwrap();
        prepare_session_update(&g,&path).unwrap();
        let mut restarted=new_gateway();restore_session_with(&mut restarted,Some(path.clone()),connected);
        assert!(restarted.session.is_some());assert!(restarted.remembered);
        logout_inner(&mut restarted,None).unwrap();std::fs::remove_dir(path.parent().unwrap()).unwrap();
    }
    #[test] fn update_does_not_persist_opted_out_sessions(){
        let (g,path)=fixture();prepare_session_update(&g,&path).unwrap();assert!(!path.exists());
    }
    #[test] fn update_blocks_if_remembered_record_cannot_be_read_or_written(){
        let (mut g,path)=fixture();remember_session(&mut g,path.clone(),true);
        g.session=None;crate::market_credentials::clear(&path).unwrap();
        assert!(prepare_session_update(&g,&path).is_err());
        std::fs::remove_dir(path.parent().unwrap()).unwrap();
    }
    use super::*;
    static TEST_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    fn fixture()->(Gateway,PathBuf){
        let seq=TEST_SEQ.fetch_add(1,std::sync::atomic::Ordering::Relaxed);
        let directory=std::env::temp_dir().join(format!("wm-session-state-{}-{}-{seq}",std::process::id(),chrono::Utc::now().timestamp_nanos_opt().unwrap()));
        let path=crate::market_credentials::path(&directory);let mut g=new_gateway();
        g.session=Some(Session{token:"synthetic-native-only-token".into(),platform:"pc".into(),profile:json!({"id":"fixture-user","slug":"fixture-user","verification":true})});
        (g,path)
    }
    fn connected(g:&mut Gateway,token:String,platform:String)->Result<Value,ProfileFetchError>{
        assert_eq!(token,"synthetic-native-only-token");assert_eq!(platform,"pc");
        g.session=Some(Session{token,platform,profile:json!({"id":"fixture-user","slug":"fixture-user","verification":true})});Ok(session_view(g.session.as_ref()))
    }
    #[test] fn remember_opt_out_and_logout_clear_only_the_encrypted_session(){
        let (mut g,path)=fixture();remember_session(&mut g,path.clone(),true);assert!(g.remembered);assert!(path.exists());
        let view=session_status(&g).to_string();assert!(!view.contains("synthetic-native-only-token"));assert!(!view.contains("password"));
        remember_session(&mut g,path.clone(),false);assert!(!path.exists());assert!(!g.remembered);assert!(g.session.is_some());
        remember_session(&mut g,path.clone(),true);let view=logout_inner(&mut g,None).unwrap();assert_eq!(view["connected"],false);assert!(!path.exists());
        std::fs::remove_dir(path.parent().unwrap()).unwrap();
    }
    #[test] fn saved_login_is_validated_once_and_network_failure_preserves_it_for_retry(){
        let (mut g,path)=fixture();remember_session(&mut g,path.clone(),true);
        let mut restored=new_gateway();restore_session_with(&mut restored,Some(path.clone()),|_,_,_|Err(ProfileFetchError::Transient("账户校验连接失败".into())));
        assert!(restored.session.is_none());assert!(restored.remembered);assert_eq!(restored.restore_failures,1);assert_eq!(session_status(&restored)["platform"],"pc");assert!(path.exists());
        restore_session_with(&mut restored,None,|_,_,_|panic!("transient failure must be throttled"));
        restored.restore_attempt=None;restore_session_with(&mut restored,None,connected);assert!(restored.session.is_some());assert_eq!(restored.restore_failures,0);assert!(restored.session_error.is_none());
        restore_session_with(&mut restored,None,|_,_,_|panic!("connected session must not reconnect"));
        logout_inner(&mut restored,None).unwrap();std::fs::remove_dir(path.parent().unwrap()).unwrap();
    }
    #[test] fn logout_never_restores_a_saved_login_when_file_removal_fails(){
        let (mut g,path)=fixture();std::fs::create_dir_all(&path).unwrap();g.credential_path=Some(path.clone());
        assert!(logout_inner(&mut g,None).is_err());assert!(g.session.is_none());assert!(!g.restore_allowed);assert!(g.session_error.is_some());
        g.restore_attempt=None;restore_session_with(&mut g,Some(path.clone()),|_,_,_|panic!("logout must not auto-authenticate"));
        std::fs::remove_dir(&path).unwrap();std::fs::remove_dir(path.parent().unwrap()).unwrap();
    }
    #[test] fn expired_saved_login_is_removed_without_repeated_authentication(){
        let (mut g,path)=fixture();remember_session(&mut g,path.clone(),true);
        let mut restored=new_gateway();restore_session_with(&mut restored,Some(path.clone()),|_,_,_|Err(ProfileFetchError::Expired("市场 HTTP 401：expired".into())));
        assert!(restored.session.is_none());assert!(!restored.remembered);assert!(!path.exists());assert_eq!(restored.session_error.as_deref(),Some("ERR::MARKET_SAVED_SESSION_EXPIRED"));
        std::fs::remove_dir(path.parent().unwrap()).unwrap();
    }
    #[test]
    fn session_and_profile_errors_use_structured_i18n_codes_without_cjk() {
        let wrapped = format_profile_trace_error(
            crate::i18n_error::with_params(
                "MARKET_HTTP_SESSION_EXPIRED",
                json!({ "status": 401, "detail": "" }),
            ),
            "trace-42",
        );
        assert!(wrapped.starts_with("ERR::MARKET_LOGIN_WITH_TRACE::"));
        let json_part = wrapped.strip_prefix("ERR::MARKET_LOGIN_WITH_TRACE::").unwrap();
        let parsed: Value = serde_json::from_str(json_part).unwrap();
        assert_eq!(parsed["traceId"], "trace-42");
        assert!(parsed["detail"]
            .as_str()
            .unwrap()
            .starts_with("ERR::MARKET_HTTP_SESSION_EXPIRED::"));
        assert!(!wrapped.chars().any(|c| ('\u{3400}'..='\u{9fff}').contains(&c)));

        let (mut g, path) = fixture();
        remember_session(&mut g, path.clone(), true);
        let epoch = AtomicU64::new(1);
        expire_session_memory_on(&mut g, &epoch, false);
        assert_eq!(g.session_error.as_deref(), Some("ERR::MARKET_SESSION_EXPIRED"));

        let mut restored = new_gateway();
        restore_session_with(&mut restored, Some(path.clone()), |_, _, _| {
            Err(ProfileFetchError::Transient(crate::i18n_error::code(
                "MARKET_PROFILE_CONNECT_FAILED",
            )))
        });
        assert!(restored
            .session_error
            .as_deref()
            .unwrap()
            .starts_with("ERR::MARKET_SESSION_RESTORE_FAILED::"));

        let (mut g2, _) = fixture();
        let err = refresh_connected_session_with(&mut g2, |_, _, _| {
            Ok((
                json!({"id":"different-user","slug":"different-user","verification":true}),
                None,
            ))
        })
        .unwrap_err();
        match err {
            ProfileFetchError::Transient(msg) => {
                assert_eq!(msg, "ERR::MARKET_SESSION_ACCOUNT_CHANGED");
            }
            ProfileFetchError::Expired(_) => panic!("expected transient account changed error"),
        }

        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_dir(path.parent().unwrap());
    }
    #[test] fn rotated_token_from_profile_and_api_persists_without_dropping_presence(){
        let mut headers = reqwest::header::HeaderMap::new();
        headers.insert(reqwest::header::AUTHORIZATION, "JWT rotated-header-jwt".parse().unwrap());
        assert_eq!(extract_rotated_token(&headers).as_deref(), Some("rotated-header-jwt"));
        headers.insert(reqwest::header::AUTHORIZATION, "jwt lower-jwt".parse().unwrap());
        assert_eq!(extract_rotated_token(&headers).as_deref(), Some("lower-jwt"));
        headers.insert(reqwest::header::AUTHORIZATION, "Bearer bearer-tok".parse().unwrap());
        assert_eq!(extract_rotated_token(&headers).as_deref(), Some("bearer-tok"));
        headers.insert(reqwest::header::AUTHORIZATION, "JWT   ".parse().unwrap());
        assert!(extract_rotated_token(&headers).is_none());
        headers.insert(reqwest::header::AUTHORIZATION, "Bearer".parse().unwrap());
        assert!(extract_rotated_token(&headers).is_none());

        let (mut g,path)=fixture();
        remember_session(&mut g,path.clone(),true);
        g.cache.insert("pc/v2/items".into(), (Instant::now(), json!({"ok":true})));

        // Rotate via keepalive profile refresh: session and cache stay intact,
        // and the new token is persisted immediately to wm-session.dpapi.
        refresh_connected_session_with(&mut g, |_,_,_| {
            Ok((json!({"id":"fixture-user","slug":"fixture-user","verification":true}), Some("rotated-keepalive-token".into())))
        }).unwrap();
        assert!(g.cache.contains_key("pc/v2/items"));
        assert!(g.remembered);
        assert!(g.last_token_refresh.is_some());
        assert_eq!(g.session.as_ref().unwrap().token, "rotated-keepalive-token");
        assert_eq!(crate::market_credentials::load(&path).unwrap().unwrap().token, "rotated-keepalive-token");

        // Flush for update preserves the rotated token.
        prepare_session_update(&g,&path).unwrap();
        assert_eq!(crate::market_credentials::load(&path).unwrap().unwrap().token, "rotated-keepalive-token");

        // Simulated restart/upgrade: new Gateway restores rotated token and rotates again during connect.
        let mut restarted=new_gateway();
        restore_session_with(&mut restarted, Some(path.clone()), |gateway, tok, plat| {
            assert_eq!(tok, "rotated-keepalive-token");
            gateway.session = Some(Session {
                token: "rotated-at-restore-token".into(),
                platform: plat,
                profile: json!({"id":"fixture-user","slug":"fixture-user","verification":true}),
            });
            Ok(session_view(gateway.session.as_ref()))
        });
        assert_eq!(restarted.session.as_ref().unwrap().token, "rotated-at-restore-token");
        assert_eq!(crate::market_credentials::load(&path).unwrap().unwrap().token, "rotated-at-restore-token");

        logout_inner(&mut restarted,None).unwrap();
        std::fs::remove_dir(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn restore_and_refresh_drop_gate_lock_during_http_and_prevent_stampede() {
        let (_, path) = fixture();
        crate::market_credentials::save(
            &path,
            &crate::market_credentials::SavedSession {
                token: "restore-tok".into(),
                platform: "pc".into(),
            },
        )
        .unwrap();

        let test_gate = std::sync::Arc::new(Mutex::new(new_gateway()));
        let epoch_counter = std::sync::Arc::new(AtomicU64::new(1));
        let fetch_calls = std::sync::Arc::new(AtomicU64::new(0));
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let release_rx = std::sync::Arc::new(Mutex::new(release_rx));

        let g1 = std::sync::Arc::clone(&test_gate);
        let e1 = std::sync::Arc::clone(&epoch_counter);
        let c1 = std::sync::Arc::clone(&fetch_calls);
        let p1 = path.clone();
        let rx1 = std::sync::Arc::clone(&release_rx);
        let t1 = std::thread::spawn(move || {
            restore_session_with_gate(&g1, &e1, false, Some(p1), true, |_, _, _| {
                c1.fetch_add(1, Ordering::SeqCst);
                entered_tx.send(()).unwrap();
                rx1.lock().unwrap().recv().unwrap();
                Ok((
                    json!({"id":"u1","slug":"u1","verification":true}),
                    Some("rotated-tok".into()),
                ))
            });
        });

        entered_rx.recv().unwrap();
        // Gate lock MUST NOT be held while HTTP fetch is in flight.
        {
            let guard = test_gate.try_lock().expect("gate lock must be free during HTTP");
            assert!(guard.restore_in_flight);
        }
        // Concurrent restore must not stampede.
        restore_session_with_gate(&test_gate, &epoch_counter, false, None, true, |_, _, _| {
            panic!("concurrent restore should be suppressed while restore_in_flight")
        });
        assert_eq!(fetch_calls.load(Ordering::SeqCst), 1);

        release_tx.send(()).unwrap();
        t1.join().unwrap();

        {
            let guard = test_gate.lock().unwrap();
            assert!(!guard.restore_in_flight);
            assert_eq!(guard.session.as_ref().unwrap().token, "rotated-tok");
        }
        assert_eq!(
            crate::market_credentials::load(&path).unwrap().unwrap().token,
            "rotated-tok"
        );

        // Now test refresh_connected_session_with_gate: lock free during HTTP, no stampede,
        // and epoch change aborts commit.
        let (entered2_tx, entered2_rx) = mpsc::channel();
        let (release2_tx, release2_rx) = mpsc::channel();
        let g2 = std::sync::Arc::clone(&test_gate);
        let e2 = std::sync::Arc::clone(&epoch_counter);
        let t2 = std::thread::spawn(move || {
            refresh_connected_session_with_gate(&g2, &e2, false, |_, _, _| {
                entered2_tx.send(()).unwrap();
                release2_rx.recv().unwrap();
                Ok((
                    json!({"id":"u1","slug":"u1","verification":true}),
                    Some("stale-refresh-tok".into()),
                ))
            })
            .unwrap();
        });
        entered2_rx.recv().unwrap();
        {
            let guard = test_gate.try_lock().expect("gate lock must be free during refresh HTTP");
            assert!(guard.refresh_in_flight);
        }
        refresh_connected_session_with_gate(&test_gate, &epoch_counter, false, |_, _, _| {
            panic!("concurrent refresh should be suppressed while refresh_in_flight")
        })
        .unwrap();
        // Simulate session epoch change (e.g. logout/login) while refresh HTTP was in flight.
        epoch_counter.fetch_add(1, Ordering::SeqCst);
        release2_tx.send(()).unwrap();
        t2.join().unwrap();
        {
            let guard = test_gate.lock().unwrap();
            assert!(!guard.refresh_in_flight);
            assert_eq!(guard.session.as_ref().unwrap().token, "rotated-tok");
        }

        crate::market_credentials::clear(&path).unwrap();
        std::fs::remove_dir(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn expire_session_for_epoch_only_expires_matching_epoch_and_clears_dpapi() {
        let (mut g, path) = fixture();
        remember_session(&mut g, path.clone(), true);
        let test_gate = Mutex::new(g);
        let epoch_counter = AtomicU64::new(5);

        // Mismatched epoch must be a no-op.
        assert!(!expire_session_for_epoch_on(&test_gate, &epoch_counter, false, 4));
        assert!(test_gate.lock().unwrap().session.is_some());
        assert!(path.exists());

        // Matching epoch expires memory, bumps epoch, and clears DPAPI file outside lock.
        assert!(expire_session_for_epoch_on(&test_gate, &epoch_counter, false, 5));
        {
            let guard = test_gate.lock().unwrap();
            assert!(guard.session.is_none());
            assert!(!guard.remembered);
            assert!(!guard.restore_allowed);
        }
        assert_eq!(epoch_counter.load(Ordering::SeqCst), 6);
        assert!(!path.exists());

        std::fs::remove_dir(path.parent().unwrap()).unwrap();
    }
}

#[cfg(test)] mod http_rejection_tests {
    use super::*;
    #[cfg(windows)]
    static TEST_401_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    #[cfg(windows)]
    fn temp_seq_401() -> u64 { TEST_401_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed) }
    fn http_response_with(status:u16,content_type:&str,extra_header:Option<&str>,body:&str)->reqwest::blocking::Response{
        use std::io::{Read,Write};
        let listener=std::net::TcpListener::bind("127.0.0.1:0").unwrap();let address=listener.local_addr().unwrap();
        let body=body.to_string();
        let content_type=content_type.to_string();
        let extra=extra_header.map(|h|format!("{h}\r\n")).unwrap_or_default();
        let server=std::thread::spawn(move||{let(mut stream,_)=listener.accept().unwrap();let mut input=[0;4096];stream.read(&mut input).unwrap();write!(stream,"HTTP/1.1 {status} Test\r\nContent-Type: {content_type}\r\n{extra}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();});
        let response=reqwest::blocking::Client::builder().no_proxy().build().unwrap().get(format!("http://{address}")).send().unwrap();server.join().unwrap();response
    }
    fn http_response(status:u16,body:&str)->reqwest::blocking::Response{
        http_response_with(status,"application/json",None,body)
    }
    #[test] fn real_http_refusal_releases_dedup_but_server_failure_keeps_the_guard(){
        let mut g=new_gateway();let key="synthetic-order";g.writes.insert(key.into(),WriteGuard::new(1));
        let refused=http_response(403,r#"{"data":null,"error":{"request":["app.errors.forbidden"]}}"#);
        assert!(handle_market_response(&mut g,true,true,true,key,refused).unwrap_err().contains("app.errors.forbidden"));assert!(!g.writes.contains_key(key));
        g.writes.insert(key.into(),WriteGuard::new(2));let unknown=http_response(503,"{}");
        assert!(handle_market_response(&mut g,true,true,true,key,unknown).is_err());assert!(g.writes.contains_key(key));
    }
    #[test] fn successful_write_clears_dedup_while_uncertain_outcome_retains_it(){
        let mut g = new_gateway();
        let key = "create:item:pc:{}";

        // 2xx success releases the write fingerprint immediately.
        g.writes.insert(key.into(), WriteGuard::new(1));
        let ok = http_response(200, r#"{"data":{"id":"order-1"}}"#);
        assert!(handle_market_response(&mut g, false, true, true, key, ok).is_ok());
        assert!(!g.writes.contains_key(key));

        // 2xx business rejection (`ERR::MARKET_BUSINESS_REJECTED`) also releases the write fingerprint.
        g.writes.insert(key.into(), WriteGuard::new(2));
        let biz_err = http_response(200, r#"{"error":{"request":["app.errors.orderLimit"]}}"#);
        assert!(handle_market_response(&mut g, false, true, true, key, biz_err)
            .unwrap_err()
            .starts_with("ERR::MARKET_BUSINESS_REJECTED"));
        assert!(!g.writes.contains_key(key));

        // 2xx with unreadable/malformed body is uncertain -> retains 30s dedup guard.
        g.writes.insert(key.into(), WriteGuard::new(3));
        let malformed_200 = http_response(200, "not-json");
        assert!(handle_market_response(&mut g, false, true, true, key, malformed_200).is_err());
        assert!(g.writes.contains_key(key));

        // 500 server error is uncertain -> retains 30s dedup guard.
        g.writes.insert(key.into(), WriteGuard::new(4));
        let server_err = http_response(500, "{}");
        assert!(handle_market_response(&mut g, false, true, true, key, server_err).is_err());
        assert!(g.writes.contains_key(key));
    }
    #[test] fn session_status_exposes_restoring_and_weapon_slug_allows_parentheses() {
        let mut g = new_gateway();
        g.restore_in_flight = true;
        assert_eq!(session_status(&g)["restoring"], json!(true));
        assert!(weapon_slug("dark_split_sword_(dual_swords)").is_ok());
        assert!(weapon_slug("../escape").is_err());
        assert!(weapon_slug("bad/path").is_err());
        let p = search_path("dark_split_sword_(dual_swords)", &json!({})).unwrap();
        assert!(p.contains("weapon_url_name=dark_split_sword"));
    }
    #[test] fn listing_inventory_guard_verifies_optional_upgrade_ranks() {
        let expected = json!({
            "kind": "listing_parts_v1",
            "accountScope": "acct-1",
            "counts": {},
            "pendingRecipes": {},
            "favorites": [],
            "watchIds": ["/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod"],
            "keepFavorites": true,
            "upgradeRanks": {
                "/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod": { "0": 5, "10": 2 }
            }
        });
        let ok_current = json!({
            "complete": true,
            "accountScope": "acct-1",
            "counts": {},
            "pendingRecipes": {},
            "favorites": [],
            "upgradeCountsByRank": {
                "/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod": { "0": 5, "10": 3 }
            }
        });
        assert!(listing_inventory_guard_matches(&ok_current, &expected));

        let dropped_r10 = json!({
            "complete": true,
            "accountScope": "acct-1",
            "counts": {},
            "pendingRecipes": {},
            "favorites": [],
            "upgradeCountsByRank": {
                "/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod": { "0": 5, "10": 1 }
            }
        });
        assert!(!listing_inventory_guard_matches(&dropped_r10, &expected));
    }
    #[test] fn write_guard_blocks_while_in_flight_past_ttl_and_preserves_newer_id() {
        let mut g = new_gateway();
        let fp = "create::pc:{\"itemId\":\"a\"}".to_string();
        g.writes.insert(
            fp.clone(),
            WriteGuard {
                id: 1,
                in_flight: true,
                updated_at: Instant::now() - Duration::from_secs(31),
            },
        );
        assert!(g.writes.get(&fp).is_some_and(WriteGuard::blocks));
        g.writes.insert(fp.clone(), WriteGuard::new(2));
        if g.writes.get(&fp).is_some_and(|w| w.id == 1) {
            g.writes.remove(&fp);
        }
        assert_eq!(g.writes.get(&fp).map(|w| w.id), Some(2));
    }
    #[test] fn write_evicts_only_matching_platform_order_book_cache_entries(){
        let mut cache = HashMap::new();
        let now = Instant::now();
        cache.insert("pc/v2/items".into(), (now, json!({"data": []})));
        cache.insert("pc/v2/orders/item/nikana_prime_set".into(), (now, json!({"data": []})));
        cache.insert("pc:cp=1:/v2/orders/item/glaive_prime_set".into(), (now, json!({"data": []})));
        cache.insert("pc:cp=0:/v2/orders/item/ash_prime_set/top?rank=0".into(), (now, json!({"data": []})));
        cache.insert("ps4/v2/orders/item/nikana_prime_set".into(), (now, json!({"data": []})));
        cache.insert("ps4:cp=1:/v2/orders/item/nikana_prime_set".into(), (now, json!({"data": []})));

        evict_platform_order_book_cache(&mut cache, "pc");

        assert!(cache.contains_key("pc/v2/items"));
        assert!(!cache.contains_key("pc/v2/orders/item/nikana_prime_set"));
        assert!(!cache.contains_key("pc:cp=1:/v2/orders/item/glaive_prime_set"));
        assert!(!cache.contains_key("pc:cp=0:/v2/orders/item/ash_prime_set/top?rank=0"));
        assert!(cache.contains_key("ps4/v2/orders/item/nikana_prime_set"));
        assert!(cache.contains_key("ps4:cp=1:/v2/orders/item/nikana_prime_set"));
    }
    #[cfg(windows)]
    #[test] fn html_401_and_v1_401_do_not_wipe_saved_session(){
        let seq = temp_seq_401();
        let directory=std::env::temp_dir().join(format!("wm-session-401-{}-{}-{seq}",std::process::id(),chrono::Utc::now().timestamp_nanos_opt().unwrap()));
        let path=crate::market_credentials::path(&directory);
        let mut g=new_gateway();
        g.session=Some(Session{token:"original-token".into(),platform:"pc".into(),profile:json!({"id":"u1","slug":"u1","verification":true})});
        remember_session(&mut g,path.clone(),true);

        // Authenticated 2xx response with rotated Authorization header updates disk DPAPI store.
        let rotated_resp=http_response_with(200,"application/json",Some("Authorization: JWT api-rotated-token"),r#"{"data":[]}"#);
        assert!(handle_market_response_with(&mut g,true,true,false,"k",rotated_resp,|_,_,_|unreachable!()).is_ok());
        assert_eq!(g.session.as_ref().unwrap().token,"api-rotated-token");
        assert_eq!(crate::market_credentials::load(&path).unwrap().unwrap().token,"api-rotated-token");

        // HTML 401 (proxy / Cloudflare block) must NOT expire session or delete DPAPI file.
        let html_401=http_response_with(401,"text/html; charset=utf-8",None,"<html>blocked</html>");
        let err=handle_market_response_with(&mut g,true,true,false,"k",html_401,|_,_,_|unreachable!()).unwrap_err();
        assert!(err.starts_with("ERR::MARKET_HTTP_WAF_BLOCKED"));
        assert!(g.session.is_some());
        assert!(g.remembered);
        assert!(path.exists());

        // Legacy /v1/ 401 when /v2/me probe succeeds must NOT delete DPAPI file.
        let v1_401_ok=http_response(401,r#"{"error":"legacy"}"#);
        assert!(handle_market_response_with(&mut g,true,false,false,"k",v1_401_ok,|_,_,_|{
            Ok((json!({"id":"u1","slug":"u1","verification":true}),Some("probe-rotated-token".into())))
        }).is_err());
        assert!(g.session.is_some());
        assert_eq!(g.session.as_ref().unwrap().token,"probe-rotated-token");
        assert!(path.exists());

        // Legacy /v1/ 401 when /v2/me probe fails transiently must NOT delete DPAPI file.
        let v1_401_transient=http_response(401,r#"{"error":"legacy"}"#);
        assert!(handle_market_response_with(&mut g,true,false,false,"k",v1_401_transient,|_,_,_|{
            Err(ProfileFetchError::Transient("network".into()))
        }).is_err());
        assert!(g.session.is_some());
        assert!(path.exists());

        // Legacy /v1/ 401 when /v2/me confirms Expired MUST expire session and remove DPAPI file.
        let v1_401_expired=http_response(401,r#"{"error":"expired"}"#);
        assert!(handle_market_response_with(&mut g,true,false,false,"k",v1_401_expired,|_,_,_|{
            Err(ProfileFetchError::Expired("401".into()))
        }).is_err());
        assert!(g.session.is_none());
        assert!(!g.remembered);
        assert!(!path.exists());

        std::fs::remove_dir(path.parent().unwrap()).unwrap();
    }

    #[test] fn html_401_and_v1_401_do_not_wipe_in_memory_session(){
        let mut g=new_gateway();
        g.session=Some(Session{token:"original-token".into(),platform:"pc".into(),profile:json!({"id":"u1","slug":"u1","verification":true})});

        // Authenticated 2xx response with rotated Authorization header rotates in-memory token.
        let rotated_resp=http_response_with(200,"application/json",Some("Authorization: JWT api-rotated-token"),r#"{"data":[]}"#);
        assert!(handle_market_response_with(&mut g,true,true,false,"k",rotated_resp,|_,_,_|unreachable!()).is_ok());
        assert_eq!(g.session.as_ref().unwrap().token,"api-rotated-token");

        // HTML 401 (proxy / Cloudflare block) must NOT expire session.
        let html_401=http_response_with(401,"text/html; charset=utf-8",None,"<html>blocked</html>");
        let err=handle_market_response_with(&mut g,true,true,false,"k",html_401,|_,_,_|unreachable!()).unwrap_err();
        assert!(err.starts_with("ERR::MARKET_HTTP_WAF_BLOCKED"));
        assert!(g.session.is_some());

        // Legacy /v1/ 401 when /v2/me probe succeeds rotates token and preserves session.
        let v1_401_ok=http_response(401,r#"{"error":"legacy"}"#);
        assert!(handle_market_response_with(&mut g,true,false,false,"k",v1_401_ok,|_,_,_|{
            Ok((json!({"id":"u1","slug":"u1","verification":true}),Some("probe-rotated-token".into())))
        }).is_err());
        assert!(g.session.is_some());
        assert_eq!(g.session.as_ref().unwrap().token,"probe-rotated-token");

        // Legacy /v1/ 401 when /v2/me probe fails transiently preserves session.
        let v1_401_transient=http_response(401,r#"{"error":"legacy"}"#);
        assert!(handle_market_response_with(&mut g,true,false,false,"k",v1_401_transient,|_,_,_|{
            Err(ProfileFetchError::Transient("network".into()))
        }).is_err());
        assert!(g.session.is_some());

        // Legacy /v1/ 401 when /v2/me probe confirms Expired MUST expire session.
        let v1_401_expired=http_response(401,r#"{"error":"expired"}"#);
        assert!(handle_market_response_with(&mut g,true,false,false,"k",v1_401_expired,|_,_,_|{
            Err(ProfileFetchError::Expired("401".into()))
        }).is_err());
        assert!(g.session.is_none());
    }

    #[test]
    fn cache_evicts_expired_then_oldest_non_items_while_preserving_items() {
        let mut cache = HashMap::new();
        let now = Instant::now();
        cache.insert("pc/v2/items".into(), (now, json!({"data": "catalog"})));
        if let Some(expired_at) = now.checked_sub(Duration::from_secs(120)) {
            for i in 0..10 {
                cache.insert(
                    format!("pc/v2/orders/item/expired_{i}"),
                    (expired_at, json!({"i": i})),
                );
            }
            for i in 0..89 {
                cache.insert(
                    format!("pc/v2/orders/item/fresh_{i}"),
                    (now, json!({"i": i})),
                );
            }
            assert_eq!(cache.len(), 100);
            insert_cache(
                &mut cache,
                "pc/v2/orders/item/trigger".into(),
                json!({"trigger": true}),
            );
            assert!(cache.contains_key("pc/v2/items"));
            assert!(!cache.contains_key("pc/v2/orders/item/expired_0"));
            assert_eq!(cache.len(), 91);
            cache.clear();
            cache.insert("pc/v2/items".into(), (now, json!({"data": "catalog"})));
        }

        std::thread::sleep(Duration::from_millis(5));
        let oldest_book_at = Instant::now();
        cache.insert(
            "pc/v2/orders/item/oldest_book".into(),
            (oldest_book_at, json!({"oldest": true})),
        );
        std::thread::sleep(Duration::from_millis(5));
        let newer_at = Instant::now();
        for i in 0..98 {
            cache.insert(
                format!("pc/v2/orders/item/newer_{i}"),
                (newer_at, json!({"i": i})),
            );
        }
        assert_eq!(cache.len(), 100);
        insert_cache(
            &mut cache,
            "pc/v2/orders/item/overflow".into(),
            json!({"overflow": true}),
        );
        assert_eq!(cache.len(), 100);
        assert!(cache.contains_key("pc/v2/items"));
        assert!(!cache.contains_key("pc/v2/orders/item/oldest_book"));
        assert!(cache.contains_key("pc/v2/orders/item/overflow"));
    }

    #[test]
    fn bounded_response_reader_rejects_oversized_payloads() {
        assert_eq!(
            read_bounded_json_reader(&b"{\"data\":[]}"[..], None).unwrap()["data"],
            json!([])
        );
        assert_eq!(
            read_bounded_json_reader(&b"{}"[..], Some((MAX_RESPONSE_BYTES + 1) as u64)).unwrap_err(),
            "ERR::MARKET_RESPONSE_TOO_LARGE"
        );
        let oversized = vec![b' '; MAX_RESPONSE_BYTES + 1];
        assert_eq!(
            read_bounded_json_reader(&oversized[..], None).unwrap_err(),
            "ERR::MARKET_RESPONSE_TOO_LARGE"
        );
    }

    #[test]
    fn login_scrubbing_preserves_wire_json_waf_and_safe_password_codes() {
        let err = validate_login_response_full(401, None, false, "user@example.com", "401").unwrap_err();
        let tail = err.strip_prefix("ERR::MARKET_LOGIN_HTTP_ERROR::").unwrap();
        let parsed: Value = serde_json::from_str(tail).expect("valid wire JSON");
        assert_eq!(parsed["status"], 401);

        let waf = validate_login_response_full(403, None, true, "u@e.com", "pw").unwrap_err();
        assert!(waf.contains("MARKET_HTTP_WAF_BLOCKED"));

        let pw_code = validate_login_response_full(
            400,
            Some(&json!({"error": {"password": ["app.form.invalid"]}})),
            false,
            "u@e.com",
            "pw",
        )
        .unwrap_err();
        assert!(pw_code.contains("password: app.form.invalid"));
    }

    #[test]
    fn session_view_has_no_hardcoded_cjk_and_validate_checks_types_and_backoff() {
        let v = session_view(Some(&Session {
            token: "t".into(),
            platform: "pc".into(),
            profile: json!({"slug": "x"}),
        }));
        let reason = v["verificationReason"].as_str().unwrap();
        assert!(!reason.chars().any(|c| ('\u{3400}'..='\u{9fff}').contains(&c)));

        assert!(validate("update", &json!({"visible": "bad"})).is_err());
        assert!(validate("update", &json!({"subtype": 123})).is_err());
        assert!(validate("update", &json!({})).is_err());
        assert!(validate("update", &json!({"visible": true, "subtype": "intact"})).is_ok());

        assert!(!login_has_error(&json!([])));
        assert!(!login_has_error(&json!(false)));

        let test_gate = Mutex::new(new_gateway());
        {
            let mut g = test_gate.lock().unwrap();
            g.restore_allowed = true;
            g.credential_path = Some(PathBuf::from("nonexistent"));
            g.restore_failures = 3;
            g.restore_attempt = Some(Instant::now() - Duration::from_secs(35));
        }
        let epoch = AtomicU64::new(1);
        let mut called = false;
        restore_session_with_gate(&test_gate, &epoch, false, None, false, |_, _, _| {
            called = true;
            Err(ProfileFetchError::Transient("should not run".into()))
        });
        assert!(!called);
    }

    #[test]
    fn ducats_route_ttl_and_envelope_work() {
        let (method, path, auth) = route("ducats", "").unwrap();
        assert_eq!(method, "GET");
        assert_eq!(path, "/v1/tools/ducats");
        assert!(!auth);
        assert_eq!(cache_ttl("pc/v1/tools/ducats"), Duration::from_secs(600));
        let raw = json!({
            "payload": {
                "previous_hour": [{"item": "abc", "ducats": 45, "ducats_per_platinum_wa": 11.25}],
                "previous_day": [{"item": "abc", "ducats": 45, "ducats_per_platinum_wa": 10.5}]
            }
        });
        let env = extract_market_envelope("ducats", &path, false, &raw).unwrap();
        assert_eq!(env["data"]["previous_hour"][0]["ducats"], 45);
        assert_eq!(env["data"]["previous_day"][0]["ducats_per_platinum_wa"], 10.5);
    }
}
