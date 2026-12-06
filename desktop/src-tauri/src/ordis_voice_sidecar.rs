//! Managed lifecycle for the local `services/ordis-voice` sidecar (spawning with per-session
//! bearer token, health polling, clean shutdown) AND zero-config Windows built-in SAPI TTS
//! WAV synthesis (`ordis_sapi_tts_synthesize`).

use base64::Engine;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashSet, VecDeque};
use std::io::{BufRead, BufReader, Read};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::Manager;

const DEFAULT_VOICE_PORT: u16 = 8789;
const MAX_SAPI_TEXT_CHARS: usize = 2000;
const STDERR_RING_LIMIT: usize = 40;
const MAX_SAPI_LINE_BYTES: usize = 32 * 1024 * 1024;
const SAPI_RESPONSE_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_VOICE_PACK_REDIRECTS: usize = 5;

const SILERO_VAD_HF_MIRROR_URL: &str =
    "https://hf-mirror.com/csukuangfj/vad/resolve/main/silero_vad.onnx";
const SILERO_VAD_HF_URL: &str =
    "https://huggingface.co/csukuangfj/vad/resolve/main/silero_vad.onnx";
const SILERO_VAD_GITHUB_URL: &str =
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx";
const SILERO_VAD_HF_SHA256: &str =
    "a35ebf52fd3ce5f1469b2a36158dba761bc47b973ea3382b3186ca15b1f5af28";
const SILERO_VAD_GITHUB_SHA256: &str =
    "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6";

static TOKEN_SEQ: AtomicU64 = AtomicU64::new(1);
static HTTP_CLIENT: OnceLock<reqwest::blocking::Client> = OnceLock::new();
static SIDECAR_STATE: OnceLock<Mutex<SidecarRuntime>> = OnceLock::new();
static VOICE_PACK_DOWNLOADING: AtomicBool = AtomicBool::new(false);
static VOICE_PACK_PROGRESS: AtomicU8 = AtomicU8::new(0);
static VOICE_PACK_LAST_ERROR: OnceLock<Mutex<Option<String>>> = OnceLock::new();

const ALLOWED_VOICE_PACK_HOSTS: &[&str] = &[
    "hf-mirror.com",
    "huggingface.co",
    "cas-bridge.xethub.hf.co",
    "cdn-lfs.hf.co",
    "cdn-lfs-us-1.hf.co",
    "cdn-lfs-eu-1.hf.co",
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
];

const SHERPA_VAD_MODEL_REL_PATH: &str = "sherpa-onnx/silero_vad.onnx";
const SHERPA_PACK_MANIFEST_REL_PATH: &str = "sherpa-onnx/pack-manifest.json";

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoicePackStatus {
    pub installed: bool,
    pub pack_dir: String,
    pub engine_kind: String,
    pub total_bytes: u64,
    pub downloading: bool,
    pub progress_pct: u8,
    pub error: Option<String>,
}

fn voice_pack_error_slot() -> &'static Mutex<Option<String>> {
    VOICE_PACK_LAST_ERROR.get_or_init(|| Mutex::new(None))
}

fn set_voice_pack_error(err: Option<String>) {
    *voice_pack_error_slot()
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = err;
}

fn is_symlink_path(path: &Path) -> bool {
    std::fs::symlink_metadata(path)
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false)
}

#[derive(Clone, Copy, Debug)]
struct VoicePackSource {
    url: &'static str,
    sha256: &'static str,
}

fn resolve_voice_pack_source(mirror: Option<&str>) -> VoicePackSource {
    match mirror.map(str::trim).unwrap_or_default().to_ascii_lowercase().as_str() {
        "github" => VoicePackSource {
            url: SILERO_VAD_GITHUB_URL,
            sha256: SILERO_VAD_GITHUB_SHA256,
        },
        "huggingface" => VoicePackSource {
            url: SILERO_VAD_HF_URL,
            sha256: SILERO_VAD_HF_SHA256,
        },
        _ => VoicePackSource {
            url: SILERO_VAD_HF_MIRROR_URL,
            sha256: SILERO_VAD_HF_SHA256,
        },
    }
}

fn is_disallowed_remote_ipv4(ip: Ipv4Addr) -> bool {
    let octets = ip.octets();
    ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_multicast()
        || ip.is_broadcast()
        || octets[0] == 0
        || (octets[0] == 100 && (64..=127).contains(&octets[1]))
        || octets[0] >= 240
}

fn is_disallowed_remote_ipv6(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped().or_else(|| ip.to_ipv4()) {
        return is_disallowed_remote_ipv4(v4);
    }
    let seg0 = ip.segments()[0];
    ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        || (seg0 & 0xfe00) == 0xfc00
        || (seg0 & 0xffc0) == 0xfe80
}

fn is_disallowed_remote_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_disallowed_remote_ipv4(v4),
        IpAddr::V6(v6) => is_disallowed_remote_ipv6(v6),
    }
}

fn is_tun_fake_ipv4(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let octets = v4.octets();
            octets[0] == 198 && (octets[1] == 18 || octets[1] == 19)
        }
        IpAddr::V6(_) => false,
    }
}

fn is_ipv6_ula(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V6(v6) => {
            if v6.to_ipv4_mapped().is_some() || v6.to_ipv4().is_some() {
                return false;
            }
            (v6.segments()[0] & 0xfe00) == 0xfc00
        }
        IpAddr::V4(_) => false,
    }
}

#[cfg(test)]
fn validate_voice_pack_ips(ips: &[IpAddr]) -> Result<(), String> {
    if ips.is_empty() {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "host resolved to no addresses",
        ));
    }
    let has_tun_fake_v4 = ips.iter().copied().any(is_tun_fake_ipv4);
    let mut checked_any = false;
    for &ip in ips {
        if has_tun_fake_v4 && is_ipv6_ula(ip) {
            continue;
        }
        checked_any = true;
        if is_disallowed_remote_ip(ip) {
            return Err(crate::i18n_error::with_detail(
                "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                "blocked private or reserved host IP",
            ));
        }
    }
    if !checked_any {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "host resolved to no allowed addresses",
        ));
    }
    Ok(())
}

fn validate_and_filter_voice_pack_addrs(addrs: Vec<SocketAddr>) -> Result<Vec<SocketAddr>, String> {
    if addrs.is_empty() {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "host resolved to no addresses",
        ));
    }
    let has_tun_fake_v4 = addrs.iter().any(|addr| is_tun_fake_ipv4(addr.ip()));
    let mut filtered = Vec::with_capacity(addrs.len());
    for addr in addrs {
        if has_tun_fake_v4 && is_ipv6_ula(addr.ip()) {
            continue;
        }
        if is_disallowed_remote_ip(addr.ip()) {
            return Err(crate::i18n_error::with_detail(
                "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                "blocked private or reserved host IP",
            ));
        }
        filtered.push(addr);
    }
    if filtered.is_empty() {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "host resolved to no allowed addresses",
        ));
    }
    Ok(filtered)
}

#[derive(Debug)]
struct VoicePackDnsError(String);

impl std::fmt::Display for VoicePackDnsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for VoicePackDnsError {}

type VoicePackDnsLookupFn = dyn Fn(&str) -> std::io::Result<Vec<SocketAddr>> + Send + Sync;

struct PinnedVoicePackDnsResolver {
    lookup: Arc<VoicePackDnsLookupFn>,
    exempt_proxy_hosts: Arc<HashSet<String>>,
}

impl PinnedVoicePackDnsResolver {
    fn system(exempt_proxy_hosts: HashSet<String>) -> Self {
        Self {
            lookup: Arc::new(|host| {
                (host, 0u16)
                    .to_socket_addrs()
                    .map(|iter| iter.collect::<Vec<_>>())
            }),
            exempt_proxy_hosts: Arc::new(exempt_proxy_hosts),
        }
    }

    #[cfg(test)]
    fn with_lookup<F>(f: F, exempt_proxy_hosts: HashSet<String>) -> Self
    where
        F: Fn(&str) -> std::io::Result<Vec<SocketAddr>> + Send + Sync + 'static,
    {
        Self {
            lookup: Arc::new(f),
            exempt_proxy_hosts: Arc::new(exempt_proxy_hosts),
        }
    }
}

impl reqwest::dns::Resolve for PinnedVoicePackDnsResolver {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let host = name.as_str().to_string();
        let normalized = host
            .trim_matches(['[', ']'])
            .trim_end_matches('.')
            .to_ascii_lowercase();
        let is_exempt_proxy = self.exempt_proxy_hosts.contains(&normalized);
        let lookup = Arc::clone(&self.lookup);
        Box::pin(async move {
            if !is_exempt_proxy && !is_allowed_voice_pack_host(&normalized) {
                return Err(Box::new(VoicePackDnsError(crate::i18n_error::with_detail(
                    "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                    "download URL host is not allowlisted",
                ))) as Box<dyn std::error::Error + Send + Sync>);
            }
            let lookup_host = host.clone();
            let resolved = tauri::async_runtime::spawn_blocking(move || lookup(&lookup_host))
                .await
                .map_err(|_| {
                    Box::new(VoicePackDnsError(crate::i18n_error::with_detail(
                        "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                        "dns task aborted",
                    ))) as Box<dyn std::error::Error + Send + Sync>
                })?
                .map_err(|e| {
                    Box::new(VoicePackDnsError(crate::i18n_error::with_detail(
                        "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                        format!("dns failed: {e}"),
                    ))) as Box<dyn std::error::Error + Send + Sync>
                })?;
            let validated = if is_exempt_proxy {
                if resolved.is_empty() {
                    return Err(Box::new(VoicePackDnsError(crate::i18n_error::with_detail(
                        "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                        "proxy host resolved to no addresses",
                    ))) as Box<dyn std::error::Error + Send + Sync>);
                }
                resolved
            } else {
                validate_and_filter_voice_pack_addrs(resolved).map_err(|msg| {
                    Box::new(VoicePackDnsError(msg)) as Box<dyn std::error::Error + Send + Sync>
                })?
            };
            let addrs: reqwest::dns::Addrs = Box::new(validated.into_iter());
            Ok(addrs)
        })
    }
}

#[cfg(test)]
fn validate_voice_pack_url_with_lookup<F>(url: &reqwest::Url, lookup: F) -> Result<(), String>
where
    F: FnOnce(&str, u16) -> std::io::Result<Vec<IpAddr>>,
{
    if !is_allowed_voice_pack_url(url) {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "download URL host is not allowlisted",
        ));
    }
    let host = url.host_str().unwrap_or("").to_ascii_lowercase();
    let trimmed = host.trim_matches(['[', ']']).trim_end_matches('.');
    let ips = lookup(trimmed, 443).map_err(|e| {
        crate::i18n_error::with_detail("ORDIS_VOICE_PACK_DOWNLOAD_FAILED", format!("dns failed: {e}"))
    })?;
    validate_voice_pack_ips(&ips)
}

#[cfg(test)]
fn validate_voice_pack_redirect_with<F>(
    previous_hops: usize,
    next_url: &reqwest::Url,
    lookup: F,
) -> Result<(), String>
where
    F: FnOnce(&str, u16) -> std::io::Result<Vec<IpAddr>>,
{
    if previous_hops >= MAX_VOICE_PACK_REDIRECTS {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "too many redirects",
        ));
    }
    validate_voice_pack_url_with_lookup(next_url, lookup)
}

fn build_voice_pack_download_client_from_plan(
    plan: &crate::assistant_proxy::ResolvedProxyPlan,
) -> Result<reqwest::blocking::Client, String> {
    let exempt_proxy_hosts = crate::assistant_proxy::collect_plan_proxy_hosts(plan);
    let redirect_policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() < MAX_VOICE_PACK_REDIRECTS
            && is_allowed_voice_pack_url(attempt.url())
        {
            attempt.follow()
        } else {
            attempt.error("blocked redirect target")
        }
    });
    let mut builder = reqwest::blocking::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(120))
        .redirect(redirect_policy)
        .dns_resolver(Arc::new(PinnedVoicePackDnsResolver::system(
            exempt_proxy_hosts,
        )))
        .user_agent("TennoLedgerDesktop/0.1 (Voice Pack Installer)");

    let make_no_proxy = || {
        let raw = plan
            .no_proxy
            .clone()
            .unwrap_or_else(|| crate::assistant_proxy::build_windows_no_proxy_string(None, None));
        reqwest::NoProxy::from_string(&raw)
    };
    let mut applied_proxy = false;
    if let Some(ref http_url) = plan.http {
        let proxy = reqwest::Proxy::http(http_url).map_err(|e| {
            crate::i18n_error::with_detail("ORDIS_VOICE_PACK_DOWNLOAD_FAILED", e)
        })?;
        builder = builder.proxy(proxy.no_proxy(make_no_proxy()));
        applied_proxy = true;
    }
    if let Some(ref https_url) = plan.https {
        let proxy = reqwest::Proxy::https(https_url).map_err(|e| {
            crate::i18n_error::with_detail("ORDIS_VOICE_PACK_DOWNLOAD_FAILED", e)
        })?;
        builder = builder.proxy(proxy.no_proxy(make_no_proxy()));
        applied_proxy = true;
    }
    if let Some(ref all_url) = plan.all {
        let proxy = reqwest::Proxy::all(all_url).map_err(|e| {
            crate::i18n_error::with_detail("ORDIS_VOICE_PACK_DOWNLOAD_FAILED", e)
        })?;
        builder = builder.proxy(proxy.no_proxy(make_no_proxy()));
        applied_proxy = true;
    }
    if !applied_proxy {
        builder = builder.proxy(reqwest::Proxy::custom(|_| None::<reqwest::Url>));
    }

    builder
        .build()
        .map_err(|e| crate::i18n_error::with_detail("ORDIS_VOICE_PACK_DOWNLOAD_FAILED", e))
}

fn build_voice_pack_download_client() -> Result<reqwest::blocking::Client, String> {
    let (_sig, plan) = crate::assistant_proxy::resolve_system_auto_proxy_plan();
    build_voice_pack_download_client_from_plan(&plan)
}

fn verify_voice_pack_sha256(actual_hex: &str, expected_hex: &str) -> Result<(), String> {
    if actual_hex.eq_ignore_ascii_case(expected_hex) {
        Ok(())
    } else {
        Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "sha256 checksum mismatch",
        ))
    }
}

fn finalize_voice_pack_file_with<F>(
    part_path: &Path,
    final_path: &Path,
    mut rename_fn: F,
) -> Result<(), String>
where
    F: FnMut(&Path, &Path) -> std::io::Result<()>,
{
    let mut bak_os = final_path.as_os_str().to_os_string();
    bak_os.push(".bak");
    let bak_path = PathBuf::from(bak_os);

    if is_symlink_path(part_path) || is_symlink_path(final_path) || is_symlink_path(&bak_path) {
        let _ = std::fs::remove_file(part_path);
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "voice pack path must not be a symlink",
        ));
    }

    let _ = std::fs::remove_file(&bak_path);
    let had_existing = final_path.exists();
    if had_existing {
        if let Err(e) = rename_fn(final_path, &bak_path) {
            let _ = std::fs::remove_file(part_path);
            return Err(crate::i18n_error::with_detail("ORDIS_VOICE_PACK_DOWNLOAD_FAILED", e));
        }
    }

    if let Err(e) = rename_fn(part_path, final_path) {
        if had_existing {
            let _ = rename_fn(&bak_path, final_path);
        }
        let _ = std::fs::remove_file(part_path);
        return Err(crate::i18n_error::with_detail("ORDIS_VOICE_PACK_DOWNLOAD_FAILED", e));
    }

    if had_existing {
        let _ = std::fs::remove_file(&bak_path);
    }
    Ok(())
}

fn finalize_voice_pack_file(part_path: &Path, final_path: &Path) -> Result<(), String> {
    finalize_voice_pack_file_with(part_path, final_path, |from, to| std::fs::rename(from, to))
}

fn voice_packs_root(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("voice-packs")
}

pub fn inspect_voice_pack_status_in_dir(
    app_data_dir: &Path,
    exe: Option<&Path>,
    resource_dir: Option<&Path>,
) -> VoicePackStatus {
    let root = voice_packs_root(app_data_dir);
    let sidecar_bin = [
        Some(root.join("ordis-voice/ordis-voice.exe")),
        Some(root.join("sherpa-onnx/ordis-voice.exe")),
        exe.and_then(|e| e.parent().map(|p| p.join("ordis-voice/ordis-voice.exe"))),
        resource_dir.map(|p| p.join("ordis-voice/ordis-voice.exe")),
    ]
    .into_iter()
    .flatten()
    .find(|p| p.is_file());

    let vad_path = root.join(SHERPA_VAD_MODEL_REL_PATH);
    let vad_bytes = if is_symlink_path(&vad_path) {
        0
    } else {
        std::fs::metadata(&vad_path).map(|m| m.len()).unwrap_or(0)
    };
    let sherpa_tts_dir = root.join("sherpa-onnx");
    let sherpa_tokens_bytes = std::fs::metadata(sherpa_tts_dir.join("tokens.txt"))
        .map(|m| m.len())
        .unwrap_or(0);
    let sherpa_tts_model_bytes = std::fs::metadata(sherpa_tts_dir.join("model.onnx"))
        .map(|m| m.len())
        .unwrap_or(0);
    let bin_bytes = sidecar_bin
        .as_ref()
        .and_then(|p| std::fs::metadata(p).ok())
        .map(|m| m.len())
        .unwrap_or(0);

    let (installed, engine_kind, total_bytes) = if sidecar_bin.is_some() {
        (true, "ordis_voice_bin".to_string(), bin_bytes.saturating_add(vad_bytes))
    } else if sherpa_tokens_bytes > 0 && sherpa_tts_model_bytes >= 1024 * 1024 {
        (
            true,
            "sherpa_onnx".to_string(),
            sherpa_tts_model_bytes
                .saturating_add(sherpa_tokens_bytes)
                .saturating_add(vad_bytes),
        )
    } else if vad_bytes >= 64 * 1024 {
        (true, "silero_vad_onnx".to_string(), vad_bytes)
    } else {
        (false, "sapi_cephalon_dsp".to_string(), 0)
    };

    let downloading = VOICE_PACK_DOWNLOADING.load(Ordering::Acquire);
    let progress_pct = if downloading {
        VOICE_PACK_PROGRESS.load(Ordering::Acquire)
    } else if installed {
        100
    } else {
        0
    };
    let error = voice_pack_error_slot()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();

    VoicePackStatus {
        installed,
        pack_dir: root.to_string_lossy().into_owned(),
        engine_kind,
        total_bytes,
        downloading,
        progress_pct,
        error,
    }
}

fn is_allowed_voice_pack_host(host: &str) -> bool {
    if host.is_empty() || host.parse::<IpAddr>().is_ok() {
        return false;
    }
    ALLOWED_VOICE_PACK_HOSTS.contains(&host)
        || host.ends_with(".hf.co")
        || host.ends_with(".huggingface.co")
        || host.ends_with(".githubusercontent.com")
}

pub fn is_allowed_voice_pack_url(url: &reqwest::Url) -> bool {
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return false;
    }
    let host_raw = url.host_str().unwrap_or("").to_ascii_lowercase();
    let host = host_raw.trim_matches(['[', ']']).trim_end_matches('.');
    is_allowed_voice_pack_host(host)
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SidecarStatus {
    pub running: bool,
    pub healthy: bool,
    pub url: String,
    pub base_url: String,
    pub port: u16,
    pub pid: Option<u32>,
    pub auth_enabled: bool,
    pub error: Option<String>,
}

struct SidecarRuntime {
    child: Option<Child>,
    port: u16,
    token: Option<String>,
    last_error: Option<String>,
    stderr_tail: VecDeque<String>,
}

impl Default for SidecarRuntime {
    fn default() -> Self {
        Self {
            child: None,
            port: DEFAULT_VOICE_PORT,
            token: None,
            last_error: None,
            stderr_tail: VecDeque::with_capacity(STDERR_RING_LIMIT),
        }
    }
}

fn sidecar_runtime() -> &'static Mutex<SidecarRuntime> {
    SIDECAR_STATE.get_or_init(|| Mutex::new(SidecarRuntime::default()))
}

fn health_client() -> Result<&'static reqwest::blocking::Client, String> {
    if let Some(client) = HTTP_CLIENT.get() {
        return Ok(client);
    }
    // Loopback-only health probes always bypass system/env proxies directly.
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_millis(1500))
        .connect_timeout(Duration::from_millis(800))
        .redirect(reqwest::redirect::Policy::none())
        .proxy(reqwest::Proxy::custom(|_| None::<reqwest::Url>))
        .build()
        .map_err(|e| e.to_string())?;
    let _ = HTTP_CLIENT.set(client);
    HTTP_CLIENT
        .get()
        .ok_or_else(|| "voice-sidecar-client-init-failed".into())
}

fn generate_session_token() -> String {
    #[cfg(windows)]
    {
        #[link(name = "bcrypt")]
        extern "system" {
            fn BCryptGenRandom(
                alg: *mut std::ffi::c_void,
                buf: *mut u8,
                len: u32,
                flags: u32,
            ) -> i32;
        }
        let mut bytes = [0u8; 32];
        // BCRYPT_USE_SYSTEM_PREFERRED_RNG = 0x00000002
        let status = unsafe { BCryptGenRandom(std::ptr::null_mut(), bytes.as_mut_ptr(), 32, 0x2) };
        if status >= 0 {
            return bytes.iter().map(|b| format!("{b:02x}")).collect();
        }
    }
    let seed = format!(
        "ordis-voice:{}:{}:{}",
        std::process::id(),
        TOKEN_SEQ.fetch_add(1, Ordering::Relaxed),
        chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
    );
    format!("{:x}", Sha256::digest(seed.as_bytes()))
}

fn sidecar_base_url(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}

fn probe_health(port: u16) -> bool {
    let Ok(client) = health_client() else {
        return false;
    };
    let url = format!("{}/health", sidecar_base_url(port));
    client
        .get(&url)
        .send()
        .is_ok_and(|res| res.status().is_success())
}

enum SidecarLaunch {
    Binary(PathBuf),
    #[cfg(debug_assertions)]
    PythonModule {
        python: PathBuf,
        service_dir: PathBuf,
    },
}

fn resolve_sidecar_launch(
    exe: &Path,
    resource_dir: Option<&Path>,
    app_data_dir: Option<&Path>,
) -> Option<SidecarLaunch> {
    // 1. On-demand downloaded or packaged standalone executable
    for candidate in [
        app_data_dir.map(|p| voice_packs_root(p).join("ordis-voice/ordis-voice.exe")),
        app_data_dir.map(|p| voice_packs_root(p).join("sherpa-onnx/ordis-voice.exe")),
        exe.parent().map(|p| p.join("ordis-voice/ordis-voice.exe")),
        resource_dir.map(|p| p.join("ordis-voice/ordis-voice.exe")),
    ]
    .into_iter()
    .flatten()
    {
        if candidate.is_file() {
            return Some(SidecarLaunch::Binary(candidate));
        }
    }

    // 2. Development workspace Python runner (debug builds ONLY — never probe build-machine paths in release/pre)
    #[cfg(debug_assertions)]
    {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let repo_root = manifest_dir.join("../..");
        let service_dir = repo_root.join("services/ordis-voice");
        if service_dir.join("src/ordis_voice/server.py").is_file() {
            let python = [
                service_dir.join(".venv/Scripts/python.exe"),
                repo_root.join(".venv/Scripts/python.exe"),
            ]
            .into_iter()
            .find(|p| p.is_file())
            .unwrap_or_else(|| PathBuf::from("python"));
            return Some(SidecarLaunch::PythonModule {
                python,
                service_dir,
            });
        }
    }

    None
}

fn reap_managed_child(rt: &mut SidecarRuntime) -> Option<u32> {
    let child = rt.child.as_mut()?;
    let exit_error = match child.try_wait() {
        Ok(None) => return Some(child.id()),
        Ok(Some(code)) => format!("sidecar exited with status {code}"),
        Err(err) => err.to_string(),
    };
    rt.last_error = Some(exit_error);
    rt.child = None;
    rt.token = None;
    None
}

fn compose_status(pid: Option<u32>, port: u16, healthy: bool, rt: &SidecarRuntime) -> SidecarStatus {
    let url = sidecar_base_url(port);
    SidecarStatus {
        // A healthy port without a managed child is an externally launched service.
        running: pid.is_some() || healthy,
        healthy,
        url: url.clone(),
        base_url: url,
        port,
        pid,
        auth_enabled: rt.token.is_some(),
        error: if healthy { None } else { rt.last_error.clone() },
    }
}

fn current_status() -> SidecarStatus {
    let (pid, port) = {
        let mut rt = sidecar_runtime().lock().unwrap_or_else(|e| e.into_inner());
        (reap_managed_child(&mut rt), rt.port)
    };
    let healthy = probe_health(port);
    let rt = sidecar_runtime().lock().unwrap_or_else(|e| e.into_inner());
    compose_status(pid, port, healthy, &rt)
}

fn reset_for_restart(rt: &mut SidecarRuntime, port: u16) -> Option<Child> {
    rt.token = None;
    rt.port = port;
    rt.last_error = None;
    rt.stderr_tail.clear();
    rt.child.take()
}

#[tauri::command]
pub fn ordis_voice_sidecar_auth_header() -> Option<String> {
    sidecar_runtime()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .token
        .as_ref()
        .map(|tok| format!("Bearer {tok}"))
}

pub fn shutdown() {
    let child = {
        let mut rt = sidecar_runtime().lock().unwrap_or_else(|e| e.into_inner());
        rt.token = None;
        rt.child.take()
    };
    if let Some(mut child) = child {
        let _ = child.kill();
        let _ = child.wait();
    }
}

#[tauri::command]
pub async fn ordis_voice_sidecar_status() -> Result<SidecarStatus, String> {
    tauri::async_runtime::spawn_blocking(|| Ok(current_status()))
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ordis_voice_sidecar_start(
    port: Option<u16>,
    app: tauri::AppHandle,
) -> Result<SidecarStatus, String> {
    let bind_port = port.unwrap_or(DEFAULT_VOICE_PORT);
    if bind_port < 1024 {
        return Err(crate::i18n_error::code("ORDIS_VOICE_PORT_INVALID"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        // Return immediately if already running and healthy on the requested port.
        let same_port = sidecar_runtime().lock().unwrap_or_else(|e| e.into_inner()).port == bind_port;
        if same_port {
            let st = current_status();
            if st.running && st.healthy && st.port == bind_port {
                return Ok(st);
            }
        }
        let prev = {
            let mut rt = sidecar_runtime().lock().unwrap_or_else(|e| e.into_inner());
            reset_for_restart(&mut rt, bind_port)
        };
        if let Some(mut prev) = prev {
            let _ = prev.kill();
            let _ = prev.wait();
        }

        // If an external instance is already healthy on this loopback port, attach without spawning a duplicate.
        if probe_health(bind_port) {
            return Ok(current_status());
        }

        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let resource_dir = app.path().resource_dir().ok();
        let app_data_dir = app.path().app_data_dir().ok();
        let Some(launch) =
            resolve_sidecar_launch(&exe, resource_dir.as_deref(), app_data_dir.as_deref())
        else {
            let err = crate::i18n_error::code("ORDIS_VOICE_SIDECAR_MISSING");
            let mut rt = sidecar_runtime().lock().unwrap_or_else(|e| e.into_inner());
            rt.last_error = Some(err.clone());
            return Err(err);
        };

        let token = generate_session_token();
        let mut cmd = match launch {
            SidecarLaunch::Binary(bin) => {
                let mut c = Command::new(bin);
                c.args(["serve", "--host", "127.0.0.1", "--port", &bind_port.to_string()]);
                c
            }
            #[cfg(debug_assertions)]
            SidecarLaunch::PythonModule {
                python,
                service_dir,
            } => {
                let mut c = Command::new(python);
                c.current_dir(&service_dir)
                    .env("PYTHONPATH", service_dir.join("src"))
                    .args([
                        "-m",
                        "uvicorn",
                        "ordis_voice.server:create_app",
                        "--factory",
                        "--host",
                        "127.0.0.1",
                        "--port",
                        &bind_port.to_string(),
                    ]);
                c
            }
        };

        cmd.env("ORDIS_VOICE_TOKEN", &token)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }

        let mut child = cmd.spawn().map_err(|e| {
            let msg = crate::i18n_error::with_detail("ORDIS_VOICE_SIDECAR_START_FAILED", e);
            let mut rt = sidecar_runtime().lock().unwrap_or_else(|e| e.into_inner());
            rt.last_error = Some(msg.clone());
            msg
        })?;
        #[cfg(windows)]
        kill_on_close_job::assign(&child);

        if let Some(stderr) = child.stderr.take() {
            let _ = std::thread::Builder::new()
                .name("ordis-voice-stderr".into())
                .spawn(move || {
                    let mut reader = BufReader::new(stderr);
                    let mut buf = Vec::new();
                    loop {
                        buf.clear();
                        let read = std::io::Read::take(&mut reader, 513).read_until(b'\n', &mut buf);
                        match read {
                            Ok(0) | Err(_) => break,
                            Ok(_) => {
                                let line: String = String::from_utf8_lossy(&buf)
                                    .trim()
                                    .chars()
                                    .take(240)
                                    .collect();
                                if !line.is_empty() {
                                    let mut rt = sidecar_runtime()
                                        .lock()
                                        .unwrap_or_else(|e| e.into_inner());
                                    if rt.stderr_tail.len() >= STDERR_RING_LIMIT {
                                        rt.stderr_tail.pop_front();
                                    }
                                    rt.stderr_tail.push_back(line);
                                }
                            }
                        }
                    }
                });
        }

        {
            let mut rt = sidecar_runtime().lock().unwrap_or_else(|e| e.into_inner());
            rt.child = Some(child);
            rt.token = Some(token);
            rt.port = bind_port;
        }

        // Wait up to 8 seconds for /health to become responsive or process to exit.
        let deadline = Instant::now() + Duration::from_secs(8);
        while Instant::now() < deadline {
            if probe_health(bind_port) {
                break;
            }
            {
                let mut rt = sidecar_runtime().lock().unwrap_or_else(|e| e.into_inner());
                if let Some(child) = rt.child.as_mut() {
                    if let Ok(Some(exit)) = child.try_wait() {
                        let tail = rt.stderr_tail.back().cloned().unwrap_or_default();
                        rt.last_error = Some(if tail.is_empty() {
                            format!("sidecar exited early ({exit})")
                        } else {
                            format!("sidecar exited early ({exit}): {tail}")
                        });
                        rt.child = None;
                        rt.token = None;
                        break;
                    }
                }
            }
            std::thread::sleep(Duration::from_millis(200));
        }

        Ok(current_status())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ordis_voice_sidecar_stop() -> Result<SidecarStatus, String> {
    tauri::async_runtime::spawn_blocking(|| {
        shutdown();
        sidecar_runtime().lock().unwrap_or_else(|e| e.into_inner()).last_error = None;
        Ok(current_status())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn ordis_voice_pack_status(app: tauri::AppHandle) -> Result<VoicePackStatus, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| crate::i18n_error::code("APP_DATA_DIR_UNAVAILABLE"))?;
    let exe = std::env::current_exe().ok();
    let res_dir = app.path().resource_dir().ok();
    Ok(inspect_voice_pack_status_in_dir(
        &dir,
        exe.as_deref(),
        res_dir.as_deref(),
    ))
}

#[tauri::command]
pub async fn ordis_voice_pack_download(
    mirror: Option<String>,
    app: tauri::AppHandle,
) -> Result<VoicePackStatus, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| crate::i18n_error::code("APP_DATA_DIR_UNAVAILABLE"))?;
    let exe = std::env::current_exe().ok();
    let res_dir = app.path().resource_dir().ok();

    if VOICE_PACK_DOWNLOADING
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Ok(inspect_voice_pack_status_in_dir(
            &dir,
            exe.as_deref(),
            res_dir.as_deref(),
        ));
    }

    VOICE_PACK_PROGRESS.store(5, Ordering::Release);
    set_voice_pack_error(None);

    let source = resolve_voice_pack_source(mirror.as_deref());

    let join_res = tauri::async_runtime::spawn_blocking(move || {
        struct BusyReset;
        impl Drop for BusyReset {
            fn drop(&mut self) {
                VOICE_PACK_DOWNLOADING.store(false, Ordering::Release);
            }
        }
        let _reset = BusyReset;

        let run_result = (|| -> Result<(), String> {
            let parsed_url = reqwest::Url::parse(source.url).map_err(|e| {
                crate::i18n_error::with_detail("ORDIS_VOICE_PACK_DOWNLOAD_FAILED", e)
            })?;
            if !is_allowed_voice_pack_url(&parsed_url) {
                return Err(crate::i18n_error::with_detail(
                    "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                    "download URL host is not allowlisted",
                ));
            }
            let client = build_voice_pack_download_client()?;

            let pack_root = voice_packs_root(&dir);
            let sherpa_dir = pack_root.join("sherpa-onnx");
            if is_symlink_path(&pack_root) || is_symlink_path(&sherpa_dir) {
                return Err(crate::i18n_error::with_detail(
                    "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                    "voice pack directory must not be a symlink",
                ));
            }
            std::fs::create_dir_all(&sherpa_dir).map_err(|e| {
                crate::i18n_error::with_detail("ORDIS_VOICE_PACK_DOWNLOAD_FAILED", e)
            })?;

            let part_path = sherpa_dir.join("silero_vad.onnx.part");
            let final_path = pack_root.join(SHERPA_VAD_MODEL_REL_PATH);
            if is_symlink_path(&part_path) || is_symlink_path(&final_path) {
                return Err(crate::i18n_error::with_detail(
                    "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                    "voice pack target must not be a symlink",
                ));
            }

            let mut resp = client.get(parsed_url).send().map_err(|e| {
                crate::i18n_error::with_detail("ORDIS_VOICE_PACK_DOWNLOAD_FAILED", e)
            })?;
            if !resp.status().is_success() {
                return Err(crate::i18n_error::with_detail(
                    "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                    format!("HTTP {}", resp.status().as_u16()),
                ));
            }

            let total_expected = resp.content_length().unwrap_or(2_200_000).max(65_536);
            let max_bytes: u64 = 32 * 1024 * 1024;
            if resp.content_length().is_some_and(|cl| cl > max_bytes) {
                return Err(crate::i18n_error::with_detail(
                    "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                    "voice pack exceeds 32 MiB size limit",
                ));
            }

            let mut out_file = std::fs::File::create(&part_path).map_err(|e| {
                crate::i18n_error::with_detail("ORDIS_VOICE_PACK_DOWNLOAD_FAILED", e)
            })?;
            let mut written: u64 = 0;
            let mut chunk = [0u8; 32 * 1024];
            let mut hasher = Sha256::new();
            loop {
                let n = match resp.read(&mut chunk) {
                    Ok(n) => n,
                    Err(e) => {
                        drop(out_file);
                        let _ = std::fs::remove_file(&part_path);
                        return Err(crate::i18n_error::with_detail(
                            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                            e,
                        ));
                    }
                };
                if n == 0 {
                    break;
                }
                written = written.saturating_add(n as u64);
                if written > max_bytes {
                    drop(out_file);
                    let _ = std::fs::remove_file(&part_path);
                    return Err(crate::i18n_error::with_detail(
                        "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                        "voice pack exceeds 32 MiB size limit",
                    ));
                }
                if let Err(e) = std::io::Write::write_all(&mut out_file, &chunk[..n]) {
                    drop(out_file);
                    let _ = std::fs::remove_file(&part_path);
                    return Err(crate::i18n_error::with_detail(
                        "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                        e,
                    ));
                }
                hasher.update(&chunk[..n]);
                let pct = ((written.saturating_mul(95)) / total_expected).clamp(5, 95) as u8;
                VOICE_PACK_PROGRESS.store(pct, Ordering::Release);
            }
            if let Err(e) = out_file.sync_all() {
                drop(out_file);
                let _ = std::fs::remove_file(&part_path);
                return Err(crate::i18n_error::with_detail(
                    "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                    e,
                ));
            }
            drop(out_file);

            if written < 64 * 1024 {
                let _ = std::fs::remove_file(&part_path);
                return Err(crate::i18n_error::with_detail(
                    "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                    "downloaded voice pack is truncated",
                ));
            }

            let actual_sha256 = format!("{:x}", hasher.finalize());
            if let Err(err) = verify_voice_pack_sha256(&actual_sha256, source.sha256) {
                let _ = std::fs::remove_file(&part_path);
                return Err(err);
            }

            finalize_voice_pack_file(&part_path, &final_path)?;

            let manifest_json = serde_json::json!({
                "packVersion": 1,
                "engine": "silero_vad_onnx",
                "vadModel": "silero_vad.onnx",
                "sha256": actual_sha256,
                "stagedOnly": true,
                "bytes": written,
                "installedAtMs": chrono::Utc::now().timestamp_millis(),
            });
            let _ = std::fs::write(
                pack_root.join(SHERPA_PACK_MANIFEST_REL_PATH),
                serde_json::to_vec_pretty(&manifest_json).unwrap_or_default(),
            );
            Ok(())
        })();

        if let Err(err) = run_result {
            VOICE_PACK_PROGRESS.store(0, Ordering::Release);
            set_voice_pack_error(Some(err.clone()));
            return Err(err);
        }

        VOICE_PACK_PROGRESS.store(100, Ordering::Release);
        drop(_reset);
        Ok(inspect_voice_pack_status_in_dir(
            &dir,
            exe.as_deref(),
            res_dir.as_deref(),
        ))
    })
    .await;

    match join_res {
        Ok(res) => res,
        Err(e) => {
            VOICE_PACK_DOWNLOADING.store(false, Ordering::Release);
            VOICE_PACK_PROGRESS.store(0, Ordering::Release);
            let msg = crate::i18n_error::with_detail("ORDIS_VOICE_PACK_DOWNLOAD_FAILED", e);
            set_voice_pack_error(Some(msg.clone()));
            Err(msg)
        }
    }
}

#[tauri::command]
pub fn ordis_voice_pack_remove(app: tauri::AppHandle) -> Result<VoicePackStatus, String> {
    if VOICE_PACK_DOWNLOADING.load(Ordering::Acquire) {
        return Err(crate::i18n_error::code("ORDIS_VOICE_PACK_BUSY"));
    }
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| crate::i18n_error::code("APP_DATA_DIR_UNAVAILABLE"))?;
    let pack_root = voice_packs_root(&dir);
    let sherpa_dir = pack_root.join("sherpa-onnx");
    if sherpa_dir.exists() {
        let _ = std::fs::remove_dir_all(&sherpa_dir);
    }
    *voice_pack_error_slot()
        .lock()
        .unwrap_or_else(|p| p.into_inner()) = None;
    VOICE_PACK_PROGRESS.store(0, Ordering::Release);
    let exe = std::env::current_exe().ok();
    let res_dir = app.path().resource_dir().ok();
    Ok(inspect_voice_pack_status_in_dir(
        &dir,
        exe.as_deref(),
        res_dir.as_deref(),
    ))
}

/// Convert frontend playback speed (`0.5..=2.0`, default `1.0`) to SAPI integer rate (`-10..=10`).
pub fn map_rate_to_sapi(rate: f32) -> i32 {
    if !rate.is_finite() {
        return 0;
    }
    let clamped = rate.clamp(0.5, 2.0);
    ((clamped - 1.0) * 8.0).round().clamp(-10.0, 10.0) as i32
}

/// Clean user text for SAPI synthesis: strip control chars, cap length, require non-empty.
pub fn sanitize_sapi_text(raw: &str) -> Result<String, String> {
    let cleaned: String = raw
        .chars()
        .map(|c| if c.is_control() && c != '\n' && c != '\t' { ' ' } else { c })
        .take(MAX_SAPI_TEXT_CHARS)
        .collect();
    let trimmed = cleaned.trim().to_string();
    if trimmed.is_empty() {
        return Err(crate::i18n_error::code("ORDIS_SAPI_TEXT_EMPTY"));
    }
    Ok(trimmed)
}

fn contains_cjk(text: &str) -> bool {
    text.chars().any(|c| {
        matches!(
            c as u32,
            0x4E00..=0x9FFF | 0x3400..=0x4DBF | 0x3000..=0x303F | 0xFF00..=0xFFEF
        )
    })
}

fn parse_wav_sample_rate(wav: &[u8]) -> Option<u32> {
    if wav.len() < 28 || &wav[0..4] != b"RIFF" || &wav[8..12] != b"WAVE" {
        return None;
    }
    Some(u32::from_le_bytes(wav[24..28].try_into().ok()?))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SapiWorkerRequest<'a> {
    text: &'a str,
    rate: i32,
    prefer_zh: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SapiWorkerResponse {
    ok: bool,
    audio_base64: Option<String>,
    error: Option<String>,
}

#[cfg(windows)]
mod kill_on_close_job {
    use std::process::Child;
    use std::sync::OnceLock;

    // Never dropped: the OS closes it when the app exits, which kills every assigned child.
    static JOB: OnceLock<Option<crate::win_job::Job>> = OnceLock::new();

    pub(super) fn assign(child: &Child) -> bool {
        JOB.get_or_init(|| crate::win_job::Job::new().ok())
            .as_ref()
            .is_some_and(|job| job.attach(child).is_ok())
    }
}

#[derive(Debug, PartialEq)]
enum WorkerReadError {
    Timeout,
    Closed,
    Failed(String),
}

impl WorkerReadError {
    fn detail(&self) -> String {
        match self {
            Self::Timeout => "worker response timed out".into(),
            Self::Closed => "worker closed stdout unexpectedly".into(),
            Self::Failed(msg) => msg.clone(),
        }
    }
}

type WorkerLines = mpsc::Receiver<Result<Vec<u8>, String>>;

fn read_bounded_line<R: BufRead>(reader: &mut R, max: usize) -> std::io::Result<Option<Vec<u8>>> {
    let mut buf = Vec::new();
    let read = reader
        .by_ref()
        .take(max as u64 + 1)
        .read_until(b'\n', &mut buf)?;
    if read == 0 {
        return Ok(None);
    }
    if buf.last() == Some(&b'\n') {
        buf.pop();
    }
    if buf.len() > max {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "worker line too long",
        ));
    }
    Ok(Some(buf))
}

#[cfg_attr(not(windows), allow(dead_code))]
fn spawn_line_reader<R: Read + Send + 'static>(source: R, max: usize) -> std::io::Result<WorkerLines> {
    let (tx, rx) = mpsc::channel();
    std::thread::Builder::new()
        .name("ordis-sapi-stdout".into())
        .spawn(move || {
            let mut reader = BufReader::new(source);
            loop {
                match read_bounded_line(&mut reader, max) {
                    Ok(Some(line)) => {
                        if tx.send(Ok(line)).is_err() {
                            break;
                        }
                    }
                    Ok(None) => break,
                    Err(err) => {
                        let _ = tx.send(Err(err.to_string()));
                        break;
                    }
                }
            }
        })?;
    Ok(rx)
}

#[cfg_attr(not(windows), allow(dead_code))]
fn recv_worker_line(lines: &WorkerLines, timeout: Duration) -> Result<Vec<u8>, WorkerReadError> {
    match lines.recv_timeout(timeout) {
        Ok(Ok(line)) => Ok(line),
        Ok(Err(err)) => Err(WorkerReadError::Failed(format!("worker stdout read failed: {err}"))),
        Err(mpsc::RecvTimeoutError::Timeout) => Err(WorkerReadError::Timeout),
        Err(mpsc::RecvTimeoutError::Disconnected) => Err(WorkerReadError::Closed),
    }
}

#[cfg(windows)]
type SharedChild = std::sync::Arc<Mutex<Child>>;

// Kill handle for the live worker, reachable without taking the SAPI_WORKER lock.
#[cfg(windows)]
static SAPI_CHILD: Mutex<Option<SharedChild>> = Mutex::new(None);
#[cfg(windows)]
static SAPI_EPOCH: AtomicU64 = AtomicU64::new(0);

#[cfg(windows)]
fn kill_shared_child(child: &SharedChild) {
    let mut child = child.lock().unwrap_or_else(|e| e.into_inner());
    if child.kill().is_ok() {
        let _ = child.wait();
    }
}

#[cfg(windows)]
struct PersistentSapiWorker {
    child: SharedChild,
    stdin: Option<std::process::ChildStdin>,
    lines: WorkerLines,
}

#[cfg(windows)]
impl Drop for PersistentSapiWorker {
    fn drop(&mut self) {
        let _ = self.stdin.take();
        kill_shared_child(&self.child);
        let mut registered = SAPI_CHILD.lock().unwrap_or_else(|e| e.into_inner());
        if registered
            .as_ref()
            .is_some_and(|c| std::sync::Arc::ptr_eq(c, &self.child))
        {
            *registered = None;
        }
    }
}

#[cfg(windows)]
static SAPI_WORKER: OnceLock<Mutex<Option<PersistentSapiWorker>>> = OnceLock::new();

#[cfg(windows)]
fn sapi_worker_slot() -> &'static Mutex<Option<PersistentSapiWorker>> {
    SAPI_WORKER.get_or_init(|| Mutex::new(None))
}

#[cfg(windows)]
impl PersistentSapiWorker {
    fn spawn() -> Result<Self, String> {
        use std::os::windows::process::CommandExt;

        const WORKER_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
$reader = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $utf8)
$writer = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), $utf8)
$writer.AutoFlush = $true
$synth = $null
try {
    Add-Type -AssemblyName System.Speech
    $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
    $synth.Volume = 100
    $voices = @($synth.GetInstalledVoices() | Where-Object { $_.Enabled })
    $zhVoice = ($voices | Where-Object { $_.VoiceInfo.Culture.Name -like 'zh*' } | Select-Object -First 1)
    $enVoice = ($voices | Where-Object { $_.VoiceInfo.Culture.Name -like 'en*' } | Select-Object -First 1)
    $zhName = if ($zhVoice) { $zhVoice.VoiceInfo.Name } else { $null }
    $enName = if ($enVoice) { $enVoice.VoiceInfo.Name } else { $null }
    $currentVoice = $null

    while ($null -ne ($line = $reader.ReadLine())) {
        if ([string]::IsNullOrWhiteSpace($line)) { continue }
        try {
            $req = $line | ConvertFrom-Json
            $text = [string]$req.text
            $rate = [int]$req.rate
            if ($rate -lt -10) { $rate = -10 } elseif ($rate -gt 10) { $rate = 10 }
            $synth.Rate = $rate
            $targetVoice = if ([bool]$req.preferZh) { $zhName } else { $enName }
            if ($targetVoice -and $targetVoice -ne $currentVoice) {
                $synth.SelectVoice($targetVoice)
                $currentVoice = $targetVoice
            }
            $ms = New-Object System.IO.MemoryStream
            try {
                $synth.SetOutputToWaveStream($ms)
                $synth.Speak($text)
                $synth.SetOutputToNull()
                $b64 = [Convert]::ToBase64String($ms.ToArray())
            } finally {
                try { $synth.SetOutputToNull() } catch {}
                $ms.Dispose()
            }
            $writer.WriteLine('{"ok":true,"audioBase64":"' + $b64 + '"}')
        } catch {
            $errJson = ((@{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress) -replace '[\r\n]+', ' ')
            $writer.WriteLine($errJson)
        }
    }
} catch {
    $errJson = ((@{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress) -replace '[\r\n]+', ' ')
    try { $writer.WriteLine($errJson) } catch {}
    exit 1
} finally {
    if ($null -ne $synth) { $synth.Dispose() }
}
"#;

        let mut cmd = Command::new("powershell.exe");
        cmd.args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            WORKER_SCRIPT,
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(0x0800_0000);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("spawn failed: {e}"))?;
        kill_on_close_job::assign(&child);
        let (Some(stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
            let _ = child.kill();
            let _ = child.wait();
            return Err("worker stdio unavailable".into());
        };
        let lines = match spawn_line_reader(stdout, MAX_SAPI_LINE_BYTES) {
            Ok(lines) => lines,
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("worker reader spawn failed: {e}"));
            }
        };

        let child = std::sync::Arc::new(Mutex::new(child));
        *SAPI_CHILD.lock().unwrap_or_else(|e| e.into_inner()) = Some(std::sync::Arc::clone(&child));
        Ok(Self {
            child,
            stdin: Some(stdin),
            lines,
        })
    }

    fn is_alive(&self) -> bool {
        let mut child = self.child.lock().unwrap_or_else(|e| e.into_inner());
        matches!(child.try_wait(), Ok(None))
    }

    fn synthesize(
        &mut self,
        text: &str,
        sapi_rate: i32,
        prefer_zh: bool,
    ) -> Result<Vec<u8>, WorkerReadError> {
        use std::io::Write;

        let payload = serde_json::to_string(&SapiWorkerRequest {
            text,
            rate: sapi_rate,
            prefer_zh,
        })
        .map_err(|e| WorkerReadError::Failed(format!("request serialize failed: {e}")))?;

        let stdin = self
            .stdin
            .as_mut()
            .ok_or_else(|| WorkerReadError::Failed("worker stdin closed".into()))?;
        stdin
            .write_all(payload.as_bytes())
            .and_then(|_| stdin.write_all(b"\n"))
            .and_then(|_| stdin.flush())
            .map_err(|e| WorkerReadError::Failed(format!("worker stdin write failed: {e}")))?;

        let line = recv_worker_line(&self.lines, SAPI_RESPONSE_TIMEOUT)?;
        let resp: SapiWorkerResponse = serde_json::from_str(String::from_utf8_lossy(&line).trim())
            .map_err(|e| WorkerReadError::Failed(format!("worker response parse failed: {e}")))?;
        if !resp.ok {
            let detail = resp
                .error
                .unwrap_or_else(|| "unknown synthesis error".into());
            return Err(WorkerReadError::Failed(detail.chars().take(240).collect()));
        }
        let b64 = resp
            .audio_base64
            .ok_or_else(|| WorkerReadError::Failed("worker response missing audioBase64".into()))?;
        base64::engine::general_purpose::STANDARD
            .decode(b64.trim())
            .map_err(|e| WorkerReadError::Failed(format!("worker base64 decode failed: {e}")))
    }
}

pub fn shutdown_sapi_worker() {
    #[cfg(windows)]
    {
        SAPI_EPOCH.fetch_add(1, Ordering::SeqCst);
        let child = SAPI_CHILD.lock().unwrap_or_else(|e| e.into_inner()).take();
        if let Some(child) = child {
            kill_shared_child(&child);
        }
        if let Some(lock) = SAPI_WORKER.get() {
            let worker = match lock.try_lock() {
                Ok(mut slot) => slot.take(),
                Err(std::sync::TryLockError::Poisoned(poisoned)) => poisoned.into_inner().take(),
                Err(std::sync::TryLockError::WouldBlock) => None,
            };
            drop(worker);
        }
    }
}

#[cfg(windows)]
fn synthesize_sapi_wav_bytes(text: &str, sapi_rate: i32) -> Result<Vec<u8>, String> {
    let epoch = SAPI_EPOCH.load(Ordering::SeqCst);
    let prefer_zh = contains_cjk(text);
    let mut slot = sapi_worker_slot().lock().unwrap_or_else(|e| e.into_inner());
    let mut last_err = String::new();

    for attempt in 0..2 {
        if SAPI_EPOCH.load(Ordering::SeqCst) != epoch {
            *slot = None;
            last_err = "worker shut down".into();
            break;
        }
        let needs_spawn = match slot.as_ref() {
            Some(worker) => !worker.is_alive(),
            None => true,
        };
        if needs_spawn {
            *slot = None;
            match PersistentSapiWorker::spawn() {
                Ok(worker) => *slot = Some(worker),
                Err(err) => {
                    last_err = err;
                    if attempt == 0 {
                        continue;
                    }
                    break;
                }
            }
        }

        let Some(worker) = slot.as_mut() else {
            last_err = "worker missing".into();
            continue;
        };

        match worker.synthesize(text, sapi_rate, prefer_zh) {
            Ok(wav) => {
                if parse_wav_sample_rate(&wav).is_none() || wav.len() < 44 {
                    return Err(crate::i18n_error::code("ORDIS_SAPI_INVALID_WAV"));
                }
                return Ok(wav);
            }
            Err(err) => {
                last_err = err.detail();
                *slot = None;
                if err == WorkerReadError::Timeout {
                    break;
                }
            }
        }
    }

    Err(crate::i18n_error::with_detail(
        "ORDIS_SAPI_SYNTH_FAILED",
        if last_err.is_empty() {
            "worker unavailable".to_string()
        } else {
            last_err
        },
    ))
}

#[cfg(not(windows))]
fn synthesize_sapi_wav_bytes(_text: &str, _sapi_rate: i32) -> Result<Vec<u8>, String> {
    Err(crate::i18n_error::code("ORDIS_SAPI_UNSUPPORTED_PLATFORM"))
}

#[tauri::command]
pub async fn ordis_sapi_tts_synthesize(
    text: String,
    rate: Option<f32>,
) -> Result<serde_json::Value, String> {
    let cleaned = sanitize_sapi_text(&text)?;
    let sapi_rate = map_rate_to_sapi(rate.unwrap_or(1.0));
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_sapi_tts_synthesize");
        let wav = synthesize_sapi_wav_bytes(&cleaned, sapi_rate)?;
        let sample_rate = parse_wav_sample_rate(&wav).unwrap_or(22050);
        let audio_base64 = base64::engine::general_purpose::STANDARD.encode(&wav);
        Ok(serde_json::json!({
            "ok": true,
            "mime": "audio/wav",
            "audioBase64": audio_base64,
            "sampleRate": sample_rate,
            "provider": "windows_sapi",
        }))
    })
    .await
    .map_err(|_| crate::i18n_error::code("ORDIS_SAPI_TASK_FAILED"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sapi_rate_mapping_and_text_sanitization_are_bounded() {
        assert_eq!(map_rate_to_sapi(1.0), 0);
        assert_eq!(map_rate_to_sapi(0.5), -4);
        assert_eq!(map_rate_to_sapi(2.0), 8);
        assert_eq!(map_rate_to_sapi(f32::NAN), 0);
        assert_eq!(map_rate_to_sapi(99.0), 8);

        assert!(sanitize_sapi_text("   ").is_err());
        assert_eq!(sanitize_sapi_text("Operator\x07 ready").unwrap(), "Operator  ready");
        let long = "a".repeat(MAX_SAPI_TEXT_CHARS + 50);
        assert_eq!(sanitize_sapi_text(&long).unwrap().len(), MAX_SAPI_TEXT_CHARS);
        assert!(contains_cjk("指挥官，虚空裂缝已开启"));
        assert!(!contains_cjk("Operator, Void Fissure detected"));
    }

    #[test]
    fn token_generation_is_unique_and_hex() {
        let a = generate_session_token();
        let b = generate_session_token();
        assert_eq!(a.len(), 64);
        assert_ne!(a, b);
        assert!(a.bytes().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn wav_header_parser_validates_riff_wave() {
        let mut wav = vec![0u8; 44];
        wav[0..4].copy_from_slice(b"RIFF");
        wav[8..12].copy_from_slice(b"WAVE");
        wav[24..28].copy_from_slice(&22050u32.to_le_bytes());
        assert_eq!(parse_wav_sample_rate(&wav), Some(22050));
        assert_eq!(parse_wav_sample_rate(b"not-a-wav"), None);
    }

    #[test]
    fn sapi_worker_protocol_round_trips_json_lines() {
        let req = serde_json::to_string(&SapiWorkerRequest {
            text: "Operator,\nready",
            rate: 2,
            prefer_zh: false,
        })
        .unwrap();
        assert!(!req.contains('\n'));
        assert!(req.contains("\"preferZh\":false"));

        let ok_resp: SapiWorkerResponse =
            serde_json::from_str(r#"{"ok":true,"audioBase64":"UklGRg=="}"#).unwrap();
        assert!(ok_resp.ok);
        assert_eq!(ok_resp.audio_base64.as_deref(), Some("UklGRg=="));
        assert!(ok_resp.error.is_none());

        let err_resp: SapiWorkerResponse =
            serde_json::from_str(r#"{"ok":false,"error":"voice unavailable"}"#).unwrap();
        assert!(!err_resp.ok);
        assert_eq!(err_resp.error.as_deref(), Some("voice unavailable"));
    }

    #[test]
    fn bounded_line_reader_rejects_oversize_lines() {
        let mut ok = std::io::Cursor::new(b"abcd\nefgh".to_vec());
        assert_eq!(read_bounded_line(&mut ok, 4).unwrap(), Some(b"abcd".to_vec()));
        assert_eq!(read_bounded_line(&mut ok, 4).unwrap(), Some(b"efgh".to_vec()));
        assert_eq!(read_bounded_line(&mut ok, 4).unwrap(), None);

        let mut oversize = std::io::Cursor::new(b"abcdef\n".to_vec());
        let err = read_bounded_line(&mut oversize, 4).unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::InvalidData);
    }

    #[test]
    fn line_reader_thread_forwards_lines_then_reports_close_or_overflow() {
        let lines = spawn_line_reader(std::io::Cursor::new(b"{\"ok\":true}\n".to_vec()), 64).unwrap();
        let timeout = Duration::from_secs(5);
        assert_eq!(recv_worker_line(&lines, timeout).unwrap(), b"{\"ok\":true}".to_vec());
        assert_eq!(recv_worker_line(&lines, timeout), Err(WorkerReadError::Closed));

        let lines = spawn_line_reader(std::io::Cursor::new(vec![b'x'; 100]), 64).unwrap();
        assert!(matches!(
            recv_worker_line(&lines, timeout),
            Err(WorkerReadError::Failed(_))
        ));
    }

    #[test]
    fn worker_line_wait_times_out_when_worker_is_silent() {
        let (_tx, rx) = mpsc::channel::<Result<Vec<u8>, String>>();
        let started = Instant::now();
        assert_eq!(
            recv_worker_line(&rx, Duration::from_millis(50)),
            Err(WorkerReadError::Timeout)
        );
        assert!(started.elapsed() < Duration::from_secs(5));
        assert_eq!(WorkerReadError::Timeout.detail(), "worker response timed out");
    }

    #[test]
    fn restart_reset_clears_stale_token_and_status_reflects_it() {
        let mut rt = SidecarRuntime {
            token: Some("stale".into()),
            last_error: Some("old".into()),
            ..SidecarRuntime::default()
        };
        rt.stderr_tail.push_back("line".into());
        assert!(reset_for_restart(&mut rt, 9001).is_none());
        assert!(rt.token.is_none());
        assert!(rt.last_error.is_none());
        assert!(rt.stderr_tail.is_empty());
        assert_eq!(rt.port, 9001);

        let external = compose_status(None, 9001, true, &rt);
        assert!(external.running);
        assert!(!external.auth_enabled);
        assert!(external.pid.is_none());

        rt.last_error = Some("down".into());
        let down = compose_status(None, 9001, false, &rt);
        assert!(!down.running);
        assert_eq!(down.error.as_deref(), Some("down"));

        let ok_url = reqwest::Url::parse(SILERO_VAD_HF_MIRROR_URL).unwrap();
        assert!(is_allowed_voice_pack_url(&ok_url));
        let bad_url = reqwest::Url::parse("http://127.0.0.1:8080/silero_vad.onnx").unwrap();
        assert!(!is_allowed_voice_pack_url(&bad_url));
    }

    #[test]
    fn voice_pack_ssrf_redirect_sha256_and_part_cleanup_are_enforced() {
        let hf_src = resolve_voice_pack_source(Some("hf_mirror"));
        assert_eq!(hf_src.url, SILERO_VAD_HF_MIRROR_URL);
        assert_eq!(hf_src.sha256, SILERO_VAD_HF_SHA256);

        let gh_src = resolve_voice_pack_source(Some("github"));
        assert_eq!(gh_src.url, SILERO_VAD_GITHUB_URL);
        assert_eq!(gh_src.sha256, SILERO_VAD_GITHUB_SHA256);

        let allowed = reqwest::Url::parse(
            "https://release-assets.githubusercontent.com/asset/silero_vad.onnx?sig=ok",
        )
        .unwrap();
        assert!(validate_voice_pack_redirect_with(0, &allowed, |_, _| {
            Ok(vec![IpAddr::V4(Ipv4Addr::new(185, 199, 108, 133))])
        })
        .is_ok());

        // Block private/loopback/CGNAT/ULA DNS resolution even on allowlisted hostnames.
        for blocked_ip in [
            IpAddr::V4(Ipv4Addr::new(127, 0, 0, 1)),
            IpAddr::V4(Ipv4Addr::new(10, 0, 0, 1)),
            IpAddr::V4(Ipv4Addr::new(169, 254, 169, 254)),
            IpAddr::V4(Ipv4Addr::new(100, 64, 0, 1)),
            IpAddr::V6("fd00::1".parse().unwrap()),
        ] {
            assert!(validate_voice_pack_redirect_with(0, &allowed, |_, _| Ok(vec![blocked_ip]))
                .is_err());
        }

        // Block redirect hop overflow and non-allowlisted hosts.
        assert!(validate_voice_pack_redirect_with(MAX_VOICE_PACK_REDIRECTS, &allowed, |_, _| {
            Ok(vec![IpAddr::V4(Ipv4Addr::new(185, 199, 108, 133))])
        })
        .is_err());
        let evil = reqwest::Url::parse("https://evil.example.com/silero_vad.onnx").unwrap();
        assert!(validate_voice_pack_redirect_with(0, &evil, |_, _| {
            Ok(vec![IpAddr::V4(Ipv4Addr::new(93, 184, 216, 34))])
        })
        .is_err());

        assert!(verify_voice_pack_sha256(SILERO_VAD_GITHUB_SHA256, SILERO_VAD_GITHUB_SHA256).is_ok());
        let bad_hash = verify_voice_pack_sha256("0000", SILERO_VAD_GITHUB_SHA256).unwrap_err();
        assert!(bad_hash.starts_with("ERR::ORDIS_VOICE_PACK_DOWNLOAD_FAILED"));

        let temp_dir = std::env::temp_dir().join(format!(
            "tl-voice-pack-finalize-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let part = temp_dir.join("silero_vad.onnx.part");
        let final_file = temp_dir.join("silero_vad.onnx");
        std::fs::write(&final_file, b"previous-valid-vad").unwrap();
        std::fs::write(&part, b"new-candidate-vad").unwrap();

        let err = finalize_voice_pack_file_with(&part, &final_file, |from, to| {
            if from == part && to == final_file {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::PermissionDenied,
                    "simulated rename failure",
                ));
            }
            std::fs::rename(from, to)
        })
        .unwrap_err();
        assert!(err.starts_with("ERR::ORDIS_VOICE_PACK_DOWNLOAD_FAILED"));
        assert!(!part.exists());
        assert_eq!(std::fs::read(&final_file).unwrap(), b"previous-valid-vad");
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[cfg(windows)]
    #[test]
    fn persistent_sapi_worker_synthesizes_two_sentences_and_shuts_down() {
        shutdown_sapi_worker();

        let cold_start = Instant::now();
        let wav1 = synthesize_sapi_wav_bytes("Operator, persistent voice online.", 0)
            .expect("first SAPI synthesis should succeed");
        let cold_ms = cold_start.elapsed().as_millis();

        let warm_start = Instant::now();
        let wav2 = synthesize_sapi_wav_bytes("指挥官，语音系统保持常驻就绪。", 0)
            .expect("second SAPI synthesis should succeed");
        let warm_ms = warm_start.elapsed().as_millis();

        eprintln!(
            "SAPI persistent worker latency: cold={cold_ms}ms (len={}), warm={warm_ms}ms (len={})",
            wav1.len(),
            wav2.len()
        );

        assert!(wav1.len() >= 44);
        assert!(wav2.len() >= 44);
        assert_eq!(&wav1[0..4], b"RIFF");
        assert_eq!(&wav1[8..12], b"WAVE");
        assert_eq!(&wav2[0..4], b"RIFF");
        assert_eq!(&wav2[8..12], b"WAVE");
        assert!(parse_wav_sample_rate(&wav1).is_some_and(|sr| sr >= 8000));
        assert!(parse_wav_sample_rate(&wav2).is_some_and(|sr| sr >= 8000));

        let busy = sapi_worker_slot().lock().unwrap();
        let child = SAPI_CHILD.lock().unwrap().clone().expect("worker registered");
        let kill_start = Instant::now();
        shutdown_sapi_worker();
        assert!(kill_start.elapsed() < Duration::from_secs(5));
        assert!(matches!(child.lock().unwrap().try_wait(), Ok(Some(_))));
        drop(busy);

        shutdown_sapi_worker();
        assert!(SAPI_CHILD.lock().unwrap().is_none());
    }

    #[test]
    fn pinned_voice_pack_dns_resolver_blocks_rebound_and_unlisted_hosts() {
        use reqwest::dns::Resolve as _;
        use std::str::FromStr as _;
        use std::sync::atomic::AtomicUsize;

        let rt = tauri::async_runtime::handle();
        let calls = Arc::new(AtomicUsize::new(0));
        let calls_clone = Arc::clone(&calls);
        let public_addr: SocketAddr = "185.199.108.133:0".parse().unwrap();
        let resolver = PinnedVoicePackDnsResolver::with_lookup(
            move |_| {
                calls_clone.fetch_add(1, Ordering::SeqCst);
                Ok(vec![public_addr])
            },
            HashSet::new(),
        );
        let host = reqwest::dns::Name::from_str("release-assets.githubusercontent.com").unwrap();
        let resolved: Vec<SocketAddr> = rt.block_on(resolver.resolve(host)).unwrap().collect();
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(resolved, vec![public_addr]);

        let unlisted = reqwest::dns::Name::from_str("evil.example.com").unwrap();
        assert!(rt.block_on(resolver.resolve(unlisted)).is_err());

        let rebind_resolver = PinnedVoicePackDnsResolver::with_lookup(
            |_| {
                Ok(vec![
                    "185.199.108.133:0".parse().unwrap(),
                    "127.0.0.1:0".parse().unwrap(),
                ])
            },
            HashSet::new(),
        );
        let allowlisted = reqwest::dns::Name::from_str("hf-mirror.com").unwrap();
        assert!(rt.block_on(rebind_resolver.resolve(allowlisted)).is_err());

        let fake_v4: SocketAddr = "198.18.0.12:0".parse().unwrap();
        let ula_v6: SocketAddr = "[fd00::12]:0".parse().unwrap();
        let tun_resolver = PinnedVoicePackDnsResolver::with_lookup(
            move |_| Ok(vec![fake_v4, ula_v6]),
            HashSet::new(),
        );
        let hf_host = reqwest::dns::Name::from_str("huggingface.co").unwrap();
        let tun_addrs: Vec<SocketAddr> = rt.block_on(tun_resolver.resolve(hf_host)).unwrap().collect();
        assert_eq!(tun_addrs, vec![fake_v4]);

        let mut proxy_hosts = HashSet::new();
        proxy_hosts.insert("corp-proxy.internal".to_string());
        let proxy_addr: SocketAddr = "127.0.0.1:0".parse().unwrap();
        let proxy_resolver = PinnedVoicePackDnsResolver::with_lookup(
            move |_| Ok(vec![proxy_addr]),
            proxy_hosts,
        );
        let proxy_host = reqwest::dns::Name::from_str("corp-proxy.internal").unwrap();
        let proxy_addrs: Vec<SocketAddr> =
            rt.block_on(proxy_resolver.resolve(proxy_host)).unwrap().collect();
        assert_eq!(proxy_addrs, vec![proxy_addr]);

        let direct_plan = crate::assistant_proxy::ResolvedProxyPlan::default();
        assert!(build_voice_pack_download_client_from_plan(&direct_plan).is_ok());

        let proxy_plan = crate::assistant_proxy::ResolvedProxyPlan {
            http: None,
            https: Some("http://127.0.0.1:7890".to_string()),
            all: None,
            no_proxy: Some(crate::assistant_proxy::build_windows_no_proxy_string(
                None, None,
            )),
        };
        assert!(build_voice_pack_download_client_from_plan(&proxy_plan).is_ok());
        assert!(health_client().is_ok());
    }
}
