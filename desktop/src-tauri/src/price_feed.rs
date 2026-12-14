//! Multi-source market snapshot/delta sync and optional self-hosted Market Edge refresh hints.
//! Strictly isolated from personal WFM session credentials and private inventory data.
use base64::engine::general_purpose::{
    STANDARD as B64_STD, URL_SAFE as B64_URL_PAD, URL_SAFE_NO_PAD as B64_URL,
};
use base64::Engine as _;
use fips203::ml_kem_768;
use fips204::ml_dsa_65;
use flate2::read::GzDecoder;
use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM};
use ring::hkdf::{Salt, HKDF_SHA256};
use ring::rand::{SecureRandom, SystemRandom};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, VecDeque};
use std::io::{Read, Write};
use std::net::{IpAddr, SocketAddr, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

pub const OFFICIAL_GITLAB_SNAPSHOT_URL: &str =
    "https://gitlab.com/api/v4/projects/SevenThRe%2FTennoLedger-Releases/packages/generic/data-feed/latest/market-snapshot.json.gz";
pub const OFFICIAL_GITLAB_MANIFEST_URL: &str =
    "https://gitlab.com/api/v4/projects/SevenThRe%2FTennoLedger-Releases/packages/generic/data-feed/latest/market-manifest.json";
pub const OFFICIAL_GITHUB_SNAPSHOT_URL: &str =
    "https://github.com/SevenThRe/TennoLedger-Releases/releases/download/data-feed-latest/market-snapshot.json.gz";
pub const OFFICIAL_GITHUB_MANIFEST_URL: &str =
    "https://github.com/SevenThRe/TennoLedger-Releases/releases/download/data-feed-latest/market-manifest.json";

const MAX_COMPRESSED_BYTES: usize = 4 * 1024 * 1024;
const MAX_DECOMPRESSED_BYTES: usize = 16 * 1024 * 1024;
const MAX_STATUS_BYTES: usize = 256 * 1024;
const MAX_CONTRIBUTE_QUEUE: usize = 128;
const MIN_AUTH_KEY_LEN: usize = 32;
const KEY_VAULT_MAGIC: &[u8; 5] = b"TLPF1";

static KEY_STORE_LOCK: Mutex<()> = Mutex::new(());
static PQC_PIN_LOCK: Mutex<()> = Mutex::new(());
static TLS_CA_PIN_LOCK: Mutex<()> = Mutex::new(());
static KEY_TMP_SEQ: AtomicU64 = AtomicU64::new(1);
type ClientSlot = Arc<Mutex<Option<(String, reqwest::blocking::Client)>>>;
static CUSTOM_CLIENT_CACHE: OnceLock<Mutex<BTreeMap<String, ClientSlot>>> = OnceLock::new();
static OFFICIAL_CLIENT_CACHE: OnceLock<Mutex<Option<(String, reqwest::blocking::Client)>>> =
    OnceLock::new();
static REFRESH_HINT_QUEUE: OnceLock<Mutex<VecDeque<(String, String)>>> = OnceLock::new();

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PriceFeedConfig {
    pub mode: String,
    pub custom_url: String,
    pub contribute_enabled: bool,
}

impl Default for PriceFeedConfig {
    fn default() -> Self {
        Self {
            mode: "official".into(),
            custom_url: String::new(),
            // Explicit opt-in only: never transmit any refresh hints off-device unless user enables it.
            contribute_enabled: false,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PriceFeedStatus {
    pub mode: String,
    pub custom_url: String,
    pub contribute_enabled: bool,
    pub has_auth_key: bool,
    pub has_pinned_tls_ca: bool,
    pub pqc_enabled: bool,
    pub pqc_key_id: Option<String>,
    pub active_source: String,
    pub last_synced_at: Option<String>,
    pub last_revision: u64,
    pub synced_item_count: u64,
    pub last_error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PriceFeedProbeResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub service: String,
    pub revision: u64,
    pub item_count: u64,
    pub fresh_count: u64,
    pub read_auth_required: bool,
    pub contribute_auth_required: bool,
    pub can_contribute: bool,
    pub poller_enabled: bool,
    pub pqc_enabled: bool,
    pub pqc_key_id: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedFeedKeyDto {
    pub generated_key: String,
    pub saved_to_vault: bool,
    pub status: PriceFeedStatus,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PqcServerPin {
    key_id: String,
    dsa_public_key_b64: String,
    kem_public_key_b64: String,
}

#[derive(Clone)]
pub struct PqcServerIdentity {
    pub key_id: String,
    pub dsa_raw_pub: [u8; ml_dsa_65::PK_LEN],
    pub kem_raw_pub: [u8; ml_kem_768::EK_LEN],
}

#[derive(Clone)]
struct NegotiatedServerPqc {
    identity: Option<PqcServerIdentity>,
    read_auth_required: bool,
}

struct OfficialManifestInfo {
    snapshot_sha256: String,
    pqc_dsa_pub: Option<[u8; ml_dsa_65::PK_LEN]>,
}

fn zeroize_bytes(bytes: &mut [u8]) {
    for b in bytes.iter_mut() {
        unsafe {
            std::ptr::write_volatile(b, 0);
        }
    }
    std::sync::atomic::compiler_fence(Ordering::SeqCst);
}

#[cfg(windows)]
fn dpapi_transform(bytes: &[u8], decrypt: bool) -> Result<Vec<u8>, String> {
    #[repr(C)]
    struct Blob {
        len: u32,
        bytes: *mut u8,
    }
    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(
            input: *const Blob,
            description: *const u16,
            entropy: *const Blob,
            reserved: *mut std::ffi::c_void,
            prompt: *mut std::ffi::c_void,
            flags: u32,
            output: *mut Blob,
        ) -> i32;
        fn CryptUnprotectData(
            input: *const Blob,
            description: *mut *mut u16,
            entropy: *const Blob,
            reserved: *mut std::ffi::c_void,
            prompt: *mut std::ffi::c_void,
            flags: u32,
            output: *mut Blob,
        ) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(value: *mut std::ffi::c_void) -> *mut std::ffi::c_void;
    }
    let input = Blob {
        len: bytes.len() as u32,
        bytes: bytes.as_ptr() as *mut u8,
    };
    let mut output = Blob {
        len: 0,
        bytes: std::ptr::null_mut(),
    };
    let ok = unsafe {
        if decrypt {
            CryptUnprotectData(
                &input,
                std::ptr::null_mut(),
                std::ptr::null(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                1,
                &mut output,
            )
        } else {
            CryptProtectData(
                &input,
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                1,
                &mut output,
            )
        }
    };
    if ok == 0 {
        return Err(crate::i18n_error::code("PRICE_FEED_KEY_DPAPI_FAILED"));
    }
    let result = if output.bytes.is_null() || output.len == 0 {
        Vec::new()
    } else {
        unsafe { std::slice::from_raw_parts(output.bytes, output.len as usize).to_vec() }
    };
    if !output.bytes.is_null() {
        unsafe {
            if output.len > 0 {
                zeroize_bytes(std::slice::from_raw_parts_mut(
                    output.bytes,
                    output.len as usize,
                ));
            }
            LocalFree(output.bytes.cast());
        }
    }
    Ok(result)
}

#[cfg(not(windows))]
fn dpapi_transform(_bytes: &[u8], _decrypt: bool) -> Result<Vec<u8>, String> {
    Err(crate::i18n_error::code("PRICE_FEED_KEY_PLATFORM_UNSUPPORTED"))
}

fn key_vault_path(dir: &Path) -> PathBuf {
    dir.join("price-feed-keys.dpapi")
}

fn pqc_pin_path(dir: &Path) -> PathBuf {
    dir.join("price-feed-pqc-pins.json")
}

fn tls_ca_pin_path(dir: &Path) -> PathBuf {
    dir.join("price-feed-tls-cas.json")
}

fn load_tls_ca_map(path: &Path) -> BTreeMap<String, String> {
    std::fs::read(path)
        .ok()
        .filter(|b| b.len() <= 131_072)
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn write_file_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|_| crate::i18n_error::code("PRICE_FEED_KEY_SAVE_FAILED"))?;
    }
    let seq = KEY_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = path.with_extension(format!("json.{}.{seq}.tmp", std::process::id()));
    {
        let mut f = std::fs::File::create(&tmp)
            .map_err(|_| crate::i18n_error::code("PRICE_FEED_KEY_SAVE_FAILED"))?;
        if f.write_all(bytes).is_err() || f.sync_all().is_err() {
            drop(f);
            let _ = std::fs::remove_file(&tmp);
            return Err(crate::i18n_error::code("PRICE_FEED_KEY_SAVE_FAILED"));
        }
    }
    for attempt in 0..6 {
        if std::fs::rename(&tmp, path).is_ok() {
            return Ok(());
        }
        if attempt < 5 {
            std::thread::sleep(Duration::from_millis(40));
        }
    }
    let _ = std::fs::remove_file(&tmp);
    Err(crate::i18n_error::code("PRICE_FEED_KEY_SAVE_FAILED"))
}

fn save_tls_ca_map(path: &Path, map: &BTreeMap<String, String>) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(map)
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_KEY_SAVE_FAILED"))?;
    write_file_atomic(path, &bytes)
}

pub fn store_tls_ca_pin(dir: &Path, base_url: &str, ca_der: &[u8]) -> Result<(), String> {
    if ca_der.is_empty() || ca_der.len() > 8192 {
        return Err(crate::i18n_error::code("PRICE_FEED_PAIRING_INVALID"));
    }
    reqwest::Certificate::from_der(ca_der)
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_PAIRING_INVALID"))?;
    let normalized = validate_custom_feed_url_inner(base_url, true)?.to_string();
    let _guard = TLS_CA_PIN_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let path = tls_ca_pin_path(dir);
    let mut map = load_tls_ca_map(&path);
    if map.len() >= 32 && !map.contains_key(&normalized) {
        if let Some(first) = map.keys().next().cloned() {
            map.remove(&first);
        }
    }
    map.insert(normalized, B64_STD.encode(ca_der));
    save_tls_ca_map(&path, &map)
}

pub fn read_tls_ca_pin(dir: &Path, base_url: &str) -> Option<Vec<u8>> {
    let normalized = validate_custom_feed_url_inner(base_url, true)
        .ok()?
        .to_string();
    let _guard = TLS_CA_PIN_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let b64 = load_tls_ca_map(&tls_ca_pin_path(dir)).remove(&normalized)?;
    B64_STD.decode(b64.trim()).ok()
}

fn clear_tls_ca_pin(dir: &Path, base_url: Option<&str>) {
    let _guard = TLS_CA_PIN_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let path = tls_ca_pin_path(dir);
    match base_url {
        None => {
            let _ = std::fs::remove_file(&path);
        }
        Some(raw) => {
            if let Ok(norm) = validate_custom_feed_url_inner(raw, true) {
                let mut map = load_tls_ca_map(&path);
                map.remove(norm.as_str());
                if map.is_empty() {
                    let _ = std::fs::remove_file(&path);
                } else {
                    let _ = save_tls_ca_map(&path, &map);
                }
            }
        }
    }
}

pub struct ParsedPairingCode {
    pub url: String,
    pub auth_key: String,
    pub ca_cert_der: Option<Vec<u8>>,
}

pub fn parse_pairing_code(raw: &str) -> Result<ParsedPairingCode, String> {
    let body_b64 = raw
        .trim()
        .strip_prefix("tlpair1_")
        .ok_or_else(|| crate::i18n_error::code("PRICE_FEED_PAIRING_INVALID"))?;
    if body_b64.is_empty() || body_b64.len() > 16384 {
        return Err(crate::i18n_error::code("PRICE_FEED_PAIRING_INVALID"));
    }
    let json_bytes = B64_URL
        .decode(body_b64)
        .or_else(|_| B64_URL_PAD.decode(body_b64))
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_PAIRING_INVALID"))?;
    let val: Value = serde_json::from_slice(&json_bytes)
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_PAIRING_INVALID"))?;
    if val.get("v").and_then(Value::as_u64) != Some(1) {
        return Err(crate::i18n_error::code("PRICE_FEED_PAIRING_INVALID"));
    }
    let raw_u = val
        .get("u")
        .and_then(Value::as_str)
        .ok_or_else(|| crate::i18n_error::code("PRICE_FEED_PAIRING_INVALID"))?;
    let raw_k = val
        .get("k")
        .and_then(Value::as_str)
        .ok_or_else(|| crate::i18n_error::code("PRICE_FEED_PAIRING_INVALID"))?;
    let auth_key = validate_auth_key(raw_k)?;
    let ca_cert_der = match val
        .get("ca")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(ca_b64) => {
            let der = B64_STD
                .decode(ca_b64)
                .map_err(|_| crate::i18n_error::code("PRICE_FEED_PAIRING_INVALID"))?;
            if der.is_empty() || der.len() > 8192 {
                return Err(crate::i18n_error::code("PRICE_FEED_PAIRING_INVALID"));
            }
            reqwest::Certificate::from_der(&der)
                .map_err(|_| crate::i18n_error::code("PRICE_FEED_PAIRING_INVALID"))?;
            Some(der)
        }
        None => None,
    };
    let normalized_url =
        validate_custom_feed_url_inner(raw_u, ca_cert_der.is_some())?.to_string();
    Ok(ParsedPairingCode {
        url: normalized_url,
        auth_key,
        ca_cert_der,
    })
}

pub fn apply_pairing_code(
    db: &mut Connection,
    app_dir: &Path,
    raw_code: &str,
    contribute_enabled: bool,
) -> Result<PriceFeedStatus, String> {
    let parsed = parse_pairing_code(raw_code)?;
    clear_pqc_pin(app_dir, Some(&parsed.url));
    match parsed.ca_cert_der {
        Some(ref der) => store_tls_ca_pin(app_dir, &parsed.url, der)?,
        None => clear_tls_ca_pin(app_dir, Some(&parsed.url)),
    }
    store_saved_auth_key(app_dir, &parsed.url, &parsed.auth_key)?;
    clear_custom_sync_meta(db)?;
    write_config_with_dir(
        db,
        &PriceFeedConfig {
            mode: "custom".into(),
            custom_url: parsed.url,
            contribute_enabled,
        },
        Some(app_dir),
    )?;
    Ok(read_status(db, Some(app_dir)))
}

pub fn generate_strong_auth_key() -> Result<String, String> {
    let rng = SystemRandom::new();
    let mut buf = [0u8; 32];
    rng.fill(&mut buf)
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_KEY_GEN_FAILED"))?;
    let key = format!("tlk_{}", B64_URL.encode(buf));
    zeroize_bytes(&mut buf);
    Ok(key)
}

fn load_pqc_pin_map(path: &Path) -> BTreeMap<String, PqcServerPin> {
    std::fs::read(path)
        .ok()
        .filter(|b| b.len() <= 65536)
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn save_pqc_pin_map(path: &Path, map: &BTreeMap<String, PqcServerPin>) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(map)
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_KEY_SAVE_FAILED"))?;
    write_file_atomic(path, &bytes)
}

fn read_pqc_pin(dir: &Path, base_url: &str) -> Option<PqcServerPin> {
    let normalized = validate_custom_feed_url_with_dir(base_url, Some(dir))
        .ok()?
        .to_string();
    let _guard = PQC_PIN_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    load_pqc_pin_map(&pqc_pin_path(dir)).remove(&normalized)
}

fn clear_pqc_pin(dir: &Path, base_url: Option<&str>) {
    let _guard = PQC_PIN_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let path = pqc_pin_path(dir);
    match base_url {
        None => {
            let _ = std::fs::remove_file(&path);
        }
        Some(raw) => {
            if let Ok(norm) = validate_custom_feed_url_inner(raw, true) {
                let mut map = load_pqc_pin_map(&path);
                map.remove(norm.as_str());
                if map.is_empty() {
                    let _ = std::fs::remove_file(&path);
                } else {
                    let _ = save_pqc_pin_map(&path, &map);
                }
            }
        }
    }
}

pub fn compute_pqc_key_id(dsa_raw_pub: &[u8]) -> String {
    let hex = format!("{:x}", Sha256::digest(dsa_raw_pub));
    format!("pqc_{}", &hex[..16])
}

pub fn verify_ml_dsa_65(
    raw_pub: &[u8; ml_dsa_65::PK_LEN],
    message: &[u8],
    raw_sig: &[u8; ml_dsa_65::SIG_LEN],
) -> Result<(), String> {
    use fips204::traits::{SerDes as _, Verifier as _};
    let pk = ml_dsa_65::PublicKey::try_from_bytes(*raw_pub)
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;
    if !pk.verify(message, raw_sig, &[]) {
        return Err(crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"));
    }
    Ok(())
}

const ED25519_SPKI_PREFIX: [u8; 12] = [
    0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
];

fn canonical_json_value(v: &Value) -> String {
    match v {
        Value::Null | Value::Bool(_) | Value::String(_) => {
            serde_json::to_string(v).unwrap_or_else(|_| "null".to_string())
        }
        Value::Number(n) => n.to_string(),
        Value::Array(arr) => {
            let inner: Vec<String> = arr.iter().map(canonical_json_value).collect();
            format!("[{}]", inner.join(","))
        }
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            let parts: Vec<String> = keys
                .into_iter()
                .map(|k| {
                    let k_json = serde_json::to_string(k).unwrap_or_else(|_| "\"\"".to_string());
                    format!("{k_json}:{}", canonical_json_value(&map[k]))
                })
                .collect();
            format!("{{{}}}", parts.join(","))
        }
    }
}

fn parse_ed25519_spki_pem(pem: &str) -> Result<[u8; 32], String> {
    let body: String = pem
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with("-----"))
        .collect();
    let der = B64_STD
        .decode(body)
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_INTEGRITY_MISMATCH"))?;
    if der.len() != 44 || der[..12] != ED25519_SPKI_PREFIX {
        return Err(crate::i18n_error::code("PRICE_FEED_INTEGRITY_MISMATCH"));
    }
    let mut raw = [0u8; 32];
    raw.copy_from_slice(&der[12..44]);
    Ok(raw)
}

fn verify_manifest_ed25519(
    manifest_val: &Value,
    sig_val: &Value,
    pinned_pem: Option<&str>,
) -> Result<(), String> {
    if sig_val.get("algorithm").and_then(Value::as_str) != Some("ed25519-minisign-v1") {
        return Err(crate::i18n_error::code("PRICE_FEED_INTEGRITY_MISMATCH"));
    }
    let sig_b64 = sig_val
        .get("signatureB64")
        .and_then(Value::as_str)
        .map(str::trim)
        .ok_or_else(|| crate::i18n_error::code("PRICE_FEED_INTEGRITY_MISMATCH"))?;
    let sig_bytes = B64_STD
        .decode(sig_b64)
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_INTEGRITY_MISMATCH"))?;
    if sig_bytes.len() != 64 {
        return Err(crate::i18n_error::code("PRICE_FEED_INTEGRITY_MISMATCH"));
    }
    let trusted_comment = sig_val
        .get("trustedComment")
        .and_then(Value::as_str)
        .unwrap_or("");
    let embed_pem = sig_val
        .get("publicKeyPem")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let raw_pub = if let Some(pinned) = pinned_pem.map(str::trim).filter(|s| !s.is_empty()) {
        let pinned_raw = parse_ed25519_spki_pem(pinned)?;
        if let Some(ep) = embed_pem {
            let embed_raw = parse_ed25519_spki_pem(ep)?;
            if embed_raw != pinned_raw {
                return Err(crate::i18n_error::code("PRICE_FEED_INTEGRITY_MISMATCH"));
            }
        }
        pinned_raw
    } else {
        let ep = embed_pem.ok_or_else(|| crate::i18n_error::code("PRICE_FEED_INTEGRITY_MISMATCH"))?;
        parse_ed25519_spki_pem(ep)?
    };

    let signing_input = format!("{}\n{}", canonical_json_value(manifest_val), trusted_comment);
    ring::signature::UnparsedPublicKey::new(&ring::signature::ED25519, &raw_pub)
        .verify(signing_input.as_bytes(), &sig_bytes)
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_INTEGRITY_MISMATCH"))
}

fn verify_manifest_pqc(
    manifest_val: &Value,
    pqc_sig_val: &Value,
    pinned_dsa_b64: Option<&str>,
) -> Result<[u8; ml_dsa_65::PK_LEN], String> {
    if pqc_sig_val.get("alg").and_then(Value::as_str) != Some("ML-DSA-65") {
        return Err(crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"));
    }
    let dsa_b64 = pqc_sig_val
        .get("dsaPublicKeyB64")
        .and_then(Value::as_str)
        .map(str::trim)
        .ok_or_else(|| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;
    let dsa_vec = B64_STD
        .decode(dsa_b64)
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;
    let dsa_raw_pub: [u8; ml_dsa_65::PK_LEN] = dsa_vec
        .try_into()
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;

    if let Some(pinned) = pinned_dsa_b64.map(str::trim).filter(|s| !s.is_empty()) {
        let pinned_vec = B64_STD
            .decode(pinned)
            .map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_PIN_MISMATCH"))?;
        let pinned_arr: [u8; ml_dsa_65::PK_LEN] = pinned_vec
            .try_into()
            .map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_PIN_MISMATCH"))?;
        if pinned_arr != dsa_raw_pub {
            return Err(crate::i18n_error::code("PRICE_FEED_PQC_PIN_MISMATCH"));
        }
    }

    let expected_key_id = compute_pqc_key_id(&dsa_raw_pub);
    if pqc_sig_val.get("keyId").and_then(Value::as_str) != Some(expected_key_id.as_str()) {
        return Err(crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"));
    }
    let sig_b64 = pqc_sig_val
        .get("signatureB64")
        .and_then(Value::as_str)
        .map(str::trim)
        .ok_or_else(|| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;
    let sig_vec = B64_STD
        .decode(sig_b64)
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;
    let sig_arr: [u8; ml_dsa_65::SIG_LEN] = sig_vec
        .try_into()
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;

    let msg = format!("TL-MANIFEST-PQC-V1|{}", canonical_json_value(manifest_val));
    verify_ml_dsa_65(&dsa_raw_pub, msg.as_bytes(), &sig_arr)?;
    Ok(dsa_raw_pub)
}

fn verify_official_manifest_json(
    v: &Value,
    pinned_ed25519_pem: Option<&str>,
    pinned_pqc_b64: Option<&str>,
) -> Result<OfficialManifestInfo, String> {
    let manifest_val = v
        .get("manifest")
        .filter(|m| m.is_object())
        .ok_or_else(|| crate::i18n_error::code("PRICE_FEED_RESPONSE_INVALID"))?;
    let hash = manifest_val
        .pointer("/files/snapshot/sha256")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|h| h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or_else(|| crate::i18n_error::code("PRICE_FEED_RESPONSE_INVALID"))?
        .to_ascii_lowercase();

    let sig_val = v.get("signature").filter(|s| !s.is_null());
    if let Some(pinned) = pinned_ed25519_pem.map(str::trim).filter(|s| !s.is_empty()) {
        let sig = sig_val.ok_or_else(|| crate::i18n_error::code("PRICE_FEED_INTEGRITY_MISMATCH"))?;
        verify_manifest_ed25519(manifest_val, sig, Some(pinned))?;
    } else if let Some(sig) = sig_val {
        verify_manifest_ed25519(manifest_val, sig, None)?;
    }

    let pqc_sig_val = v.get("pqcSignature").filter(|s| !s.is_null());
    let pqc_dsa_pub = if let Some(pinned) = pinned_pqc_b64.map(str::trim).filter(|s| !s.is_empty()) {
        let pqc_sig =
            pqc_sig_val.ok_or_else(|| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;
        Some(verify_manifest_pqc(manifest_val, pqc_sig, Some(pinned))?)
    } else if let Some(pqc_sig) = pqc_sig_val {
        Some(verify_manifest_pqc(manifest_val, pqc_sig, None)?)
    } else {
        None
    };

    Ok(OfficialManifestInfo {
        snapshot_sha256: hash,
        pqc_dsa_pub,
    })
}

pub fn parse_and_verify_pqc_public_meta(pqc_val: &Value) -> Result<PqcServerIdentity, String> {
    let key_id = pqc_val
        .get("keyId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;
    let dsa_b64 = pqc_val
        .get("dsaPublicKeyB64")
        .and_then(Value::as_str)
        .map(str::trim)
        .ok_or_else(|| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;
    let kem_b64 = pqc_val
        .get("kemPublicKeyB64")
        .and_then(Value::as_str)
        .map(str::trim)
        .ok_or_else(|| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;
    let sig_b64 = pqc_val
        .get("kemSignatureB64")
        .and_then(Value::as_str)
        .map(str::trim)
        .ok_or_else(|| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;

    let dsa_vec = B64_STD
        .decode(dsa_b64)
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;
    let kem_vec = B64_STD
        .decode(kem_b64)
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;
    let sig_vec = B64_STD
        .decode(sig_b64)
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;

    let dsa_raw_pub: [u8; ml_dsa_65::PK_LEN] = dsa_vec
        .try_into()
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;
    let kem_raw_pub: [u8; ml_kem_768::EK_LEN] = kem_vec
        .try_into()
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;
    let sig_arr: [u8; ml_dsa_65::SIG_LEN] = sig_vec
        .try_into()
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;

    let expected_id = compute_pqc_key_id(&dsa_raw_pub);
    if key_id != expected_id {
        return Err(crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"));
    }
    let bind_msg = format!("TL-PQC-KEM-V1|{expected_id}|{kem_b64}");
    verify_ml_dsa_65(&dsa_raw_pub, bind_msg.as_bytes(), &sig_arr)?;

    Ok(PqcServerIdentity {
        key_id: expected_id,
        dsa_raw_pub,
        kem_raw_pub,
    })
}

pub fn compute_canonical_feed_items_digest(items_val: &Value) -> Result<String, String> {
    let map = items_val
        .as_object()
        .ok_or_else(|| crate::i18n_error::code("PRICE_FEED_RESPONSE_INVALID"))?;
    let mut slugs: Vec<&String> = map.keys().collect();
    slugs.sort();
    let mut hasher = Sha256::new();
    for slug in slugs {
        let Some(entry) = map.get(slug).filter(|v| v.is_object()) else {
            continue;
        };
        let updated_at = entry
            .get("updatedAt")
            .and_then(Value::as_str)
            .unwrap_or("");
        let price_raw = entry
            .pointer("/quote/price")
            .and_then(Value::as_f64)
            .or_else(|| entry.get("medianPlat").and_then(Value::as_f64));
        let price_cents = price_raw
            .filter(|v| v.is_finite())
            .map(|v| ((v * 100.0).round() as i64).to_string())
            .unwrap_or_else(|| "null".to_string());
        let sample_count = entry
            .pointer("/quote/sampleCount")
            .and_then(Value::as_i64)
            .or_else(|| entry.get("sellCount").and_then(Value::as_i64))
            .unwrap_or(0)
            .max(0);
        let line = format!("{slug}|{updated_at}|{price_cents}|{sample_count}\n");
        hasher.update(line.as_bytes());
    }
    Ok(format!("{:x}", hasher.finalize()))
}

pub fn verify_feed_payload_pqc(
    payload: &Value,
    pinned_dsa_pub: &[u8; ml_dsa_65::PK_LEN],
) -> Result<(), String> {
    let pqc = payload
        .get("pqc")
        .filter(|v| v.is_object())
        .ok_or_else(|| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;
    if pqc.get("alg").and_then(Value::as_str) != Some("ML-DSA-65") {
        return Err(crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"));
    }
    let expected_key_id = compute_pqc_key_id(pinned_dsa_pub);
    if pqc.get("keyId").and_then(Value::as_str) != Some(expected_key_id.as_str()) {
        return Err(crate::i18n_error::code("PRICE_FEED_PQC_PIN_MISMATCH"));
    }
    let claimed_sha = pqc
        .get("itemsSha256")
        .and_then(Value::as_str)
        .ok_or_else(|| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;
    let items_val = payload
        .get("items")
        .ok_or_else(|| crate::i18n_error::code("PRICE_FEED_RESPONSE_INVALID"))?;
    let actual_sha = compute_canonical_feed_items_digest(items_val)?;
    if actual_sha != claimed_sha {
        return Err(crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"));
    }
    let sig_b64 = pqc
        .get("signatureB64")
        .and_then(Value::as_str)
        .ok_or_else(|| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;
    let sig_vec = B64_STD
        .decode(sig_b64.trim())
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;
    let sig_arr: [u8; ml_dsa_65::SIG_LEN] = sig_vec
        .try_into()
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;

    let platform = payload
        .get("platform")
        .and_then(Value::as_str)
        .unwrap_or("");
    let revision = payload
        .get("revision")
        .and_then(Value::as_u64)
        .ok_or_else(|| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;
    let generated_at = payload
        .get("generatedAt")
        .and_then(Value::as_str)
        .unwrap_or("");
    let msg = format!("TL-FEED-V2|{platform}|{revision}|{generated_at}|{actual_sha}");
    verify_ml_dsa_65(pinned_dsa_pub, msg.as_bytes(), &sig_arr)
}

pub fn seal_pqc_envelope(pqc: &PqcServerIdentity, inner_json: &Value) -> Result<Value, String> {
    use fips203::traits::{Encaps as _, SerDes as _};
    let ek = ml_kem_768::EncapsKey::try_from_bytes(pqc.kem_raw_pub)
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_ENVELOPE_FAILED"))?;
    let (ssk, ct) = ek
        .try_encaps()
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_ENVELOPE_FAILED"))?;
    let mut ssk_bytes = ssk.into_bytes();
    let ct_bytes = ct.into_bytes();

    let rng = SystemRandom::new();
    let mut iv = [0u8; 12];
    if rng.fill(&mut iv).is_err() {
        zeroize_bytes(&mut ssk_bytes);
        return Err(crate::i18n_error::code("PRICE_FEED_PQC_ENVELOPE_FAILED"));
    }

    let salt = Salt::new(HKDF_SHA256, &iv);
    let prk = salt.extract(&ssk_bytes);
    zeroize_bytes(&mut ssk_bytes);

    let info_str = format!("TL-PQC-ENVELOPE-V1|{}", pqc.key_id);
    let info_parts = [info_str.as_bytes()];
    let mut aes_key_bytes = [0u8; 32];
    let hkdf_ok = prk
        .expand(&info_parts, HKDF_SHA256)
        .and_then(|okm| okm.fill(&mut aes_key_bytes))
        .is_ok();
    if !hkdf_ok {
        zeroize_bytes(&mut aes_key_bytes);
        return Err(crate::i18n_error::code("PRICE_FEED_PQC_ENVELOPE_FAILED"));
    }

    let unbound_res = UnboundKey::new(&AES_256_GCM, &aes_key_bytes);
    zeroize_bytes(&mut aes_key_bytes);
    let unbound =
        unbound_res.map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_ENVELOPE_FAILED"))?;
    let aead_key = LessSafeKey::new(unbound);

    let mut in_out = serde_json::to_vec(inner_json)
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_ENVELOPE_FAILED"))?;
    let aad_str = format!("TL-PQC-AAD-V1|{}", pqc.key_id);
    aead_key
        .seal_in_place_append_tag(
            Nonce::assume_unique_for_key(iv),
            Aad::from(aad_str.as_bytes()),
            &mut in_out,
        )
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_ENVELOPE_FAILED"))?;

    Ok(json!({
        "v": 1,
        "suite": "ML-KEM-768+AES-256-GCM",
        "keyId": pqc.key_id,
        "kemCtB64": B64_STD.encode(ct_bytes),
        "ivB64": B64_STD.encode(iv),
        "ctB64": B64_STD.encode(&in_out),
    }))
}

fn random_jti() -> Result<String, String> {
    let rng = SystemRandom::new();
    let mut jti_bytes = [0u8; 18];
    rng.fill(&mut jti_bytes)
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_KEY_GEN_FAILED"))?;
    Ok(format!("jti_{}", B64_URL.encode(jti_bytes)))
}

fn seal_pqc_auth_header(
    pqc: &PqcServerIdentity,
    auth_key: &str,
    purpose: &str,
) -> Result<String, String> {
    let ts_ms = chrono::Utc::now().timestamp_millis();
    let jti = random_jti()?;
    let env = seal_pqc_envelope(
        pqc,
        &json!({
            "authKey": auth_key,
            "tsMs": ts_ms,
            "jti": jti,
            "purpose": purpose,
        }),
    )?;
    let env_bytes = serde_json::to_vec(&env)
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_ENVELOPE_FAILED"))?;
    Ok(B64_STD.encode(env_bytes))
}

fn negotiate_server_pqc(
    client: &reqwest::blocking::Client,
    base: &reqwest::Url,
    app_dir: Option<&Path>,
) -> Result<NegotiatedServerPqc, String> {
    let pqc_url = base
        .join("api/v1/feed/pqc-keys")
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_URL_INVALID"))?;
    let existing_pin = app_dir.and_then(|dir| read_pqc_pin(dir, base.as_str()));
    let resp = client
        .get(pqc_url)
        .header("Accept", "application/json")
        .send()
        .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_CONNECT_FAILED", e))?;
    if resp.status().as_u16() == 404 {
        if existing_pin.is_some() {
            return Err(crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"));
        }
        return Ok(NegotiatedServerPqc {
            identity: None,
            read_auth_required: true,
        });
    }
    if !resp.status().is_success() {
        return Err(crate::i18n_error::with_params(
            "PRICE_FEED_HTTP_ERROR",
            json!({ "status": resp.status().as_u16() }),
        ));
    }
    let mut bytes = Vec::new();
    resp.take((MAX_STATUS_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_RESPONSE_INVALID", e))?;
    if bytes.len() > MAX_STATUS_BYTES {
        return Err(crate::i18n_error::code("PRICE_FEED_RESPONSE_TOO_LARGE"));
    }
    let body: Value = serde_json::from_slice(&bytes)
        .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_RESPONSE_INVALID", e))?;
    let read_auth_required = body
        .get("readAuthRequired")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let pqc_val = body
        .get("pqc")
        .ok_or_else(|| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;
    let identity = parse_and_verify_pqc_public_meta(pqc_val)?;
    let dsa_b64 = B64_STD.encode(identity.dsa_raw_pub);
    let kem_b64 = B64_STD.encode(identity.kem_raw_pub);

    if let Some(ref pin) = existing_pin {
        if pin.dsa_public_key_b64 != dsa_b64 || pin.key_id != identity.key_id {
            return Err(crate::i18n_error::code("PRICE_FEED_PQC_PIN_MISMATCH"));
        }
    }
    if let Some(dir) = app_dir {
        let needs_write = existing_pin
            .as_ref()
            .is_none_or(|p| p.kem_public_key_b64 != kem_b64);
        if needs_write {
            let _guard = PQC_PIN_LOCK.lock().unwrap_or_else(|e| e.into_inner());
            let path = pqc_pin_path(dir);
            let mut map = load_pqc_pin_map(&path);
            if map.len() >= 32 && !map.contains_key(base.as_str()) {
                if let Some(first) = map.keys().next().cloned() {
                    map.remove(&first);
                }
            }
            map.insert(
                base.as_str().to_string(),
                PqcServerPin {
                    key_id: identity.key_id.clone(),
                    dsa_public_key_b64: dsa_b64,
                    kem_public_key_b64: kem_b64,
                },
            );
            let _ = save_pqc_pin_map(&path, &map);
        }
    }
    Ok(NegotiatedServerPqc {
        identity: Some(identity),
        read_auth_required,
    })
}

pub fn validate_auth_key(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.len() < MIN_AUTH_KEY_LEN
        || trimmed.len() > 512
        || !trimmed.bytes().all(|b| b.is_ascii_graphic())
    {
        return Err(crate::i18n_error::code("PRICE_FEED_KEY_INVALID"));
    }
    Ok(trimmed.to_string())
}

fn load_key_map(path: &Path) -> Result<BTreeMap<String, String>, String> {
    let bytes = match std::fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
        Err(_) => return Err(crate::i18n_error::code("PRICE_FEED_KEY_READ_FAILED")),
    };
    if bytes.len() > 65536 || !bytes.starts_with(KEY_VAULT_MAGIC) {
        return Err(crate::i18n_error::code("PRICE_FEED_KEY_CORRUPTED"));
    }
    let mut plain = dpapi_transform(&bytes[KEY_VAULT_MAGIC.len()..], true)?;
    let parsed: Result<BTreeMap<String, String>, _> = serde_json::from_slice(&plain);
    zeroize_bytes(&mut plain);
    parsed.map_err(|_| crate::i18n_error::code("PRICE_FEED_KEY_CORRUPTED"))
}

fn save_key_map(path: &Path, map: &BTreeMap<String, String>) -> Result<(), String> {
    let mut plain =
        serde_json::to_vec(map).map_err(|_| crate::i18n_error::code("PRICE_FEED_KEY_SAVE_FAILED"))?;
    let cipher_res = dpapi_transform(&plain, false);
    zeroize_bytes(&mut plain);
    let cipher = cipher_res?;
    let mut out = KEY_VAULT_MAGIC.to_vec();
    out.extend_from_slice(&cipher);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|_| crate::i18n_error::code("PRICE_FEED_KEY_SAVE_FAILED"))?;
    }
    let seq = KEY_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = path.with_extension(format!("dpapi.{}.{seq}.tmp", std::process::id()));
    {
        let mut f = std::fs::File::create(&tmp)
            .map_err(|_| crate::i18n_error::code("PRICE_FEED_KEY_SAVE_FAILED"))?;
        if f.write_all(&out).is_err() || f.sync_all().is_err() {
            drop(f);
            let _ = std::fs::remove_file(&tmp);
            return Err(crate::i18n_error::code("PRICE_FEED_KEY_SAVE_FAILED"));
        }
    }
    for attempt in 0..6 {
        if std::fs::rename(&tmp, path).is_ok() {
            return Ok(());
        }
        if attempt < 5 {
            std::thread::sleep(Duration::from_millis(40));
        }
    }
    let _ = std::fs::remove_file(&tmp);
    Err(crate::i18n_error::code("PRICE_FEED_KEY_SAVE_FAILED"))
}

pub fn store_saved_auth_key(dir: &Path, base_url: &str, raw_key: &str) -> Result<(), String> {
    let normalized = validate_custom_feed_url_with_dir(base_url, Some(dir))?.to_string();
    let clean_key = validate_auth_key(raw_key)?;
    let _guard = KEY_STORE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let path = key_vault_path(dir);
    let mut map = load_key_map(&path)?;
    if map.len() >= 32 && !map.contains_key(&normalized) {
        if let Some(first) = map.keys().next().cloned() {
            map.remove(&first);
        }
    }
    map.insert(normalized, clean_key);
    save_key_map(&path, &map)
}

pub fn read_saved_auth_key(dir: &Path, base_url: &str) -> Result<Option<String>, String> {
    let normalized = validate_custom_feed_url_with_dir(base_url, Some(dir))?.to_string();
    let _guard = KEY_STORE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let map = load_key_map(&key_vault_path(dir))?;
    Ok(map.get(&normalized).cloned())
}

pub fn clear_custom_sync_meta(db: &Connection) -> Result<(), String> {
    db.execute(
        "DELETE FROM price_meta WHERE key LIKE 'feed_custom_rev:%' OR key LIKE 'feed_etag:custom:%' OR key = 'feed_custom_instance'",
        [],
    )
    .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?;
    Ok(())
}

pub fn clear_saved_auth_key_files(dir: &Path, base_url: Option<&str>) -> Result<(), String> {
    let normalized = match base_url {
        Some(u) if !u.trim().is_empty() => {
            Some(validate_custom_feed_url_inner(u, true)?.to_string())
        }
        _ => None,
    };
    clear_pqc_pin(dir, base_url);
    clear_tls_ca_pin(dir, base_url);
    let _guard = KEY_STORE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let path = key_vault_path(dir);
    match normalized {
        None => match std::fs::remove_file(&path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err(crate::i18n_error::code("PRICE_FEED_KEY_SAVE_FAILED")),
        },
        Some(target) => {
            let mut map = match load_key_map(&path) {
                Ok(m) => m,
                Err(_) => return Ok(()),
            };
            map.remove(&target);
            if map.is_empty() {
                let _ = std::fs::remove_file(&path);
                Ok(())
            } else {
                save_key_map(&path, &map)
            }
        }
    }
}

pub fn clear_saved_auth_key(dir: &Path, base_url: Option<&str>) -> Result<(), String> {
    clear_saved_auth_key_files(dir, base_url)?;
    let db_path = dir.join("market-prices.sqlite3");
    if db_path.exists() {
        if let Ok(conn) = Connection::open(&db_path) {
            let _ = conn.busy_timeout(Duration::from_secs(1));
            let _ = clear_custom_sync_meta(&conn);
        }
    }
    Ok(())
}

fn is_loopback_host(host: &str) -> bool {
    matches!(host, "localhost" | "127.0.0.1" | "[::1]" | "::1")
}

fn is_blocked_feed_ip(ip: IpAddr, allow_pinned_lan: bool, is_literal: bool) -> bool {
    crate::assistant_proxy::net_guard::is_disallowed_remote_ip(ip, allow_pinned_lan)
        || (is_literal && crate::assistant_proxy::net_guard::is_tun_fake_ipv4(ip))
}

pub fn validate_custom_feed_url(raw: &str) -> Result<reqwest::Url, String> {
    validate_custom_feed_url_inner(raw, false)
}

fn validate_custom_feed_url_with_dir(
    raw: &str,
    app_dir: Option<&Path>,
) -> Result<reqwest::Url, String> {
    let allow_pinned_lan = app_dir.is_some_and(|dir| read_tls_ca_pin(dir, raw).is_some());
    validate_custom_feed_url_inner(raw, allow_pinned_lan)
}

fn validate_custom_feed_url_inner(
    raw: &str,
    allow_pinned_lan_ip: bool,
) -> Result<reqwest::Url, String> {
    let trimmed = raw.trim();
    let lower = trimmed.to_ascii_lowercase();
    if trimmed.is_empty()
        || trimmed.len() > 256
        || trimmed.contains("..")
        || lower.contains("%2e")
        || trimmed.contains('\\')
    {
        return Err(crate::i18n_error::code("PRICE_FEED_URL_INVALID"));
    }
    let mut u = reqwest::Url::parse(trimmed)
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_URL_INVALID"))?;
    let Some(host) = u.host_str() else {
        return Err(crate::i18n_error::code("PRICE_FEED_URL_INVALID"));
    };
    let loopback = is_loopback_host(host);
    let scheme_ok = u.scheme() == "https" || (u.scheme() == "http" && loopback);
    if !scheme_ok
        || !u.username().is_empty()
        || u.password().is_some()
        || u.query().is_some()
        || u.fragment().is_some()
    {
        return Err(crate::i18n_error::code("PRICE_FEED_URL_INVALID"));
    }
    if !loopback {
        let clean_host = host.trim_matches(&['[', ']'][..]);
        let allow_lan = allow_pinned_lan_ip && u.scheme() == "https";
        if crate::assistant_proxy::net_guard::is_always_blocked_hostname(clean_host)
            || crate::assistant_proxy::net_guard::is_wildcard_ip_rebind_hostname(clean_host)
            || (!allow_lan && crate::assistant_proxy::net_guard::is_private_lan_hostname(clean_host))
        {
            return Err(crate::i18n_error::with_params(
                "PRICE_FEED_PRIVATE_IP_BLOCKED",
                json!({ "host": host, "ip": clean_host }),
            ));
        }
        if let Ok(ip) = clean_host.parse::<IpAddr>() {
            if is_blocked_feed_ip(ip, allow_lan, true) {
                return Err(crate::i18n_error::with_params(
                    "PRICE_FEED_PRIVATE_IP_BLOCKED",
                    json!({ "host": host, "ip": ip.to_string() }),
                ));
            }
        }
    }
    let path = u.path().trim_end_matches('/');
    if path.contains("..")
        || !path
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'_' | b'-'))
    {
        return Err(crate::i18n_error::code("PRICE_FEED_URL_INVALID"));
    }
    u.set_path(&format!("{path}/"));
    Ok(u)
}

/// Blocks DNS rebinding / SSRF where a remote HTTPS hostname resolves to loopback, RFC1918, CGNAT, or cloud metadata IPs.
/// Returns the validated SocketAddrs so HTTP clients pin DNS resolution directly and avoid TOCTOU rebinding.
fn ensure_safe_remote_dns_with<F>(
    url: &reqwest::Url,
    has_pinned_tls_ca: bool,
    lookup: F,
) -> Result<Vec<SocketAddr>, String>
where
    F: FnOnce(&str, u16) -> std::io::Result<Vec<SocketAddr>>,
{
    let Some(host) = url.host_str() else {
        return Err(crate::i18n_error::code("PRICE_FEED_URL_INVALID"));
    };
    if is_loopback_host(host) {
        return Ok(Vec::new());
    }
    let clean_host = host.trim_matches(&['[', ']'][..]);
    let allow_pinned_lan = has_pinned_tls_ca && url.scheme() == "https";
    if crate::assistant_proxy::net_guard::is_always_blocked_hostname(clean_host)
        || crate::assistant_proxy::net_guard::is_wildcard_ip_rebind_hostname(clean_host)
        || (!allow_pinned_lan && crate::assistant_proxy::net_guard::is_private_lan_hostname(clean_host))
    {
        return Err(crate::i18n_error::with_params(
            "PRICE_FEED_PRIVATE_IP_BLOCKED",
            json!({ "host": clean_host, "ip": clean_host }),
        ));
    }
    if let Ok(literal_ip) = clean_host.parse::<IpAddr>() {
        if is_blocked_feed_ip(literal_ip, allow_pinned_lan, true) {
            return Err(crate::i18n_error::with_params(
                "PRICE_FEED_PRIVATE_IP_BLOCKED",
                json!({ "host": clean_host, "ip": literal_ip.to_string() }),
            ));
        }
        return Ok(Vec::new());
    }
    let port = url.port_or_known_default().unwrap_or(443);
    let raw_addrs = lookup(clean_host, port)
        .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_CONNECT_FAILED", e))?;
    let filtered = crate::assistant_proxy::net_guard::filter_tun_dual_stack_addrs(raw_addrs);
    let mut resolved = Vec::with_capacity(filtered.len());
    for addr in filtered {
        if is_blocked_feed_ip(addr.ip(), allow_pinned_lan, false) {
            return Err(crate::i18n_error::with_params(
                "PRICE_FEED_PRIVATE_IP_BLOCKED",
                json!({ "host": clean_host, "ip": addr.ip().to_string() }),
            ));
        }
        resolved.push(addr);
    }
    if resolved.is_empty() {
        return Err(crate::i18n_error::with_detail(
            "PRICE_FEED_CONNECT_FAILED",
            "DNS returned no addresses",
        ));
    }
    Ok(resolved)
}

fn ensure_safe_remote_dns(
    url: &reqwest::Url,
    has_pinned_tls_ca: bool,
) -> Result<Vec<SocketAddr>, String> {
    ensure_safe_remote_dns_with(url, has_pinned_tls_ca, |h, p| {
        (h, p).to_socket_addrs().map(|iter| iter.collect())
    })
}

fn custom_http_client_for_ca(
    url: &reqwest::Url,
    resolved_addrs: &[SocketAddr],
    pinned_ca_der: Option<&[u8]>,
) -> Result<reqwest::blocking::Client, String> {
    let cert_opt = match pinned_ca_der {
        Some(ca_der) => Some(
            reqwest::Certificate::from_der(ca_der)
                .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_PAIRING_INVALID", e))?,
        ),
        None => None,
    };
    let ca_tag = match pinned_ca_der {
        Some(ca_der) => format!("{:x}", Sha256::digest(ca_der)),
        None => "system".to_string(),
    };
    let clean_host_owned = url
        .host_str()
        .map(|h| h.trim_matches(&['[', ']'][..]).to_ascii_lowercase())
        .unwrap_or_default();
    let addrs_tag = resolved_addrs
        .iter()
        .map(|a| a.to_string())
        .collect::<Vec<_>>()
        .join(",");
    let cache_key = format!("{ca_tag}|{clean_host_owned}|{addrs_tag}");

    let slot = {
        let mut map = CUSTOM_CLIENT_CACHE
            .get_or_init(|| Mutex::new(BTreeMap::new()))
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if map.len() >= 32 && !map.contains_key(&cache_key) {
            if let Some(first) = map.keys().next().cloned() {
                map.remove(&first);
            }
        }
        Arc::clone(
            map.entry(cache_key)
                .or_insert_with(|| Arc::new(Mutex::new(None))),
        )
    };
    let resolved_addrs_owned = resolved_addrs.to_vec();
    crate::assistant_proxy::cached_system_blocking_client(&slot, move |builder| {
        let mut b = builder
            .min_tls_version(reqwest::tls::Version::TLS_1_3)
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(12))
            .connect_timeout(Duration::from_secs(4))
            .user_agent("TennoLedger/0.1.26 (market-feed-client)");
        if !resolved_addrs_owned.is_empty() && !clean_host_owned.is_empty() {
            b = b.resolve_to_addrs(&clean_host_owned, &resolved_addrs_owned);
        }
        if let Some(cert) = cert_opt {
            b = b.tls_built_in_root_certs(false).add_root_certificate(cert);
        }
        b
    })
    .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_CONNECT_FAILED", e))
}

fn official_http_client() -> Result<reqwest::blocking::Client, String> {
    let cache = OFFICIAL_CLIENT_CACHE.get_or_init(|| Mutex::new(None));
    crate::assistant_proxy::cached_system_blocking_client(cache, |builder| {
        let redirect_policy = reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 4 {
                return attempt.stop();
            }
            let url = attempt.url();
            let host = url.host_str().unwrap_or("");
            let trusted = url.scheme() == "https"
                && (host == "github.com"
                    || host.ends_with(".githubusercontent.com")
                    || host == "gitlab.com"
                    || host.ends_with(".gitlab.com")
                    || host.ends_with(".gitlab-static.net"));
            if trusted {
                attempt.follow()
            } else {
                attempt.stop()
            }
        });
        builder
            .https_only(true)
            .redirect(redirect_policy)
            .timeout(Duration::from_secs(15))
            .connect_timeout(Duration::from_secs(5))
            .user_agent("TennoLedger/0.1.26 (static-feed-client)")
    })
    .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_CONNECT_FAILED", e))
}

pub fn read_config(db: &Connection) -> PriceFeedConfig {
    let mode = db
        .query_row(
            "SELECT value FROM price_meta WHERE key='feed_mode'",
            [],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .ok()
        .flatten()
        .filter(|m| matches!(m.as_str(), "official" | "custom"))
        .unwrap_or_else(|| "official".into());
    let custom_url = db
        .query_row(
            "SELECT value FROM price_meta WHERE key='feed_custom_url'",
            [],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .ok()
        .flatten()
        .unwrap_or_default();
    let contribute_enabled = db
        .query_row(
            "SELECT value FROM price_meta WHERE key='feed_contribute_enabled'",
            [],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .ok()
        .flatten()
        .map(|v| v == "true" || v == "1")
        .unwrap_or(false);
    PriceFeedConfig {
        mode,
        custom_url,
        contribute_enabled,
    }
}

pub fn write_config_with_dir(
    db: &mut Connection,
    config: &PriceFeedConfig,
    app_dir: Option<&Path>,
) -> Result<(), String> {
    if !matches!(config.mode.as_str(), "official" | "custom") {
        return Err(crate::i18n_error::code("PRICE_FEED_URL_INVALID"));
    }
    let prev_url = read_config(db).custom_url;
    let normalized_url = if config.mode == "official" {
        prev_url.clone()
    } else if config.custom_url.trim().is_empty() {
        return Err(crate::i18n_error::code("PRICE_FEED_URL_INVALID"));
    } else {
        validate_custom_feed_url_with_dir(&config.custom_url, app_dir)?.to_string()
    };
    let tx = db
        .transaction()
        .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?;
    tx.execute(
        "INSERT OR REPLACE INTO price_meta VALUES('feed_mode',?1)",
        [&config.mode],
    )
    .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?;
    tx.execute(
        "INSERT OR REPLACE INTO price_meta VALUES('feed_custom_url',?1)",
        [&normalized_url],
    )
    .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?;
    tx.execute(
        "INSERT OR REPLACE INTO price_meta VALUES('feed_contribute_enabled',?1)",
        [if config.contribute_enabled { "true" } else { "false" }],
    )
    .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?;
    if prev_url != normalized_url {
        clear_custom_sync_meta(&tx)?;
    }
    tx.commit()
        .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_TASK_FAILED", e))?;
    Ok(())
}

pub fn read_status(db: &Connection, app_dir: Option<&Path>) -> PriceFeedStatus {
    let cfg = read_config(db);
    let has_auth_key = match (app_dir, cfg.custom_url.trim().is_empty()) {
        (Some(dir), false) => read_saved_auth_key(dir, &cfg.custom_url)
            .ok()
            .flatten()
            .is_some(),
        _ => false,
    };
    let pqc_pin = match (app_dir, cfg.custom_url.trim().is_empty()) {
        (Some(dir), false) => read_pqc_pin(dir, &cfg.custom_url),
        _ => None,
    };
    let has_pinned_tls_ca = match (app_dir, cfg.custom_url.trim().is_empty()) {
        (Some(dir), false) => read_tls_ca_pin(dir, &cfg.custom_url).is_some(),
        _ => false,
    };
    let get_meta = |k: &str| -> Option<String> {
        db.query_row("SELECT value FROM price_meta WHERE key=?1", [k], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    };
    let active_source = get_meta("feed_active_source").unwrap_or_else(|| "seed".into());
    let last_synced_at = get_meta("feed_last_synced_at")
        .and_then(|s| s.parse::<i64>().ok())
        .and_then(|ts| chrono::DateTime::from_timestamp(ts, 0))
        .map(|dt| dt.to_rfc3339());
    let last_revision = get_meta("feed_last_revision")
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);
    let synced_item_count = get_meta("feed_synced_items")
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);
    let last_error = get_meta("feed_last_error").filter(|s| !s.is_empty());
    PriceFeedStatus {
        mode: cfg.mode,
        custom_url: cfg.custom_url,
        contribute_enabled: cfg.contribute_enabled,
        has_auth_key,
        has_pinned_tls_ca,
        pqc_enabled: pqc_pin.is_some(),
        pqc_key_id: pqc_pin.map(|p| p.key_id),
        active_source,
        last_synced_at,
        last_revision,
        synced_item_count,
        last_error,
    }
}

pub fn decode_bounded_gzip_json_with_sha256(
    reader: impl Read,
    is_gzip: bool,
    expected_sha256: Option<&str>,
) -> Result<Value, String> {
    let mut compressed = Vec::new();
    reader
        .take((MAX_COMPRESSED_BYTES + 1) as u64)
        .read_to_end(&mut compressed)
        .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_RESPONSE_INVALID", e))?;
    if compressed.len() > MAX_COMPRESSED_BYTES {
        return Err(crate::i18n_error::code("PRICE_FEED_RESPONSE_TOO_LARGE"));
    }
    if let Some(expected) = expected_sha256.map(str::trim).filter(|s| !s.is_empty()) {
        let actual = format!("{:x}", Sha256::digest(&compressed));
        if !actual.eq_ignore_ascii_case(expected) {
            return Err(crate::i18n_error::code("PRICE_FEED_INTEGRITY_MISMATCH"));
        }
    }
    let looks_gzip =
        is_gzip || (compressed.len() >= 2 && compressed[0] == 0x1f && compressed[1] == 0x8b);
    let json_bytes = if looks_gzip {
        let mut decoder = GzDecoder::new(&compressed[..]);
        let mut out = Vec::new();
        decoder
            .by_ref()
            .take((MAX_DECOMPRESSED_BYTES + 1) as u64)
            .read_to_end(&mut out)
            .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_RESPONSE_INVALID", e))?;
        if out.len() > MAX_DECOMPRESSED_BYTES {
            return Err(crate::i18n_error::code("PRICE_FEED_RESPONSE_TOO_LARGE"));
        }
        out
    } else {
        compressed
    };
    serde_json::from_slice(&json_bytes)
        .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_RESPONSE_INVALID", e))
}

#[cfg(test)]
pub fn decode_bounded_gzip_json(reader: impl Read, is_gzip: bool) -> Result<Value, String> {
    decode_bounded_gzip_json_with_sha256(reader, is_gzip, None)
}

pub fn probe_custom_server(
    raw_url: &str,
    inline_key: Option<&str>,
    app_dir: Option<&Path>,
) -> Result<PriceFeedProbeResult, String> {
    let pinned_ca = app_dir.and_then(|dir| read_tls_ca_pin(dir, raw_url));
    let base = validate_custom_feed_url_inner(raw_url, pinned_ca.is_some())?;
    let resolved_addrs = ensure_safe_remote_dns(&base, pinned_ca.is_some())?;
    let auth_key = match inline_key.map(str::trim).filter(|s| !s.is_empty()) {
        Some(k) => Some(validate_auth_key(k)?),
        None => match app_dir {
            Some(dir) => read_saved_auth_key(dir, base.as_str()).ok().flatten(),
            None => None,
        },
    };
    let client = custom_http_client_for_ca(&base, &resolved_addrs, pinned_ca.as_deref())?;
    let started = Instant::now();
    let pqc_state = negotiate_server_pqc(&client, &base, app_dir)?;
    let pqc = pqc_state.identity;
    let endpoint = base
        .join("api/v1/feed/status?platform=pc")
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_URL_INVALID"))?;
    let mut req = client.get(endpoint).header("Accept", "application/json");
    if let Some(ref k) = auth_key {
        if let Some(ref pqc_id) = pqc {
            let hdr = seal_pqc_auth_header(pqc_id, k, "feed-read")?;
            req = req.header("X-TL-PQC-Envelope", hdr);
        } else {
            req = req.bearer_auth(k);
        }
    }
    let resp = req
        .send()
        .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_CONNECT_FAILED", e))?;
    let latency_ms = started.elapsed().as_millis() as u64;
    if !resp.status().is_success() {
        return Err(crate::i18n_error::with_params(
            "PRICE_FEED_HTTP_ERROR",
            json!({ "status": resp.status().as_u16() }),
        ));
    }
    let mut bytes = Vec::new();
    resp.take((MAX_STATUS_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_RESPONSE_INVALID", e))?;
    if bytes.len() > MAX_STATUS_BYTES {
        return Err(crate::i18n_error::code("PRICE_FEED_RESPONSE_TOO_LARGE"));
    }
    let body: Value = serde_json::from_slice(&bytes)
        .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_RESPONSE_INVALID", e))?;
    if body.get("ok").and_then(Value::as_bool) != Some(true) {
        return Err(crate::i18n_error::with_detail(
            "PRICE_FEED_RESPONSE_INVALID",
            "status probe missing ok=true",
        ));
    }
    Ok(PriceFeedProbeResult {
        ok: true,
        latency_ms,
        service: body
            .get("service")
            .and_then(Value::as_str)
            .unwrap_or("market-edge")
            .to_string(),
        revision: body.get("revision").and_then(Value::as_u64).unwrap_or(0),
        item_count: body.get("itemCount").and_then(Value::as_u64).unwrap_or(0),
        fresh_count: body.get("freshCount").and_then(Value::as_u64).unwrap_or(0),
        read_auth_required: body
            .get("readAuthRequired")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        contribute_auth_required: body
            .get("contributeAuthRequired")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        can_contribute: body
            .get("canContribute")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        poller_enabled: body
            .get("pollerEnabled")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        pqc_enabled: pqc.is_some(),
        pqc_key_id: pqc.map(|p| p.key_id),
    })
}

pub enum FetchedFeedPayload {
    NotModified { source_label: String },
    Payload {
        source_label: String,
        etag: Option<String>,
        etag_meta_key: Option<String>,
        custom_rev_key: Option<String>,
        body: Value,
    },
}

fn fetch_official_manifest_info_with_pins(
    client: &reqwest::blocking::Client,
    manifest_url: &str,
    pinned_ed25519_pem: Option<&str>,
    pinned_pqc_b64: Option<&str>,
) -> Result<OfficialManifestInfo, String> {
    let url = reqwest::Url::parse(manifest_url)
        .map_err(|_| crate::i18n_error::code("PRICE_FEED_URL_INVALID"))?;
    let resp = client
        .get(url)
        .send()
        .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_CONNECT_FAILED", e))?;
    if !resp.status().is_success() {
        return Err(crate::i18n_error::with_params(
            "PRICE_FEED_HTTP_ERROR",
            json!({ "status": resp.status().as_u16() }),
        ));
    }
    let mut bytes = Vec::new();
    resp.take((MAX_STATUS_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_RESPONSE_INVALID", e))?;
    if bytes.len() > MAX_STATUS_BYTES {
        return Err(crate::i18n_error::code("PRICE_FEED_RESPONSE_TOO_LARGE"));
    }
    let v: Value = serde_json::from_slice(&bytes)
        .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_RESPONSE_INVALID", e))?;
    verify_official_manifest_json(&v, pinned_ed25519_pem, pinned_pqc_b64)
}

fn fetch_official_manifest_info(
    client: &reqwest::blocking::Client,
    manifest_url: &str,
) -> Result<OfficialManifestInfo, String> {
    fetch_official_manifest_info_with_pins(
        client,
        manifest_url,
        option_env!("TENNOLEDGER_DATA_FEED_ED25519_PUBKEY_PEM"),
        option_env!("TENNOLEDGER_DATA_FEED_PQC_DSA_PUBKEY_B64"),
    )
}

#[allow(dead_code)]
fn fetch_official_manifest_sha256(
    client: &reqwest::blocking::Client,
    manifest_url: &str,
) -> Result<String, String> {
    fetch_official_manifest_info(client, manifest_url).map(|info| info.snapshot_sha256)
}

fn fetch_snapshot_url(
    client: &reqwest::blocking::Client,
    url: reqwest::Url,
    auth_key: Option<&str>,
    pqc_identity: Option<&PqcServerIdentity>,
    expected_pqc_dsa_pub: Option<&[u8; ml_dsa_65::PK_LEN]>,
    cached_etag: Option<&str>,
    expected_sha256: Option<&str>,
    source_label: &str,
    etag_meta_key: Option<String>,
    custom_rev_key: Option<String>,
) -> Result<FetchedFeedPayload, String> {
    let mut req = client.get(url);
    if let Some(k) = auth_key {
        if let Some(pqc) = pqc_identity {
            let hdr = seal_pqc_auth_header(pqc, k, "feed-read")?;
            req = req.header("X-TL-PQC-Envelope", hdr);
        } else {
            req = req.bearer_auth(k);
        }
    }
    if let Some(etag) = cached_etag.filter(|e| !e.is_empty()) {
        req = req.header("If-None-Match", etag);
    }
    let resp = req
        .send()
        .map_err(|e| crate::i18n_error::with_detail("PRICE_FEED_CONNECT_FAILED", e))?;
    if resp.status().as_u16() == 304 {
        return Ok(FetchedFeedPayload::NotModified {
            source_label: source_label.to_string(),
        });
    }
    if !resp.status().is_success() {
        return Err(crate::i18n_error::with_params(
            "PRICE_FEED_HTTP_ERROR",
            json!({ "status": resp.status().as_u16() }),
        ));
    }
    let etag = resp
        .headers()
        .get("etag")
        .and_then(|h| h.to_str().ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s.len() <= 128);
    let is_gz = resp
        .headers()
        .get("content-type")
        .and_then(|h| h.to_str().ok())
        .is_some_and(|ct| ct.contains("gzip") || ct.contains("octet-stream"));
    let body = decode_bounded_gzip_json_with_sha256(resp, is_gz, expected_sha256)?;
    if !body.get("items").is_some_and(Value::is_object) {
        return Err(crate::i18n_error::with_detail(
            "PRICE_FEED_RESPONSE_INVALID",
            "missing items map",
        ));
    }
    if let Some(pqc) = pqc_identity {
        verify_feed_payload_pqc(&body, &pqc.dsa_raw_pub)?;
    } else if let Some(dsa_pub) = expected_pqc_dsa_pub {
        verify_feed_payload_pqc(&body, dsa_pub)?;
    } else if let Some(pqc_val) = body.get("pqc").filter(|v| v.is_object()) {
        let dsa_b64 = pqc_val
            .get("dsaPublicKeyB64")
            .and_then(Value::as_str)
            .map(str::trim)
            .ok_or_else(|| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;
        let dsa_vec = B64_STD
            .decode(dsa_b64)
            .map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;
        let dsa_arr: [u8; ml_dsa_65::PK_LEN] = dsa_vec
            .try_into()
            .map_err(|_| crate::i18n_error::code("PRICE_FEED_PQC_VERIFY_FAILED"))?;
        verify_feed_payload_pqc(&body, &dsa_arr)?;
    }
    Ok(FetchedFeedPayload::Payload {
        source_label: source_label.to_string(),
        etag,
        etag_meta_key,
        custom_rev_key,
        body,
    })
}

pub fn fetch_best_available_feed(
    cfg: &PriceFeedConfig,
    platform: &str,
    custom_since_rev: u64,
    etags: &BTreeMap<String, String>,
    app_dir: Option<&Path>,
) -> Result<(FetchedFeedPayload, Option<String>), String> {
    let mut custom_warning: Option<String> = None;

    if cfg.mode == "custom" && !cfg.custom_url.trim().is_empty() {
        let pinned_ca = app_dir.and_then(|dir| read_tls_ca_pin(dir, &cfg.custom_url));
        match validate_custom_feed_url_inner(&cfg.custom_url, pinned_ca.is_some()).and_then(|u| {
            let addrs = ensure_safe_remote_dns(&u, pinned_ca.is_some())?;
            Ok((u, addrs))
        }) {
            Ok((base, resolved_addrs)) => {
                let auth_key = app_dir
                    .and_then(|dir| read_saved_auth_key(dir, base.as_str()).ok().flatten());
                let rev_key = format!("feed_custom_rev:{platform}");
                match custom_http_client_for_ca(&base, &resolved_addrs, pinned_ca.as_deref()) {
                    Ok(client) => match negotiate_server_pqc(&client, &base, app_dir) {
                        Ok(pqc_state) => {
                            let pqc_opt = pqc_state.identity;
                            let read_auth_key = if pqc_state.read_auth_required || pqc_opt.is_none()
                            {
                                auth_key.as_deref()
                            } else {
                                None
                            };
                            let mut skip_custom_etag = false;
                            if custom_since_rev > 0 {
                                let mut delta_rel = format!(
                                    "api/v1/feed/delta?platform={platform}&since={custom_since_rev}"
                                );
                                if let Some(ref pqc_id) = pqc_opt {
                                    delta_rel.push_str(&format!("&pqcKeyId={}", pqc_id.key_id));
                                }
                                if let Some(inst) = etags
                                    .get("feed_custom_instance")
                                    .map(String::as_str)
                                    .map(str::trim)
                                    .filter(|s| !s.is_empty())
                                {
                                    delta_rel.push_str(&format!("&instanceId={inst}"));
                                }
                                if let Ok(delta_url) = base.join(&delta_rel) {
                                    let mut req =
                                        client.get(delta_url).header("Accept", "application/json");
                                    let mut header_ok = true;
                                    if let Some(k) = read_auth_key {
                                        if let Some(ref pqc_id) = pqc_opt {
                                            match seal_pqc_auth_header(pqc_id, k, "feed-read") {
                                                Ok(hdr) => {
                                                    req = req.header("X-TL-PQC-Envelope", hdr);
                                                }
                                                Err(e) => {
                                                    custom_warning = Some(e);
                                                    header_ok = false;
                                                }
                                            }
                                        } else {
                                            req = req.bearer_auth(k);
                                        }
                                    }
                                    if header_ok {
                                        if let Ok(resp) = req.send() {
                                            if resp.status().as_u16() == 410 {
                                                skip_custom_etag = true;
                                            } else if resp.status().is_success() {
                                                if let Ok(body) =
                                                    decode_bounded_gzip_json_with_sha256(
                                                        resp, false, None,
                                                    )
                                                {
                                                    let pqc_verified = match pqc_opt {
                                                        Some(ref pqc_id) => verify_feed_payload_pqc(
                                                            &body,
                                                            &pqc_id.dsa_raw_pub,
                                                        )
                                                        .map_err(|e| {
                                                            custom_warning = Some(e);
                                                        })
                                                        .is_ok(),
                                                        None => true,
                                                    };
                                                    let full_reset = body
                                                        .get("fullResetRequired")
                                                        .and_then(Value::as_bool)
                                                        .unwrap_or(false);
                                                    if full_reset {
                                                        skip_custom_etag = true;
                                                    }
                                                    if pqc_verified
                                                        && !full_reset
                                                        && body
                                                            .get("items")
                                                            .is_some_and(Value::is_object)
                                                    {
                                                        return Ok((
                                                            FetchedFeedPayload::Payload {
                                                                source_label: "custom-delta".into(),
                                                                etag: None,
                                                                etag_meta_key: None,
                                                                custom_rev_key: Some(rev_key),
                                                                body,
                                                            },
                                                            None,
                                                        ));
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }

                            if custom_warning.is_none() {
                                if let Ok(snap_url) = base.join(&format!(
                                    "api/v1/feed/snapshot.json.gz?platform={platform}"
                                )) {
                                    let etag_key = format!("feed_etag:custom:{platform}");
                                    let cached_etag = if skip_custom_etag {
                                        None
                                    } else {
                                        etags.get(&etag_key).map(String::as_str)
                                    };
                                    match fetch_snapshot_url(
                                        &client,
                                        snap_url,
                                        read_auth_key,
                                        pqc_opt.as_ref(),
                                        None,
                                        cached_etag,
                                        None,
                                        "custom-snapshot",
                                        Some(etag_key),
                                        Some(rev_key),
                                    ) {
                                        Ok(payload) => return Ok((payload, None)),
                                        Err(e) => custom_warning = Some(e),
                                    }
                                }
                            }
                        }
                        Err(e) => custom_warning = Some(e),
                    },
                    Err(e) => custom_warning = Some(e),
                }
            }
            Err(e) => custom_warning = Some(e),
        }
    }

    if platform != "pc" {
        return Err(custom_warning.unwrap_or_else(|| {
            crate::i18n_error::with_detail(
                "PRICE_FEED_CONNECT_FAILED",
                "no static mirror for platform",
            )
        }));
    }

    let official_client = official_http_client()?;
    let mirrors = [
        (
            "official-gitlab",
            OFFICIAL_GITLAB_SNAPSHOT_URL,
            OFFICIAL_GITLAB_MANIFEST_URL,
        ),
        (
            "official-github",
            OFFICIAL_GITHUB_SNAPSHOT_URL,
            OFFICIAL_GITHUB_MANIFEST_URL,
        ),
    ];
    let mut last_err = String::new();
    for (label, raw_url, manifest_url) in mirrors {
        let Ok(url) = reqwest::Url::parse(raw_url) else {
            continue;
        };
        let manifest_info = match fetch_official_manifest_info(&official_client, manifest_url) {
            Ok(info) => info,
            Err(e) => {
                last_err = e;
                continue;
            }
        };
        let etag_key = format!("feed_etag:{label}:{platform}");
        match fetch_snapshot_url(
            &official_client,
            url,
            None,
            None,
            manifest_info.pqc_dsa_pub.as_ref(),
            etags.get(&etag_key).map(String::as_str),
            Some(manifest_info.snapshot_sha256.as_str()),
            label,
            Some(etag_key),
            None,
        ) {
            Ok(payload) => return Ok((payload, custom_warning)),
            Err(e) => last_err = e,
        }
    }
    Err(custom_warning.unwrap_or(last_err))
}

/// Queues ONLY the public catalog slug (never raw order books, seller IDs, or user session info)
/// as a delayed batch refresh hint for an opted-in self-hosted Market Edge server.
pub fn enqueue_public_refresh_hint(slug: &str, platform: &str) {
    if slug.is_empty()
        || slug.len() > 100
        || !slug
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    {
        return;
    }
    let q_lock = REFRESH_HINT_QUEUE.get_or_init(|| Mutex::new(VecDeque::new()));
    if let Ok(mut queue) = q_lock.lock() {
        let pair = (slug.to_string(), platform.to_string());
        if queue.contains(&pair) {
            return;
        }
        if queue.len() >= MAX_CONTRIBUTE_QUEUE {
            queue.pop_front();
        }
        queue.push_back(pair);
    }
}

pub fn flush_public_refresh_hints(cfg: &PriceFeedConfig, app_dir: Option<&Path>) {
    let q_lock = REFRESH_HINT_QUEUE.get_or_init(|| Mutex::new(VecDeque::new()));
    let mut batch: Vec<(String, String)> = {
        let Ok(mut queue) = q_lock.lock() else {
            return;
        };
        if queue.is_empty() {
            return;
        }
        if cfg.mode != "custom" || !cfg.contribute_enabled || cfg.custom_url.trim().is_empty() {
            queue.clear();
            return;
        }
        let n = queue.len().min(30);
        queue.drain(..n).collect()
    };
    if batch.is_empty() {
        return;
    }
    let pinned_ca = app_dir.and_then(|dir| read_tls_ca_pin(dir, &cfg.custom_url));
    let Ok(base) = validate_custom_feed_url_inner(&cfg.custom_url, pinned_ca.is_some()) else {
        return;
    };
    let Ok(resolved_addrs) = ensure_safe_remote_dns(&base, pinned_ca.is_some()) else {
        return;
    };
    let auth_key = app_dir.and_then(|dir| read_saved_auth_key(dir, base.as_str()).ok().flatten());
    let Some(ref k) = auth_key else {
        return;
    };
    let Ok(client) = custom_http_client_for_ca(&base, &resolved_addrs, pinned_ca.as_deref()) else {
        return;
    };
    let Ok(pqc_state) = negotiate_server_pqc(&client, &base, app_dir) else {
        return;
    };
    let pqc_opt = pqc_state.identity;

    // Sort/mix slugs lexicographically instead of arrival order so server cannot infer exact interaction sequence.
    batch.sort();
    let mut by_platform: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (slug, platform) in batch {
        by_platform.entry(platform).or_default().push(slug);
    }

    for (platform, slugs) in by_platform {
        if let Some(ref pqc_id) = pqc_opt {
            let Ok(pqc_endpoint) = base.join("api/v1/feed/pqc-observations") else {
                continue;
            };
            let Ok(jti) = random_jti() else {
                continue;
            };
            let ts_ms = chrono::Utc::now().timestamp_millis();
            let Ok(envelope) = seal_pqc_envelope(
                pqc_id,
                &json!({
                    "authKey": k,
                    "tsMs": ts_ms,
                    "jti": jti,
                    "purpose": "feed-contribute",
                    "platform": platform,
                    "slugs": slugs,
                }),
            ) else {
                continue;
            };
            let _ = client
                .post(pqc_endpoint)
                .header("Content-Type", "application/json;charset=UTF-8")
                .json(&json!({ "envelope": envelope }))
                .send();
        } else if let Ok(legacy_endpoint) = base.join("api/v1/feed/observations") {
            let _ = client
                .post(legacy_endpoint)
                .header("Content-Type", "application/json;charset=UTF-8")
                .bearer_auth(k)
                .json(&json!({
                    "platform": platform,
                    "slugs": slugs,
                }))
                .send();
        }
    }
}

pub fn record_sync_meta(
    db: &Connection,
    source_label: &str,
    revision: Option<u64>,
    synced_count: Option<u64>,
    etag_pair: Option<(&str, &str)>,
    custom_rev_pair: Option<(&str, u64)>,
    warning: Option<&str>,
    at: i64,
) -> Result<(), String> {
    let _ = db.execute(
        "INSERT OR REPLACE INTO price_meta VALUES('feed_active_source',?1)",
        [source_label],
    );
    let _ = db.execute(
        "INSERT OR REPLACE INTO price_meta VALUES('feed_last_synced_at',?1)",
        [at.to_string()],
    );
    if let Some(rev) = revision.filter(|r| *r > 0) {
        let _ = db.execute(
            "INSERT OR REPLACE INTO price_meta VALUES('feed_last_revision',?1)",
            [rev.to_string()],
        );
    }
    if let Some(cnt) = synced_count {
        let _ = db.execute(
            "INSERT OR REPLACE INTO price_meta VALUES('feed_synced_items',?1)",
            [cnt.to_string()],
        );
    }
    if let Some((etag_key, etag_val)) = etag_pair {
        let _ = db.execute(
            "INSERT OR REPLACE INTO price_meta VALUES(?1,?2)",
            params![etag_key, etag_val],
        );
    }
    if let Some((rev_key, rev_val)) = custom_rev_pair {
        if rev_val > 0 {
            let _ = db.execute(
                "INSERT OR REPLACE INTO price_meta VALUES(?1,?2)",
                params![rev_key, rev_val.to_string()],
            );
        } else {
            let _ = db.execute("DELETE FROM price_meta WHERE key=?1", [rev_key]);
        }
    }
    let _ = db.execute(
        "INSERT OR REPLACE INTO price_meta VALUES('feed_last_error',?1)",
        [warning.unwrap_or("")],
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::GzEncoder;
    use flate2::Compression;

    #[test]
    fn custom_url_enforces_https_or_loopback_and_blocks_lan_http_and_private_ip_ssrf() {
        assert!(validate_custom_feed_url("https://market.example.com").is_ok());
        assert!(validate_custom_feed_url("https://market.example.com/edge").is_ok());
        assert!(validate_custom_feed_url("http://localhost:8791").is_ok());
        assert!(validate_custom_feed_url("http://127.0.0.1:8791").is_ok());

        // Plaintext HTTP on LAN IP or public IP must be rejected so Bearer keys never leak over LAN
        assert!(validate_custom_feed_url("http://192.168.1.50:8791").is_err());
        assert!(validate_custom_feed_url("http://10.0.0.12:8791").is_err());
        assert!(validate_custom_feed_url("http://market.example.com").is_err());
        assert!(validate_custom_feed_url("http://8.8.8.8:8791").is_err());
        // Cloud metadata & RFC1918 literal IPs blocked even over https
        assert!(validate_custom_feed_url("https://169.254.169.254").is_err());
        assert!(validate_custom_feed_url("https://192.168.1.50:8791").is_err());
        // Embedded credentials, traversal, and query strings blocked
        assert!(validate_custom_feed_url("https://user:pass@market.example.com").is_err());
        assert!(validate_custom_feed_url("https://market.example.com/../admin").is_err());
        assert!(validate_custom_feed_url("https://market.example.com?token=1").is_err());
    }

    #[test]
    fn bounded_gzip_decoder_verifies_sha256_and_blocks_tampered_or_oversized_streams() {
        let payload = json!({"schemaVersion": 2, "items": {"mesa_prime_set": {"medianPlat": 80}}});
        let mut enc = GzEncoder::new(Vec::new(), Compression::default());
        enc.write_all(payload.to_string().as_bytes()).unwrap();
        let gz = enc.finish().unwrap();
        let good_sha = format!("{:x}", Sha256::digest(&gz));

        let decoded =
            decode_bounded_gzip_json_with_sha256(&gz[..], true, Some(&good_sha)).unwrap();
        assert_eq!(decoded["items"]["mesa_prime_set"]["medianPlat"], 80);

        let tampered_err = decode_bounded_gzip_json_with_sha256(
            &gz[..],
            true,
            Some("0000000000000000000000000000000000000000000000000000000000000000"),
        )
        .unwrap_err();
        assert!(tampered_err.contains("PRICE_FEED_INTEGRITY_MISMATCH"));

        let mut bomb_enc = GzEncoder::new(Vec::new(), Compression::fast());
        let chunk = vec![b' '; 1024 * 1024];
        for _ in 0..17 {
            bomb_enc.write_all(&chunk).unwrap();
        }
        let bomb_gz = bomb_enc.finish().unwrap();
        let err = decode_bounded_gzip_json(&bomb_gz[..], true).unwrap_err();
        assert!(err.contains("PRICE_FEED_RESPONSE_TOO_LARGE"));
    }

    #[cfg(windows)]
    #[test]
    fn dpapi_key_store_enforces_32_char_minimum_and_roundtrips_cleanly() {
        let dir = std::env::temp_dir().join(format!(
            "tenno-price-feed-dpapi-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let url = "https://market.example.com";
        assert!(store_saved_auth_key(&dir, url, "too-short-key").is_err());
        let strong = "clan-contribute-strong-secret-key-0123456789";
        store_saved_auth_key(&dir, url, strong).unwrap();
        assert_eq!(read_saved_auth_key(&dir, url).unwrap().as_deref(), Some(strong));
        clear_saved_auth_key(&dir, Some(url)).unwrap();
        assert!(read_saved_auth_key(&dir, url).unwrap().is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn csprng_keygen_and_fips_203_204_pqc_roundtrip_and_tamper_detection() {
        use fips203::traits::{Decaps as _, KeyGen as _, SerDes as _};
        use fips204::traits::{KeyGen as _, SerDes as _, Signer as _};

        let k1 = generate_strong_auth_key().unwrap();
        let k2 = generate_strong_auth_key().unwrap();
        assert!(k1.starts_with("tlk_") && k1.len() >= 44);
        assert_ne!(k1, k2);
        assert!(validate_auth_key(&k1).is_ok());

        let (dsa_pk, dsa_sk) = ml_dsa_65::KG::try_keygen().unwrap();
        let dsa_raw = dsa_pk.into_bytes();
        let (kem_ek, kem_dk) = ml_kem_768::KG::try_keygen().unwrap();
        let kem_raw = kem_ek.into_bytes();
        let key_id = compute_pqc_key_id(&dsa_raw);
        let dsa_b64 = B64_STD.encode(dsa_raw);
        let kem_b64 = B64_STD.encode(kem_raw);
        let bind_msg = format!("TL-PQC-KEM-V1|{key_id}|{kem_b64}");
        let bind_sig = dsa_sk.try_sign(bind_msg.as_bytes(), &[]).unwrap();

        let pqc_meta = json!({
            "keyId": key_id,
            "dsaPublicKeyB64": dsa_b64,
            "kemPublicKeyB64": kem_b64,
            "kemSignatureB64": B64_STD.encode(bind_sig),
        });
        let identity = parse_and_verify_pqc_public_meta(&pqc_meta).unwrap();
        assert_eq!(identity.key_id, key_id);

        // Seal ML-KEM-768 + AES-256-GCM envelope and decapsulate/decrypt
        let plain = json!({"authKey": k1, "tsMs": 1765360000000i64, "jti": "jti_test_1234567890", "slugs": ["glaive_prime_set"]});
        let env = seal_pqc_envelope(&identity, &plain).unwrap();
        let kem_ct_vec = B64_STD.decode(env["kemCtB64"].as_str().unwrap()).unwrap();
        let kem_ct_arr: [u8; ml_kem_768::CT_LEN] = kem_ct_vec.try_into().unwrap();
        let ssk = kem_dk
            .try_decaps(&ml_kem_768::CipherText::try_from_bytes(kem_ct_arr).unwrap())
            .unwrap()
            .into_bytes();
        let iv_vec = B64_STD.decode(env["ivB64"].as_str().unwrap()).unwrap();
        let iv_arr: [u8; 12] = iv_vec.try_into().unwrap();
        let prk = Salt::new(HKDF_SHA256, &iv_arr).extract(&ssk);
        let info = format!("TL-PQC-ENVELOPE-V1|{key_id}");
        let info_parts = [info.as_bytes()];
        let mut aes_bytes = [0u8; 32];
        prk.expand(&info_parts, HKDF_SHA256)
            .unwrap()
            .fill(&mut aes_bytes)
            .unwrap();
        let open_key = LessSafeKey::new(UnboundKey::new(&AES_256_GCM, &aes_bytes).unwrap());
        let mut ct_buf = B64_STD.decode(env["ctB64"].as_str().unwrap()).unwrap();
        let aad = format!("TL-PQC-AAD-V1|{key_id}");
        let opened = open_key
            .open_in_place(
                Nonce::assume_unique_for_key(iv_arr),
                Aad::from(aad.as_bytes()),
                &mut ct_buf,
            )
            .unwrap();
        let opened_json: Value = serde_json::from_slice(opened).unwrap();
        assert_eq!(opened_json["authKey"], plain["authKey"]);

        // Sign & verify feed payload with ML-DSA-65, and reject tampered price
        let items = json!({
            "glaive_prime_set": {
                "updatedAt": "2026-12-10T12:00:00.000Z",
                "quote": {"price": 140.0, "sampleCount": 3}
            }
        });
        let items_sha = compute_canonical_feed_items_digest(&items).unwrap();
        let feed_msg = format!("TL-FEED-V2|pc|7|2026-12-10T12:00:00.000Z|{items_sha}");
        let feed_sig = dsa_sk.try_sign(feed_msg.as_bytes(), &[]).unwrap();
        let signed_feed = json!({
            "platform": "pc",
            "revision": 7,
            "generatedAt": "2026-12-10T12:00:00.000Z",
            "items": items,
            "pqc": {
                "alg": "ML-DSA-65",
                "keyId": key_id,
                "dsaPublicKeyB64": dsa_b64,
                "itemsSha256": items_sha,
                "signatureB64": B64_STD.encode(feed_sig),
            }
        });
        assert!(verify_feed_payload_pqc(&signed_feed, &identity.dsa_raw_pub).is_ok());

        let mut tampered_feed = signed_feed.clone();
        tampered_feed["items"]["glaive_prime_set"]["quote"]["price"] = json!(1.0);
        assert!(verify_feed_payload_pqc(&tampered_feed, &identity.dsa_raw_pub).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn cross_language_node24_openssl_and_rust_fips_pqc_interop_and_tofu_pinning() {
        use std::io::BufRead;
        use std::process::{Command, Stdio};

        let candidates = [
            std::env::var("NODE24_BIN").unwrap_or_default(),
            r"C:\Users\ASUS\AppData\Local\Author Software\nvm\installs\v24.22.3\node.exe"
                .to_string(),
            "node".to_string(),
        ];
        let node_bin = candidates.into_iter().find(|bin| {
            !bin.is_empty()
                && Command::new(bin)
                    .arg("-v")
                    .output()
                    .ok()
                    .and_then(|o| String::from_utf8(o.stdout).ok())
                    .is_some_and(|v| v.trim().starts_with("v24.") || v.trim().starts_with("v25."))
        });
        let Some(node_bin) = node_bin else {
            return;
        };

        let dir = std::env::temp_dir().join(format!(
            "tenno-pqc-interop-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        let srv1_dir = dir.join("srv1");
        let srv2_dir = dir.join("srv2");
        let client_dir = dir.join("client");
        std::fs::create_dir_all(&srv1_dir).unwrap();
        std::fs::create_dir_all(&srv2_dir).unwrap();
        std::fs::create_dir_all(&client_dir).unwrap();

        let repo_root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .parent()
            .unwrap();
        let server_mjs = repo_root
            .join("services/market-edge/server.mjs")
            .to_string_lossy()
            .replace('\\', "/");
        let script_path = dir.join("harness.mjs");
        std::fs::write(
            &script_path,
            format!(
                r#"import {{ createMarketEdgeServer, loadOrBootstrapContributeKey }} from 'file:///{server_mjs}';
const [srvDir, portArg] = process.argv.slice(2);
const dbPath = `${{srvDir}}/market.sqlite`;
const keyFilePath = `${{srvDir}}/market-edge.key`;
const adminToken = 'admin_interop_test_secret_key_0123456789';
const booted = loadOrBootstrapContributeKey(keyFilePath);
const srv = createMarketEdgeServer({{ dbPath, keyFilePath, autoBootstrapKey: true, adminToken, logger: null }});
await new Promise(r => srv.listen(Number(portArg || 0), '127.0.0.1', r));
const port = srv.address().port;
await fetch(`http://127.0.0.1:${{port}}/api/v1/ingest/wfm`, {{
  method: 'POST',
  headers: {{ 'Content-Type': 'application/json', Authorization: `Bearer ${{adminToken}}` }},
  body: JSON.stringify({{
    platform: 'pc',
    orders: [
      {{ slug: 'glaive_prime_set', platinum: 140, quantity: 3, orderType: 'sell', userStatus: 'ingame' }},
      {{ slug: 'glaive_prime_set', platinum: 145, quantity: 2, orderType: 'sell', userStatus: 'ingame' }},
    ],
  }}),
}});
process.stdout.write(JSON.stringify({{ port, bootKey: booted.key, keyId: srv.pqcPublicIdentity.keyId }}) + '\n');
process.stdin.resume();
process.stdin.on('end', () => srv.close(() => process.exit(0)));
"#
            ),
        )
        .unwrap();

        let mut child1 = Command::new(&node_bin)
            .arg(&script_path)
            .arg(&srv1_dir)
            .arg("0")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut line1 = String::new();
        std::io::BufReader::new(child1.stdout.take().unwrap())
            .read_line(&mut line1)
            .unwrap();
        let meta1: Value = serde_json::from_str(&line1).unwrap();
        let port = meta1["port"].as_u64().unwrap();
        let boot_key = meta1["bootKey"].as_str().unwrap();
        let srv1_key_id = meta1["keyId"].as_str().unwrap();
        let base_url = format!("http://127.0.0.1:{port}");

        store_saved_auth_key(&client_dir, &base_url, boot_key).unwrap();
        let probe = probe_custom_server(&base_url, None, Some(&client_dir)).unwrap();
        assert!(probe.ok);
        assert!(probe.pqc_enabled);
        assert_eq!(probe.pqc_key_id.as_deref(), Some(srv1_key_id));
        assert!(probe.can_contribute);

        let cfg = PriceFeedConfig {
            mode: "custom".into(),
            custom_url: base_url.clone(),
            contribute_enabled: true,
        };
        let (fetched, warn) =
            fetch_best_available_feed(&cfg, "pc", 0, &BTreeMap::new(), Some(&client_dir)).unwrap();
        assert!(warn.is_none());
        match fetched {
            FetchedFeedPayload::Payload {
                source_label, body, ..
            } => {
                assert_eq!(source_label, "custom-snapshot");
                assert_eq!(body["items"]["glaive_prime_set"]["quote"]["price"], 140.0);
            }
            _ => panic!("expected verified PQC snapshot payload"),
        }

        enqueue_public_refresh_hint("nikana_prime_set", "pc");
        flush_public_refresh_hints(&cfg, Some(&client_dir));

        drop(child1.stdin.take());
        let _ = child1.wait();

        // Spawn second server with different PQC identity on the SAME port -> TOFU pin must block MITM
        let mut child2 = Command::new(&node_bin)
            .arg(&script_path)
            .arg(&srv2_dir)
            .arg(port.to_string())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut line2 = String::new();
        std::io::BufReader::new(child2.stdout.take().unwrap())
            .read_line(&mut line2)
            .unwrap();
        let meta2: Value = serde_json::from_str(&line2).unwrap();
        assert_ne!(meta2["keyId"].as_str(), Some(srv1_key_id));

        let mitm_err = probe_custom_server(&base_url, None, Some(&client_dir)).unwrap_err();
        assert!(
            mitm_err.contains("PRICE_FEED_PQC_PIN_MISMATCH"),
            "unexpected err: {mitm_err}"
        );

        // Clearing saved key resets TOFU pin so user can deliberately re-trust a reinstalled server
        clear_saved_auth_key(&client_dir, Some(&base_url)).unwrap();
        let repinned = probe_custom_server(&base_url, None, Some(&client_dir)).unwrap();
        assert_eq!(repinned.pqc_key_id.as_deref(), meta2["keyId"].as_str());

        drop(child2.stdin.take());
        let _ = child2.wait();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn domainless_ip_tls13_pinned_ca_pairing_and_pqc_roundtrip() {
        use std::io::BufRead;
        use std::process::{Command, Stdio};

        let node_candidates = [
            std::env::var("NODE24_BIN").unwrap_or_default(),
            r"C:\Users\ASUS\AppData\Local\Author Software\nvm\installs\v24.22.3\node.exe"
                .to_string(),
            "node".to_string(),
        ];
        let Some(node_bin) = node_candidates.into_iter().find(|bin| {
            !bin.is_empty()
                && Command::new(bin)
                    .arg("-v")
                    .output()
                    .ok()
                    .and_then(|o| String::from_utf8(o.stdout).ok())
                    .is_some_and(|v| v.trim().starts_with("v24.") || v.trim().starts_with("v25."))
        }) else {
            return;
        };

        let openssl_candidates = [
            r"C:\Program Files\Git\usr\bin\openssl.exe".to_string(),
            "openssl".to_string(),
        ];
        let Some(openssl_bin) = openssl_candidates.into_iter().find(|bin| {
            Command::new(bin)
                .arg("version")
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false)
        }) else {
            return;
        };

        let dir = std::env::temp_dir().join(format!(
            "tenno-ip-tls-pairing-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        let ca1_dir = dir.join("ca1");
        let ca2_dir = dir.join("ca2");
        let client_dir = dir.join("client");
        std::fs::create_dir_all(&ca1_dir).unwrap();
        std::fs::create_dir_all(&ca2_dir).unwrap();
        std::fs::create_dir_all(&client_dir).unwrap();

        let gen_cert_bundle = |out_dir: &Path| {
            let ca_key = out_dir.join("ca.key");
            let ca_crt = out_dir.join("ca.crt");
            let ca_der = out_dir.join("ca.der");
            let srv_key = out_dir.join("server.key");
            let srv_csr = out_dir.join("server.csr");
            let srv_crt = out_dir.join("server.crt");
            let ext_cnf = out_dir.join("ext.cnf");
            std::fs::write(
                &ext_cnf,
                "basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:127.0.0.1\n",
            )
            .unwrap();
            assert!(Command::new(&openssl_bin)
                .args(["ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out"])
                .arg(&ca_key)
                .status()
                .unwrap()
                .success());
            assert!(Command::new(&openssl_bin)
                .args([
                    "req",
                    "-new",
                    "-x509",
                    "-sha256",
                    "-days",
                    "365",
                    "-subj",
                    "/CN=TennoLedger Test CA",
                    "-addext",
                    "basicConstraints=critical,CA:TRUE,pathlen:0",
                    "-addext",
                    "keyUsage=critical,keyCertSign,cRLSign",
                    "-key",
                ])
                .arg(&ca_key)
                .arg("-out")
                .arg(&ca_crt)
                .status()
                .unwrap()
                .success());
            assert!(Command::new(&openssl_bin)
                .args(["x509", "-in"])
                .arg(&ca_crt)
                .args(["-outform", "DER", "-out"])
                .arg(&ca_der)
                .status()
                .unwrap()
                .success());
            assert!(Command::new(&openssl_bin)
                .args(["ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out"])
                .arg(&srv_key)
                .status()
                .unwrap()
                .success());
            assert!(Command::new(&openssl_bin)
                .args(["req", "-new", "-subj", "/CN=127.0.0.1", "-key"])
                .arg(&srv_key)
                .arg("-out")
                .arg(&srv_csr)
                .status()
                .unwrap()
                .success());
            assert!(Command::new(&openssl_bin)
                .args(["x509", "-req", "-sha256", "-days", "365", "-in"])
                .arg(&srv_csr)
                .arg("-CA")
                .arg(&ca_crt)
                .arg("-CAkey")
                .arg(&ca_key)
                .arg("-CAcreateserial")
                .arg("-out")
                .arg(&srv_crt)
                .arg("-extfile")
                .arg(&ext_cnf)
                .status()
                .unwrap()
                .success());
            (srv_crt, srv_key, std::fs::read(&ca_der).unwrap())
        };

        let (crt1, key1, ca1_der) = gen_cert_bundle(&ca1_dir);
        let (crt2, key2, _ca2_der) = gen_cert_bundle(&ca2_dir);

        let repo_root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .parent()
            .unwrap();
        let server_mjs = repo_root
            .join("services/market-edge/server.mjs")
            .to_string_lossy()
            .replace('\\', "/");
        let model_mjs = repo_root
            .join("services/market-edge/model.mjs")
            .to_string_lossy()
            .replace('\\', "/");
        let script_path = dir.join("tls_harness.mjs");
        std::fs::write(
            &script_path,
            format!(
                r#"import {{ readFileSync }} from 'node:fs';
import {{ createMarketEdgeServer, loadOrBootstrapContributeKey }} from 'file:///{server_mjs}';
import {{ encodePairingCode }} from 'file:///{model_mjs}';
const [srvDir, crtPath, keyPath, caDerPath, portArg] = process.argv.slice(2);
const booted = loadOrBootstrapContributeKey(`${{srvDir}}/market-edge.key`);
const srv = createMarketEdgeServer({{
  dbPath: `${{srvDir}}/market.sqlite`,
  keyFilePath: `${{srvDir}}/market-edge.key`,
  autoBootstrapKey: true,
  readToken: booted.key,
  tlsCertFile: crtPath,
  tlsKeyFile: keyPath,
  logger: null,
}});
await new Promise(r => srv.listen(Number(portArg || 0), '127.0.0.1', r));
const port = srv.address().port;
const url = `https://127.0.0.1:${{port}}`;
const caCertDer = readFileSync(caDerPath);
const pairing = encodePairingCode({{ url, authKey: booted.key, caCertDer }});
process.stdout.write(JSON.stringify({{ port, url, pairing }}) + '\n');
process.stdin.resume();
process.stdin.on('end', () => srv.close(() => process.exit(0)));
"#
            ),
        )
        .unwrap();

        let mut child1 = Command::new(&node_bin)
            .arg(&script_path)
            .arg(&ca1_dir)
            .arg(&crt1)
            .arg(&key1)
            .arg(ca1_dir.join("ca.der"))
            .arg("0")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut line1 = String::new();
        std::io::BufReader::new(child1.stdout.take().unwrap())
            .read_line(&mut line1)
            .unwrap();
        let meta1: Value = serde_json::from_str(&line1).unwrap();
        let port = meta1["port"].as_u64().unwrap();
        let pairing = meta1["pairing"].as_str().unwrap();

        // Also confirm LAN HTTPS literal IP is accepted when paired with a pinned dedicated TLS CA
        let lan_code = format!(
            "tlpair1_{}",
            B64_URL.encode(
                json!({
                    "v": 1,
                    "u": "https://192.168.1.50:8791",
                    "k": generate_strong_auth_key().unwrap(),
                    "ca": B64_STD.encode(&ca1_der),
                })
                .to_string()
                .as_bytes()
            )
        );
        assert_eq!(
            parse_pairing_code(&lan_code).unwrap().url,
            "https://192.168.1.50:8791/"
        );

        let mut db = Connection::open_in_memory().unwrap();
        db.execute(
            "CREATE TABLE price_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
            [],
        )
        .unwrap();
        let st = apply_pairing_code(&mut db, &client_dir, pairing, true).unwrap();
        assert_eq!(st.mode, "custom");
        assert!(st.has_auth_key);
        assert!(st.has_pinned_tls_ca);

        let probe = probe_custom_server(&st.custom_url, None, Some(&client_dir)).unwrap();
        assert!(probe.ok);
        assert!(probe.pqc_enabled);
        assert!(probe.can_contribute);

        drop(child1.stdin.take());
        let _ = child1.wait();

        // Rogue bare-IP TLS server with a DIFFERENT CA certificate on the same IP:port MUST fail TLS verification!
        let mut child2 = Command::new(&node_bin)
            .arg(&script_path)
            .arg(&ca2_dir)
            .arg(&crt2)
            .arg(&key2)
            .arg(ca1_dir.join("ca.der"))
            .arg(port.to_string())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut line2 = String::new();
        std::io::BufReader::new(child2.stdout.take().unwrap())
            .read_line(&mut line2)
            .unwrap();
        assert!(probe_custom_server(&st.custom_url, None, Some(&client_dir)).is_err());

        drop(child2.stdin.take());
        let _ = child2.wait();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_config_official_mode_preserves_custom_url_and_clear_resets_cursors() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute(
            "CREATE TABLE price_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
            [],
        )
        .unwrap();

        let dir = std::env::temp_dir().join(format!(
            "tenno-pf-cfg-{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        std::fs::create_dir_all(&dir).unwrap();

        write_config_with_dir(
            &mut db,
            &PriceFeedConfig {
                mode: "custom".into(),
                custom_url: "https://market.example.com".into(),
                contribute_enabled: true,
            },
            Some(&dir),
        )
        .unwrap();
        db.execute(
            "INSERT INTO price_meta VALUES('feed_custom_rev:pc','42')",
            [],
        )
        .unwrap();
        db.execute(
            "INSERT INTO price_meta VALUES('feed_etag:custom:pc','\"rev-42\"')",
            [],
        )
        .unwrap();
        db.execute(
            "INSERT INTO price_meta VALUES('feed_custom_instance','inst_abc')",
            [],
        )
        .unwrap();

        // Switching back to official mode skips custom_url validation and preserves prior DB URL
        write_config_with_dir(
            &mut db,
            &PriceFeedConfig {
                mode: "official".into(),
                custom_url: "http://not-valid-for-custom".into(),
                contribute_enabled: false,
            },
            Some(&dir),
        )
        .unwrap();
        let cfg = read_config(&db);
        assert_eq!(cfg.mode, "official");
        assert_eq!(cfg.custom_url, "https://market.example.com/");

        // Unconditional sync cursor clear removes custom rev, etag, and instanceId
        clear_custom_sync_meta(&db).unwrap();
        let remaining: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM price_meta WHERE key LIKE 'feed_custom_rev:%' OR key LIKE 'feed_etag:custom:%' OR key = 'feed_custom_instance'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(remaining, 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn ensure_safe_remote_dns_enforces_pinned_ca_and_ssrf_boundaries() {
        let meta_url = reqwest::Url::parse("https://169.254.169.254/").unwrap();
        assert!(ensure_safe_remote_dns(&meta_url, false).is_err());
        assert!(ensure_safe_remote_dns(&meta_url, true).is_err());

        let tailscale_url = reqwest::Url::parse("https://100.64.0.10:8791/").unwrap();
        assert!(ensure_safe_remote_dns(&tailscale_url, false).is_err());
        assert!(ensure_safe_remote_dns(&tailscale_url, true).is_ok());
    }

    #[test]
    fn official_manifest_verifies_ed25519_and_pqc_signatures_and_fails_closed_on_404() {
        use fips204::traits::{KeyGen as _, SerDes as _, Signer as _};
        use ring::signature::{Ed25519KeyPair, KeyPair as _};

        let rng = SystemRandom::new();
        let pkcs8 = Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
        let kp = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
        let mut spki_der = ED25519_SPKI_PREFIX.to_vec();
        spki_der.extend_from_slice(kp.public_key().as_ref());
        let pub_pem = format!(
            "-----BEGIN PUBLIC KEY-----\n{}\n-----END PUBLIC KEY-----\n",
            B64_STD.encode(&spki_der)
        );

        let (dsa_pk, dsa_sk) = ml_dsa_65::KG::try_keygen().unwrap();
        let dsa_raw = dsa_pk.into_bytes();
        let dsa_b64 = B64_STD.encode(dsa_raw);
        let key_id = compute_pqc_key_id(&dsa_raw);

        let good_sha = "a".repeat(64);
        let manifest = json!({
            "schemaVersion": 1,
            "channel": "stable",
            "version": "2026.12.11.12",
            "files": { "snapshot": { "file": "market-snapshot.json.gz", "sha256": good_sha } }
        });
        let trusted_comment = "timestamp:1765450000\tversion:2026.12.11.12\tchannel:stable";
        let ed_input = format!("{}\n{}", canonical_json_value(&manifest), trusted_comment);
        let ed_sig = kp.sign(ed_input.as_bytes());

        let pqc_msg = format!("TL-MANIFEST-PQC-V1|{}", canonical_json_value(&manifest));
        let pqc_sig = dsa_sk.try_sign(pqc_msg.as_bytes(), &[]).unwrap();

        let envelope = json!({
            "manifest": manifest,
            "signature": {
                "algorithm": "ed25519-minisign-v1",
                "trustedComment": trusted_comment,
                "signatureB64": B64_STD.encode(ed_sig.as_ref()),
                "publicKeyPem": pub_pem,
            },
            "pqcSignature": {
                "alg": "ML-DSA-65",
                "keyId": key_id,
                "dsaPublicKeyB64": dsa_b64,
                "signatureB64": B64_STD.encode(pqc_sig),
            }
        });

        let info = verify_official_manifest_json(&envelope, Some(&pub_pem), Some(&dsa_b64)).unwrap();
        assert_eq!(info.snapshot_sha256, good_sha);
        assert_eq!(info.pqc_dsa_pub, Some(dsa_raw));

        // Tampering manifest sha256 fails closed
        let mut tampered = envelope.clone();
        tampered["manifest"]["files"]["snapshot"]["sha256"] = json!("b".repeat(64));
        assert!(verify_official_manifest_json(&tampered, Some(&pub_pem), Some(&dsa_b64)).is_err());

        // Stripping signatures when pinned key is active fails closed
        let unsigned = json!({ "manifest": envelope["manifest"].clone(), "signature": null, "pqcSignature": null });
        assert!(verify_official_manifest_json(&unsigned, Some(&pub_pem), None).is_err());

        // Unsigned fixture without pinned keys succeeds only when sha256 is valid
        let unsigned_ok = verify_official_manifest_json(&unsigned, None, None).unwrap();
        assert_eq!(unsigned_ok.snapshot_sha256, good_sha);

        // 404 manifest fetch must return Err instead of bypassing verification
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 512];
                let _ = stream.read(&mut buf);
                let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            }
        });
        let url = format!("http://{addr}/market-manifest.json");
        let client = reqwest::blocking::Client::new();
        assert!(fetch_official_manifest_sha256(&client, &url).is_err());
        let _ = handle.join();
    }

    #[test]
    fn custom_feed_ssrf_guard_blocks_ipv6_tunnels_metadata_hosts_rebind_and_corrupt_vault_wipe() {
        for blocked in [
            "https://[64:ff9b::169.254.169.254]",
            "https://[64:ff9b:1::10.0.0.1]",
            "https://[::ffff:0:127.0.0.1]",
            "https://[2002:7f00:0001::1]",
            "https://[2001:0000:4136:e378:8000:63bf:3fff:fdd2]",
            "https://[fec0::1]",
            "https://[::ffff:198.18.0.1]",
            "https://198.18.0.1",
            "https://metadata.google.internal",
            "https://metadata.goog",
            "https://evil.localhost",
            "https://169.254.169.254.nip.io",
            "https://127.0.0.1.sslip.io",
        ] {
            assert!(
                validate_custom_feed_url_inner(blocked, false).is_err(),
                "must block {blocked} without pinned CA"
            );
            assert!(
                validate_custom_feed_url_inner(blocked, true).is_err(),
                "must block {blocked} even with pinned CA"
            );
        }

        // Private LAN hostname blocked without pinned CA, allowed with pinned CA.
        assert!(validate_custom_feed_url_inner("https://edge.local", false).is_err());
        assert!(validate_custom_feed_url_inner("https://edge.local", true).is_ok());

        // DNS rebinding to NAT64 / metadata / private IPs blocked.
        let public_url = validate_custom_feed_url("https://feed.example.com").unwrap();
        assert!(ensure_safe_remote_dns_with(&public_url, false, |_, _| {
            Ok(vec![SocketAddr::new("93.184.216.34".parse().unwrap(), 443)])
        })
        .is_ok());
        for rebind_ip in ["64:ff9b::169.254.169.254", "169.254.169.254", "10.0.0.5"] {
            assert!(
                ensure_safe_remote_dns_with(&public_url, false, |_, _| {
                    Ok(vec![SocketAddr::new(rebind_ip.parse().unwrap(), 443)])
                })
                .is_err(),
                "must block DNS rebinding to {rebind_ip}"
            );
        }

        // Corrupted auth-key vault must return Err instead of silently wiping existing file.
        let dir = std::env::temp_dir().join(format!(
            "tenno-price-feed-corrupt-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let vault_path = key_vault_path(&dir);
        std::fs::write(&vault_path, b"corrupted-not-dpapi").unwrap();
        let strong = "clan-contribute-strong-secret-key-0123456789";
        assert!(store_saved_auth_key(&dir, "https://feed.example.com", strong).is_err());
        assert_eq!(std::fs::read(&vault_path).unwrap(), b"corrupted-not-dpapi");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
