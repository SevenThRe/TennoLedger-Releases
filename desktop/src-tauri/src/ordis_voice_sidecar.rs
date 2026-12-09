//! Managed lifecycle for the local `services/ordis-voice` sidecar (spawning with per-session
//! bearer token, health polling, clean shutdown) AND zero-config Windows built-in SAPI TTS
//! WAV synthesis (`ordis_sapi_tts_synthesize`).

use base64::Engine;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashSet, VecDeque};
use std::io::{BufRead, BufReader, Read};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, ToSocketAddrs};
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

const SHERPA_RUNTIME_GITHUB_URL: &str =
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.3/sherpa-onnx-v2.0.3-win-x64-shared-MT-Release.tar.bz2";
const SHERPA_RUNTIME_CN_MIRROR_URL: &str =
    "https://gh-proxy.com/https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.3/sherpa-onnx-v2.0.3-win-x64-shared-MT-Release.tar.bz2";
const SHERPA_RUNTIME_SHA256: &str =
    "1d2414ac8921f718ba3188782f80475f525a3d82eeb59cef75ceb9360fbf8182";
const SHERPA_RUNTIME_BYTES: u64 = 32_180_449;

const SHERPA_KOKORO_TTS_GITHUB_URL: &str =
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-multi-lang-v1_1.tar.bz2";
const SHERPA_KOKORO_TTS_CN_MIRROR_URL: &str =
    "https://gh-proxy.com/https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-multi-lang-v1_1.tar.bz2";
const SHERPA_KOKORO_TTS_SHA256: &str =
    "259c9c8bc906d6078e4e0570421885dabb68b539c2f970fcbb890a58eeaf3e9c";
const SHERPA_KOKORO_TTS_BYTES: u64 = 147_052_523;

const SHERPA_SENSEVOICE_STT_GITHUB_URL: &str =
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09.tar.bz2";
const SHERPA_SENSEVOICE_STT_CN_MIRROR_URL: &str =
    "https://gh-proxy.com/https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09.tar.bz2";
const SHERPA_SENSEVOICE_STT_SHA256: &str =
    "7305f7905bfcf77fa0b39388a313f3da35c68d971661a65475b56fb2162c8e63";
const SHERPA_SENSEVOICE_STT_BYTES: u64 = 165_783_878;

const MAX_SHERPA_ARCHIVE_BYTES: u64 = 256 * 1024 * 1024;
const MAX_SHERPA_WAV_BASE64_BYTES: usize = 32 * 1024 * 1024;
const SHERPA_PROCESS_TIMEOUT: Duration = Duration::from_secs(45);
const SHERPA_TAR_TIMEOUT: Duration = Duration::from_secs(180);

static TOKEN_SEQ: AtomicU64 = AtomicU64::new(1);
static HTTP_CLIENT: OnceLock<reqwest::blocking::Client> = OnceLock::new();
static SIDECAR_STATE: OnceLock<Mutex<SidecarRuntime>> = OnceLock::new();
static VOICE_PACK_DOWNLOADING: AtomicBool = AtomicBool::new(false);
static VOICE_PACK_PROGRESS: AtomicU8 = AtomicU8::new(0);
static VOICE_PACK_LAST_ERROR: OnceLock<Mutex<Option<String>>> = OnceLock::new();
static VOICE_PACK_STAGE: OnceLock<Mutex<Option<String>>> = OnceLock::new();

const ALLOWED_VOICE_PACK_HOSTS: &[&str] = &[
    "gh-proxy.com",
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
const SHERPA_RUNTIME_SUBDIR: &str = "runtime";
const SHERPA_TTS_SUBDIR: &str = "tts-kokoro";
const SHERPA_STT_SUBDIR: &str = "stt-sense-voice";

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
    pub runtime_installed: bool,
    pub tts_installed: bool,
    pub stt_installed: bool,
    pub stage_label: Option<String>,
}

fn voice_pack_error_slot() -> &'static Mutex<Option<String>> {
    VOICE_PACK_LAST_ERROR.get_or_init(|| Mutex::new(None))
}

fn set_voice_pack_error(err: Option<String>) {
    *voice_pack_error_slot()
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = err;
}

fn voice_pack_stage_slot() -> &'static Mutex<Option<String>> {
    VOICE_PACK_STAGE.get_or_init(|| Mutex::new(None))
}

fn set_voice_pack_stage(stage: Option<&str>) {
    *voice_pack_stage_slot()
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = stage.map(ToString::to_string);
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum SherpaPackComponent {
    Runtime,
    TtsKokoro,
    SttSenseVoice,
}

impl SherpaPackComponent {
    fn stage_name(self) -> &'static str {
        match self {
            Self::Runtime => "runtime",
            Self::TtsKokoro => "tts",
            Self::SttSenseVoice => "stt",
        }
    }

    fn subdir_name(self) -> &'static str {
        match self {
            Self::Runtime => SHERPA_RUNTIME_SUBDIR,
            Self::TtsKokoro => SHERPA_TTS_SUBDIR,
            Self::SttSenseVoice => SHERPA_STT_SUBDIR,
        }
    }

    fn sha256(self) -> &'static str {
        match self {
            Self::Runtime => SHERPA_RUNTIME_SHA256,
            Self::TtsKokoro => SHERPA_KOKORO_TTS_SHA256,
            Self::SttSenseVoice => SHERPA_SENSEVOICE_STT_SHA256,
        }
    }

    fn expected_bytes(self) -> u64 {
        match self {
            Self::Runtime => SHERPA_RUNTIME_BYTES,
            Self::TtsKokoro => SHERPA_KOKORO_TTS_BYTES,
            Self::SttSenseVoice => SHERPA_SENSEVOICE_STT_BYTES,
        }
    }

    fn candidate_urls(self, mirror: Option<&str>) -> Vec<&'static str> {
        let mode = mirror
            .map(str::trim)
            .unwrap_or_default()
            .to_ascii_lowercase();
        let (cn_url, gh_url) = match self {
            Self::Runtime => (SHERPA_RUNTIME_CN_MIRROR_URL, SHERPA_RUNTIME_GITHUB_URL),
            Self::TtsKokoro => (SHERPA_KOKORO_TTS_CN_MIRROR_URL, SHERPA_KOKORO_TTS_GITHUB_URL),
            Self::SttSenseVoice => (
                SHERPA_SENSEVOICE_STT_CN_MIRROR_URL,
                SHERPA_SENSEVOICE_STT_GITHUB_URL,
            ),
        };
        if mode == "github" {
            vec![gh_url]
        } else {
            vec![cn_url, gh_url]
        }
    }
}

fn resolve_sherpa_components(components: Option<&str>) -> Vec<SherpaPackComponent> {
    match components
        .map(str::trim)
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "tts" => vec![SherpaPackComponent::Runtime, SherpaPackComponent::TtsKokoro],
        "stt" => vec![
            SherpaPackComponent::Runtime,
            SherpaPackComponent::SttSenseVoice,
        ],
        "runtime" => vec![SherpaPackComponent::Runtime],
        _ => vec![
            SherpaPackComponent::Runtime,
            SherpaPackComponent::TtsKokoro,
            SherpaPackComponent::SttSenseVoice,
        ],
    }
}

fn is_symlink_path(path: &Path) -> bool {
    std::fs::symlink_metadata(path)
        .map(|m| {
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                m.file_type().is_symlink() || (m.file_attributes() & 0x400) != 0
            }
            #[cfg(not(windows))]
            {
                m.file_type().is_symlink()
            }
        })
        .unwrap_or(false)
}

fn write_manifest_atomically(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if is_symlink_path(path) {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "refusing to write manifest through symlink",
        ));
    }
    let parent = path.parent().ok_or_else(|| {
        crate::i18n_error::with_detail("ORDIS_VOICE_PACK_DOWNLOAD_FAILED", "manifest parent missing")
    })?;
    if is_symlink_path(parent) {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "refusing to write manifest inside symlink directory",
        ));
    }
    std::fs::create_dir_all(parent)
        .map_err(|e| crate::i18n_error::with_detail("ORDIS_VOICE_PACK_DOWNLOAD_FAILED", e))?;
    let tmp = parent.join(format!(
        ".pack-manifest-{}-{}.part",
        std::process::id(),
        chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
    ));
    let write_res: Result<(), std::io::Error> = (|| {
        use std::io::Write as _;
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        if path.exists() && is_symlink_path(path) {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "symlink target",
            ));
        }
        if std::fs::rename(&tmp, path).is_err() {
            let _ = std::fs::remove_file(path);
            std::fs::rename(&tmp, path)?;
        }
        Ok(())
    })();
    if let Err(err) = write_res {
        let _ = std::fs::remove_file(&tmp);
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            err,
        ));
    }
    Ok(())
}

fn remove_voice_pack_dir_in(dir: &Path) -> Result<(), String> {
    let pack_root = voice_packs_root(dir);
    if is_symlink_path(&pack_root) {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_REMOVE_FAILED",
            "refusing to traverse symlink voice pack root",
        ));
    }
    let sherpa_dir = pack_root.join("sherpa-onnx");
    if is_symlink_path(&sherpa_dir) {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_REMOVE_FAILED",
            "refusing to remove symlink voice pack directory",
        ));
    }
    if sherpa_dir.exists() {
        std::fs::remove_dir_all(&sherpa_dir)
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_VOICE_PACK_REMOVE_FAILED", e))?;
    }
    Ok(())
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

fn is_disallowed_remote_ip(ip: IpAddr) -> bool {
    crate::assistant_proxy::net_guard::is_disallowed_remote_ip(ip, false)
}

fn is_tun_fake_ipv4(ip: IpAddr) -> bool {
    crate::assistant_proxy::net_guard::is_tun_fake_ipv4(ip)
}

fn is_ipv6_ula(ip: IpAddr) -> bool {
    crate::assistant_proxy::net_guard::is_ipv6_ula(ip)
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
                for addr in &resolved {
                    if !crate::assistant_proxy::net_guard::is_allowed_proxy_ip(addr.ip(), true) {
                        return Err(Box::new(VoicePackDnsError(crate::i18n_error::with_detail(
                            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                            "blocked proxy host IP",
                        ))) as Box<dyn std::error::Error + Send + Sync>);
                    }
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
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(600))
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
            crate::i18n_error::with_detail(
                "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                crate::assistant_proxy::redact::redact_reqwest_error(&e),
            )
        })?;
        builder = builder.proxy(proxy.no_proxy(make_no_proxy()));
        applied_proxy = true;
    }
    if let Some(ref https_url) = plan.https {
        let proxy = reqwest::Proxy::https(https_url).map_err(|e| {
            crate::i18n_error::with_detail(
                "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                crate::assistant_proxy::redact::redact_reqwest_error(&e),
            )
        })?;
        builder = builder.proxy(proxy.no_proxy(make_no_proxy()));
        applied_proxy = true;
    }
    if let Some(ref all_url) = plan.all {
        let proxy = reqwest::Proxy::all(all_url).map_err(|e| {
            crate::i18n_error::with_detail(
                "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                crate::assistant_proxy::redact::redact_reqwest_error(&e),
            )
        })?;
        builder = builder.proxy(proxy.no_proxy(make_no_proxy()));
        applied_proxy = true;
    }
    if !applied_proxy {
        builder = builder.proxy(reqwest::Proxy::custom(|_| None::<reqwest::Url>));
    }

    builder.build().map_err(|e| {
        crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            crate::assistant_proxy::redact::redact_reqwest_error(&e),
        )
    })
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

fn sherpa_exe_name(stem: &str) -> String {
    if cfg!(windows) {
        format!("{stem}.exe")
    } else {
        stem.to_string()
    }
}

fn sherpa_runtime_bin_dir(sherpa_dir: &Path) -> PathBuf {
    sherpa_dir.join(SHERPA_RUNTIME_SUBDIR).join("bin")
}

fn sherpa_tts_exe_path(sherpa_dir: &Path) -> PathBuf {
    sherpa_runtime_bin_dir(sherpa_dir).join(sherpa_exe_name("sherpa-onnx-offline-tts"))
}

fn sherpa_stt_exe_path(sherpa_dir: &Path) -> PathBuf {
    sherpa_runtime_bin_dir(sherpa_dir).join(sherpa_exe_name("sherpa-onnx-offline"))
}

fn find_onnx_model_in_dir(dir: &Path) -> Option<PathBuf> {
    for name in ["model.int8.onnx", "model.onnx"] {
        let candidate = dir.join(name);
        if !is_symlink_path(&candidate)
            && std::fs::metadata(&candidate)
                .map(|m| m.is_file() && m.len() >= 1024 * 1024)
                .unwrap_or(false)
        {
            return Some(candidate);
        }
    }
    None
}

fn is_sherpa_runtime_ready(sherpa_dir: &Path) -> bool {
    let tts_exe = sherpa_tts_exe_path(sherpa_dir);
    let stt_exe = sherpa_stt_exe_path(sherpa_dir);
    !is_symlink_path(&tts_exe)
        && tts_exe.is_file()
        && !is_symlink_path(&stt_exe)
        && stt_exe.is_file()
}

fn is_sherpa_tts_model_ready(sherpa_dir: &Path) -> bool {
    let tts_dir = sherpa_dir.join(SHERPA_TTS_SUBDIR);
    let voices = tts_dir.join("voices.bin");
    let tokens = tts_dir.join("tokens.txt");
    find_onnx_model_in_dir(&tts_dir).is_some()
        && !is_symlink_path(&voices)
        && std::fs::metadata(&voices)
            .map(|m| m.is_file() && m.len() > 0)
            .unwrap_or(false)
        && !is_symlink_path(&tokens)
        && std::fs::metadata(&tokens)
            .map(|m| m.is_file() && m.len() > 0)
            .unwrap_or(false)
}

fn is_sherpa_stt_model_ready(sherpa_dir: &Path) -> bool {
    let stt_dir = sherpa_dir.join(SHERPA_STT_SUBDIR);
    let tokens = stt_dir.join("tokens.txt");
    find_onnx_model_in_dir(&stt_dir).is_some()
        && !is_symlink_path(&tokens)
        && std::fs::metadata(&tokens)
            .map(|m| m.is_file() && m.len() > 0)
            .unwrap_or(false)
}

fn is_sherpa_component_ready(sherpa_dir: &Path, comp: SherpaPackComponent) -> bool {
    match comp {
        SherpaPackComponent::Runtime => is_sherpa_runtime_ready(sherpa_dir),
        SherpaPackComponent::TtsKokoro => is_sherpa_tts_model_ready(sherpa_dir),
        SherpaPackComponent::SttSenseVoice => is_sherpa_stt_model_ready(sherpa_dir),
    }
}

fn dir_bytes_bounded(dir: &Path, max_depth: usize) -> u64 {
    if max_depth == 0 || is_symlink_path(dir) {
        return 0;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return 0;
    };
    let mut total: u64 = 0;
    for entry in entries.flatten() {
        let path = entry.path();
        if is_symlink_path(&path) {
            continue;
        }
        let Ok(meta) = std::fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.is_file() {
            total = total.saturating_add(meta.len());
        } else if meta.is_dir() {
            total = total.saturating_add(dir_bytes_bounded(&path, max_depth - 1));
        }
    }
    total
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
    let sherpa_dir = root.join("sherpa-onnx");
    let runtime_installed = is_sherpa_runtime_ready(&sherpa_dir);
    let tts_installed = runtime_installed && is_sherpa_tts_model_ready(&sherpa_dir);
    let stt_installed = runtime_installed && is_sherpa_stt_model_ready(&sherpa_dir);
    let sherpa_managed_bytes = dir_bytes_bounded(&sherpa_dir.join(SHERPA_RUNTIME_SUBDIR), 6)
        .saturating_add(dir_bytes_bounded(&sherpa_dir.join(SHERPA_TTS_SUBDIR), 6))
        .saturating_add(dir_bytes_bounded(&sherpa_dir.join(SHERPA_STT_SUBDIR), 6));

    let sherpa_tokens_bytes = std::fs::metadata(sherpa_dir.join("tokens.txt"))
        .map(|m| m.len())
        .unwrap_or(0);
    let sherpa_tts_model_bytes = std::fs::metadata(sherpa_dir.join("model.onnx"))
        .map(|m| m.len())
        .unwrap_or(0);
    let bin_bytes = sidecar_bin
        .as_ref()
        .and_then(|p| std::fs::metadata(p).ok())
        .map(|m| m.len())
        .unwrap_or(0);

    let (installed, engine_kind, total_bytes) = if sidecar_bin.is_some() {
        (
            true,
            "ordis_voice_bin".to_string(),
            bin_bytes
                .saturating_add(vad_bytes)
                .saturating_add(sherpa_managed_bytes),
        )
    } else if tts_installed || stt_installed {
        (
            true,
            "sherpa_onnx".to_string(),
            sherpa_managed_bytes.saturating_add(vad_bytes),
        )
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
        (false, "sapi_cephalon_dsp".to_string(), sherpa_managed_bytes)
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
    let stage_label = if downloading {
        voice_pack_stage_slot()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    } else {
        None
    };

    VoicePackStatus {
        installed,
        pack_dir: root.to_string_lossy().into_owned(),
        engine_kind,
        total_bytes,
        downloading,
        progress_pct,
        error,
        runtime_installed,
        tts_installed,
        stt_installed,
        stage_label,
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

static SIDECAR_LIFECYCLE_LOCK: Mutex<()> = Mutex::new(());
static SIDECAR_GENERATION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

pub fn shutdown() {
    SIDECAR_GENERATION.fetch_add(1, Ordering::SeqCst);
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
        let _lifecycle = SIDECAR_LIFECYCLE_LOCK
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let my_gen = SIDECAR_GENERATION.fetch_add(1, Ordering::SeqCst).wrapping_add(1);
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
        if SIDECAR_GENERATION.load(Ordering::SeqCst) != my_gen {
            return Ok(current_status());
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
                    while let Ok(Some(line)) = read_bounded_stderr_line(&mut reader, 512) {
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
                });
        }

        let replaced_or_aborted = {
            let mut rt = sidecar_runtime().lock().unwrap_or_else(|e| e.into_inner());
            if SIDECAR_GENERATION.load(Ordering::SeqCst) != my_gen {
                Some(child)
            } else {
                let prev = rt.child.replace(child);
                rt.token = Some(token);
                rt.port = bind_port;
                prev
            }
        };
        if let Some(mut extra) = replaced_or_aborted {
            let _ = extra.kill();
            let _ = extra.wait();
            if SIDECAR_GENERATION.load(Ordering::SeqCst) != my_gen {
                return Ok(current_status());
            }
        }

        // Wait up to 8 seconds for /health to become responsive or process to exit.
        let deadline = Instant::now() + Duration::from_secs(8);
        while Instant::now() < deadline {
            if SIDECAR_GENERATION.load(Ordering::SeqCst) != my_gen {
                break;
            }
            if probe_health(bind_port) {
                break;
            }
            {
                let mut rt = sidecar_runtime().lock().unwrap_or_else(|e| e.into_inner());
                let Some(child) = rt.child.as_mut() else {
                    break;
                };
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

struct TempPathGuard(PathBuf);

impl Drop for TempPathGuard {
    fn drop(&mut self) {
        if self.0.is_dir() {
            let _ = std::fs::remove_dir_all(&self.0);
        } else {
            let _ = std::fs::remove_file(&self.0);
        }
    }
}

fn trim_incomplete_utf8_tail(bytes: &[u8]) -> &[u8] {
    let len = bytes.len();
    if len == 0 {
        return bytes;
    }
    let lookback = len.min(4);
    for i in (len - lookback)..len {
        let b = bytes[i];
        let expected_len = if b < 0x80 {
            1
        } else if (b & 0xE0) == 0xC0 {
            2
        } else if (b & 0xF0) == 0xE0 {
            3
        } else if (b & 0xF8) == 0xF0 {
            4
        } else {
            continue;
        };
        if i + expected_len > len {
            return &bytes[..i];
        }
        return bytes;
    }
    bytes
}

fn read_bounded_stderr_line<R: BufRead>(
    reader: &mut R,
    max_bytes: usize,
) -> std::io::Result<Option<String>> {
    let cap = max_bytes.max(1);
    let mut buf = Vec::with_capacity(cap.min(512));
    let mut reached_nl = false;
    let mut any_bytes = false;

    loop {
        let available = reader.fill_buf()?;
        if available.is_empty() {
            break;
        }
        any_bytes = true;
        let nl_pos = available.iter().position(|&b| b == b'\n');
        let consume = match nl_pos {
            Some(pos) => {
                reached_nl = true;
                pos + 1
            }
            None => available.len(),
        };
        let remaining_cap = cap.saturating_sub(buf.len());
        if remaining_cap > 0 {
            let take = consume.min(remaining_cap);
            buf.extend_from_slice(&available[..take]);
        }
        reader.consume(consume);
        if reached_nl {
            break;
        }
    }

    if !any_bytes {
        return Ok(None);
    }
    let clean_slice = if !reached_nl || buf.len() == cap {
        trim_incomplete_utf8_tail(&buf)
    } else {
        buf.as_slice()
    };
    let line: String = String::from_utf8_lossy(clean_slice)
        .trim()
        .chars()
        .take(240)
        .collect();
    Ok(Some(line))
}

fn read_pipe_bounded<R: Read>(mut reader: R, max_bytes: usize) -> (Vec<u8>, bool) {
    let mut out = Vec::new();
    let mut truncated = false;
    let mut buf = [0u8; 8192];
    loop {
        match reader.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let remaining = max_bytes.saturating_sub(out.len());
                if remaining > 0 {
                    let take = n.min(remaining);
                    out.extend_from_slice(&buf[..take]);
                    if take < n {
                        truncated = true;
                    }
                } else {
                    truncated = true;
                }
            }
        }
    }
    (out, truncated)
}

fn run_bounded_command_checked(
    mut cmd: Command,
    timeout: Duration,
    err_code: &str,
) -> Result<(i32, Vec<u8>, Vec<u8>, bool), String> {
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| crate::i18n_error::with_detail(err_code, format!("spawn failed: {e}")))?;
    #[cfg(windows)]
    kill_on_close_job::assign(&child);

    let stdout_handle = child.stdout.take().map(|out| {
        std::thread::spawn(move || read_pipe_bounded(out, 4 * 1024 * 1024))
    });
    let stderr_handle = child.stderr.take().map(|err| {
        std::thread::spawn(move || read_pipe_bounded(err, 512 * 1024))
    });

    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    if let Some(h) = stdout_handle {
                        let _ = h.join();
                    }
                    if let Some(h) = stderr_handle {
                        let _ = h.join();
                    }
                    return Err(crate::i18n_error::with_detail(
                        err_code,
                        "process timed out",
                    ));
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                if let Some(h) = stdout_handle {
                    let _ = h.join();
                }
                if let Some(h) = stderr_handle {
                    let _ = h.join();
                }
                return Err(crate::i18n_error::with_detail(err_code, e));
            }
        }
    };

    let (stdout, stdout_truncated) = stdout_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_else(|| (Vec::new(), false));
    let (stderr, _) = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_else(|| (Vec::new(), false));
    Ok((status.code().unwrap_or(-1), stdout, stderr, stdout_truncated))
}

fn run_bounded_command(
    cmd: Command,
    timeout: Duration,
    err_code: &str,
) -> Result<(i32, Vec<u8>, Vec<u8>), String> {
    let (code, stdout, stderr, _) = run_bounded_command_checked(cmd, timeout, err_code)?;
    Ok((code, stdout, stderr))
}

fn validate_tar_entry_path(entry: &str) -> Result<(), String> {
    let trimmed = entry.trim_end_matches(['\r', '\n']);
    if trimmed.is_empty() || trimmed.len() > 240 || trimmed.contains('\0') {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "invalid archive entry path",
        ));
    }
    if trimmed.starts_with('/') || trimmed.starts_with('\\') {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "archive contains absolute path",
        ));
    }
    let bytes = trimmed.as_bytes();
    if bytes.len() >= 2 && bytes[1] == b':' {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "archive contains drive-prefixed path",
        ));
    }
    for segment in trimmed.split(['/', '\\']) {
        if segment == ".." {
            return Err(crate::i18n_error::with_detail(
                "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                "archive contains path traversal entry",
            ));
        }
    }
    Ok(())
}

fn verify_no_symlinks_recursive(dir: &Path, depth: usize) -> Result<(), String> {
    if depth == 0 {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "archive nesting exceeds depth limit",
        ));
    }
    if is_symlink_path(dir) {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "archive contains symlink",
        ));
    }
    let entries = std::fs::read_dir(dir)
        .map_err(|e| crate::i18n_error::with_detail("ORDIS_VOICE_PACK_DOWNLOAD_FAILED", e))?;
    for entry in entries {
        let entry = entry
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_VOICE_PACK_DOWNLOAD_FAILED", e))?;
        let path = entry.path();
        if is_symlink_path(&path) {
            return Err(crate::i18n_error::with_detail(
                "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                "archive contains symlink",
            ));
        }
        if path.is_dir() {
            verify_no_symlinks_recursive(&path, depth - 1)?;
        }
    }
    Ok(())
}

fn tar_executable() -> &'static str {
    if cfg!(windows) {
        "tar.exe"
    } else {
        "tar"
    }
}

fn validate_tar_verbose_listing(stdout: &[u8]) -> Result<usize, String> {
    let mut entry_count: usize = 0;
    for raw_line in stdout.split(|&b| b == b'\n') {
        let trimmed = raw_line.strip_suffix(b"\r").unwrap_or(raw_line);
        let first = trimmed.iter().copied().find(|b| !b.is_ascii_whitespace());
        let Some(entry_type) = first else {
            continue;
        };
        entry_count += 1;
        if entry_count > 10_000 {
            return Err(crate::i18n_error::with_detail(
                "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                "archive entry count exceeds safety limit",
            ));
        }
        if entry_type != b'-' && entry_type != b'd' {
            return Err(crate::i18n_error::with_detail(
                "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                "archive contains disallowed entry type",
            ));
        }
    }
    if entry_count == 0 {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "archive is empty",
        ));
    }
    Ok(entry_count)
}

fn extract_tar_bz2_safely(archive_path: &Path, staging_dir: &Path) -> Result<(), String> {
    let mut verbose_cmd = Command::new(tar_executable());
    verbose_cmd.arg("-tvjf").arg(archive_path);
    let (v_code, v_stdout, v_stderr, v_truncated) = run_bounded_command_checked(
        verbose_cmd,
        SHERPA_TAR_TIMEOUT,
        "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
    )?;
    if v_code != 0 {
        let detail = String::from_utf8_lossy(&v_stderr).trim().to_string();
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            if detail.is_empty() {
                format!("tar list exited with status {v_code}")
            } else {
                detail
            },
        ));
    }
    if v_truncated {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "archive listing exceeded safety buffer",
        ));
    }
    let verbose_count = validate_tar_verbose_listing(&v_stdout)?;

    let mut list_cmd = Command::new(tar_executable());
    list_cmd.arg("-tjf").arg(archive_path);
    let (list_code, list_stdout, list_stderr, list_truncated) = run_bounded_command_checked(
        list_cmd,
        SHERPA_TAR_TIMEOUT,
        "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
    )?;
    if list_code != 0 {
        let detail = String::from_utf8_lossy(&list_stderr).trim().to_string();
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            if detail.is_empty() {
                format!("tar list exited with status {list_code}")
            } else {
                detail
            },
        ));
    }
    if list_truncated {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "archive listing exceeded safety buffer",
        ));
    }
    let list_text = String::from_utf8_lossy(&list_stdout);
    let mut entry_count: usize = 0;
    for line in list_text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        entry_count += 1;
        if entry_count > 10_000 {
            return Err(crate::i18n_error::with_detail(
                "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                "archive entry count exceeds safety limit",
            ));
        }
        validate_tar_entry_path(trimmed)?;
    }
    if entry_count == 0 || entry_count != verbose_count {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "archive entry validation mismatch",
        ));
    }

    std::fs::create_dir_all(staging_dir)
        .map_err(|e| crate::i18n_error::with_detail("ORDIS_VOICE_PACK_DOWNLOAD_FAILED", e))?;
    let mut extract_cmd = Command::new(tar_executable());
    extract_cmd
        .arg("-xjf")
        .arg(archive_path)
        .arg("-C")
        .arg(staging_dir)
        .arg("--no-same-owner");
    let (ext_code, _ext_stdout, ext_stderr) = run_bounded_command(
        extract_cmd,
        SHERPA_TAR_TIMEOUT,
        "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
    )?;
    if ext_code != 0 {
        let detail = String::from_utf8_lossy(&ext_stderr).trim().to_string();
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            if detail.is_empty() {
                format!("tar extract exited with status {ext_code}")
            } else {
                detail
            },
        ));
    }
    verify_no_symlinks_recursive(staging_dir, 12)?;
    Ok(())
}

fn unwrap_single_root_dir(staging_dir: &Path) -> PathBuf {
    let Ok(entries) = std::fs::read_dir(staging_dir) else {
        return staging_dir.to_path_buf();
    };
    let items: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
    if items.len() == 1 && items[0].is_dir() && !is_symlink_path(&items[0]) {
        return items[0].clone();
    }
    staging_dir.to_path_buf()
}

fn sync_runtime_dlls_to_bin(runtime_root: &Path) {
    let lib_dir = runtime_root.join("lib");
    let bin_dir = runtime_root.join("bin");
    if !lib_dir.is_dir() || !bin_dir.is_dir() {
        return;
    }
    let Ok(entries) = std::fs::read_dir(&lib_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if is_symlink_path(&path) || !path.is_file() {
            continue;
        }
        let is_shared_lib = path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|ext| {
                ext.eq_ignore_ascii_case("dll")
                    || ext.eq_ignore_ascii_case("so")
                    || ext.eq_ignore_ascii_case("dylib")
            });
        if !is_shared_lib {
            continue;
        }
        if let Some(name) = path.file_name() {
            let dest = bin_dir.join(name);
            if !dest.exists() {
                let _ = std::fs::copy(&path, &dest);
            }
        }
    }
}

fn swap_extracted_dir(src_dir: &Path, target_dir: &Path) -> Result<(), String> {
    let mut bak_os = target_dir.as_os_str().to_os_string();
    bak_os.push(".bak");
    let bak_dir = PathBuf::from(bak_os);

    if is_symlink_path(src_dir) || is_symlink_path(target_dir) || is_symlink_path(&bak_dir) {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "voice pack path must not be a symlink",
        ));
    }
    if bak_dir.exists() {
        let _ = std::fs::remove_dir_all(&bak_dir);
    }
    let had_existing = target_dir.exists();
    if had_existing {
        std::fs::rename(target_dir, &bak_dir)
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_VOICE_PACK_DOWNLOAD_FAILED", e))?;
    }
    if let Err(e) = std::fs::rename(src_dir, target_dir) {
        if had_existing {
            let _ = std::fs::rename(&bak_dir, target_dir);
        }
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            e,
        ));
    }
    if had_existing {
        let _ = std::fs::remove_dir_all(&bak_dir);
    }
    Ok(())
}

fn download_verified_file_to_part(
    client: &reqwest::blocking::Client,
    url_str: &str,
    expected_sha256: &str,
    part_path: &Path,
    max_bytes: u64,
    min_bytes: u64,
    progress_base: u64,
    progress_total: u64,
) -> Result<(u64, String), String> {
    let parsed_url = reqwest::Url::parse(url_str)
        .map_err(|e| crate::i18n_error::with_detail("ORDIS_VOICE_PACK_DOWNLOAD_FAILED", e))?;
    if !is_allowed_voice_pack_url(&parsed_url) {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "download URL host is not allowlisted",
        ));
    }
    if is_symlink_path(part_path) {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "voice pack target must not be a symlink",
        ));
    }

    let mut resp = client.get(parsed_url).send().map_err(|e| {
        crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            crate::assistant_proxy::redact::redact_reqwest_error(&e),
        )
    })?;
    if !resp.status().is_success() {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            format!("HTTP {}", resp.status().as_u16()),
        ));
    }
    if resp.content_length().is_some_and(|cl| cl > max_bytes) {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "voice pack exceeds size limit",
        ));
    }

    let mut out_file = std::fs::File::create(part_path)
        .map_err(|e| crate::i18n_error::with_detail("ORDIS_VOICE_PACK_DOWNLOAD_FAILED", e))?;
    let mut written: u64 = 0;
    let mut chunk = [0u8; 64 * 1024];
    let mut hasher = Sha256::new();
    let denom = progress_total.max(65_536);

    loop {
        let n = match resp.read(&mut chunk) {
            Ok(n) => n,
            Err(e) => {
                drop(out_file);
                let _ = std::fs::remove_file(part_path);
                return Err(crate::i18n_error::with_detail(
                    "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                    crate::assistant_proxy::redact::redact_urls_and_secrets(&e.to_string()),
                ));
            }
        };
        if n == 0 {
            break;
        }
        written = written.saturating_add(n as u64);
        if written > max_bytes {
            drop(out_file);
            let _ = std::fs::remove_file(part_path);
            return Err(crate::i18n_error::with_detail(
                "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                "voice pack exceeds size limit",
            ));
        }
        if let Err(e) = std::io::Write::write_all(&mut out_file, &chunk[..n]) {
            drop(out_file);
            let _ = std::fs::remove_file(part_path);
            return Err(crate::i18n_error::with_detail(
                "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                e,
            ));
        }
        hasher.update(&chunk[..n]);
        let done_bytes = progress_base.saturating_add(written);
        let pct = ((done_bytes.saturating_mul(92)) / denom).clamp(2, 92) as u8;
        VOICE_PACK_PROGRESS.store(pct, Ordering::Release);
    }

    if let Err(e) = out_file.sync_all() {
        drop(out_file);
        let _ = std::fs::remove_file(part_path);
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            e,
        ));
    }
    drop(out_file);

    if written < min_bytes {
        let _ = std::fs::remove_file(part_path);
        return Err(crate::i18n_error::with_detail(
            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
            "downloaded voice pack is truncated",
        ));
    }

    let actual_sha256 = format!("{:x}", hasher.finalize());
    if let Err(err) = verify_voice_pack_sha256(&actual_sha256, expected_sha256) {
        let _ = std::fs::remove_file(part_path);
        return Err(err);
    }

    Ok((written, actual_sha256))
}

#[tauri::command]
pub async fn ordis_voice_pack_download(
    mirror: Option<String>,
    components: Option<String>,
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

    VOICE_PACK_PROGRESS.store(2, Ordering::Release);
    set_voice_pack_error(None);
    set_voice_pack_stage(Some("preparing"));

    let legacy_vad_only = components
        .as_deref()
        .map(str::trim)
        .is_some_and(|c| c.eq_ignore_ascii_case("vad"));

    let join_res = tauri::async_runtime::spawn_blocking(move || {
        struct BusyReset;
        impl Drop for BusyReset {
            fn drop(&mut self) {
                VOICE_PACK_DOWNLOADING.store(false, Ordering::Release);
                set_voice_pack_stage(None);
            }
        }
        let _reset = BusyReset;

        let run_result = (|| -> Result<(), String> {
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

            if legacy_vad_only {
                let source = resolve_voice_pack_source(mirror.as_deref());
                let part_path = sherpa_dir.join("silero_vad.onnx.part");
                let final_path = pack_root.join(SHERPA_VAD_MODEL_REL_PATH);
                set_voice_pack_stage(Some("vad"));
                let (written, actual_sha256) = download_verified_file_to_part(
                    &client,
                    source.url,
                    source.sha256,
                    &part_path,
                    32 * 1024 * 1024,
                    64 * 1024,
                    0,
                    2_200_000,
                )?;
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
                write_manifest_atomically(
                    &pack_root.join(SHERPA_PACK_MANIFEST_REL_PATH),
                    &serde_json::to_vec_pretty(&manifest_json).unwrap_or_default(),
                )?;
                return Ok(());
            }

            let requested = resolve_sherpa_components(components.as_deref());
            let missing: Vec<SherpaPackComponent> = requested
                .into_iter()
                .filter(|c| !is_sherpa_component_ready(&sherpa_dir, *c))
                .collect();

            if missing.is_empty() {
                VOICE_PACK_PROGRESS.store(100, Ordering::Release);
                return Ok(());
            }

            let total_expected: u64 = missing
                .iter()
                .map(|c| c.expected_bytes())
                .fold(0u64, u64::saturating_add);
            let mut completed_bytes: u64 = 0;

            for comp in missing {
                set_voice_pack_stage(Some(comp.stage_name()));
                let stamp = chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default();
                let archive_path = sherpa_dir.join(format!(
                    "_download_{}_{}.tar.bz2",
                    comp.stage_name(),
                    stamp
                ));
                let _archive_guard = TempPathGuard(archive_path.clone());

                let urls = comp.candidate_urls(mirror.as_deref());
                let mut last_err = String::new();
                let mut downloaded_ok = false;
                for url in urls {
                    match download_verified_file_to_part(
                        &client,
                        url,
                        comp.sha256(),
                        &archive_path,
                        MAX_SHERPA_ARCHIVE_BYTES,
                        1024 * 1024,
                        completed_bytes,
                        total_expected,
                    ) {
                        Ok((written, _sha)) => {
                            completed_bytes = completed_bytes.saturating_add(written);
                            downloaded_ok = true;
                            break;
                        }
                        Err(e) => {
                            last_err = e;
                            let _ = std::fs::remove_file(&archive_path);
                        }
                    }
                }
                if !downloaded_ok {
                    return Err(if last_err.is_empty() {
                        crate::i18n_error::with_detail(
                            "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                            "all download mirrors failed",
                        )
                    } else {
                        last_err
                    });
                }

                set_voice_pack_stage(Some("extracting"));
                let staging_dir = sherpa_dir.join(format!(
                    "_staging_{}_{}",
                    comp.stage_name(),
                    stamp
                ));
                let _staging_guard = TempPathGuard(staging_dir.clone());
                extract_tar_bz2_safely(&archive_path, &staging_dir)?;

                let payload_root = unwrap_single_root_dir(&staging_dir);
                if comp == SherpaPackComponent::Runtime {
                    sync_runtime_dlls_to_bin(&payload_root);
                }
                let target_dir = sherpa_dir.join(comp.subdir_name());
                swap_extracted_dir(&payload_root, &target_dir)?;

                if !is_sherpa_component_ready(&sherpa_dir, comp) {
                    return Err(crate::i18n_error::with_detail(
                        "ORDIS_VOICE_PACK_DOWNLOAD_FAILED",
                        format!("extracted {} component failed readiness check", comp.stage_name()),
                    ));
                }
            }

            let manifest_json = serde_json::json!({
                "packVersion": 2,
                "engine": "sherpa_onnx",
                "runtimeVersion": "v2.0.3",
                "ttsModel": "kokoro-int8-multi-lang-v1_1",
                "sttModel": "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09",
                "runtimeInstalled": is_sherpa_runtime_ready(&sherpa_dir),
                "ttsInstalled": is_sherpa_tts_model_ready(&sherpa_dir),
                "sttInstalled": is_sherpa_stt_model_ready(&sherpa_dir),
                "installedAtMs": chrono::Utc::now().timestamp_millis(),
            });
            write_manifest_atomically(
                &pack_root.join(SHERPA_PACK_MANIFEST_REL_PATH),
                &serde_json::to_vec_pretty(&manifest_json).unwrap_or_default(),
            )?;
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
            set_voice_pack_stage(None);
            let msg = crate::i18n_error::with_detail("ORDIS_VOICE_PACK_DOWNLOAD_FAILED", e);
            set_voice_pack_error(Some(msg.clone()));
            Err(msg)
        }
    }
}

#[tauri::command]
pub async fn ordis_voice_pack_remove(app: tauri::AppHandle) -> Result<VoicePackStatus, String> {
    if VOICE_PACK_DOWNLOADING
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Err(crate::i18n_error::code("ORDIS_VOICE_PACK_BUSY"));
    }
    struct RemoveLockGuard;
    impl Drop for RemoveLockGuard {
        fn drop(&mut self) {
            VOICE_PACK_DOWNLOADING.store(false, Ordering::Release);
        }
    }
    let lock_guard = RemoveLockGuard;

    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| crate::i18n_error::code("APP_DATA_DIR_UNAVAILABLE"))?;
    let res_dir = app.path().resource_dir().ok();

    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock_guard;
        remove_voice_pack_dir_in(&dir)?;
        *voice_pack_error_slot()
            .lock()
            .unwrap_or_else(|p| p.into_inner()) = None;
        VOICE_PACK_PROGRESS.store(0, Ordering::Release);
        set_voice_pack_stage(None);
        drop(_guard);
        let exe = std::env::current_exe().ok();
        Ok(inspect_voice_pack_status_in_dir(
            &dir,
            exe.as_deref(),
            res_dir.as_deref(),
        ))
    })
    .await
    .map_err(|e| crate::i18n_error::with_detail("ORDIS_VOICE_PACK_REMOVE_FAILED", e.to_string()))?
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
    fn spawn(expected_epoch: u64) -> Result<Self, String> {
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
        {
            let mut slot = SAPI_CHILD.lock().unwrap_or_else(|e| e.into_inner());
            if SAPI_EPOCH.load(Ordering::SeqCst) != expected_epoch {
                drop(slot);
                kill_shared_child(&child);
                return Err("worker shut down".into());
            }
            if let Some(prev) = slot.replace(std::sync::Arc::clone(&child)) {
                drop(slot);
                kill_shared_child(&prev);
            }
        }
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
            match PersistentSapiWorker::spawn(epoch) {
                Ok(worker) => *slot = Some(worker),
                Err(err) => {
                    last_err = err;
                    if SAPI_EPOCH.load(Ordering::SeqCst) != epoch {
                        break;
                    }
                    if attempt == 0 {
                        continue;
                    }
                    break;
                }
            }
        }
        if SAPI_EPOCH.load(Ordering::SeqCst) != epoch {
            *slot = None;
            last_err = "worker shut down".into();
            break;
        }

        let Some(worker) = slot.as_mut() else {
            last_err = "worker missing".into();
            continue;
        };

        match worker.synthesize(text, sapi_rate, prefer_zh) {
            Ok(wav) => {
                if SAPI_EPOCH.load(Ordering::SeqCst) != epoch {
                    *slot = None;
                    last_err = "worker shut down".into();
                    break;
                }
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

fn resolve_kokoro_speaker_id(voice: Option<&str>, text: &str, lang: Option<&str>) -> u32 {
    if let Some(raw) = voice.map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(sid) = raw.parse::<u32>() {
            return sid.min(102);
        }
    }
    let prefer_zh = contains_cjk(text)
        || lang
            .map(str::trim)
            .is_some_and(|l| l.to_ascii_lowercase().starts_with("zh"));
    if prefer_zh { 58 } else { 0 }
}

fn map_rate_to_kokoro_length_scale(rate: f32) -> f32 {
    if !rate.is_finite() {
        return 1.0;
    }
    let clamped = rate.clamp(0.6, 1.6);
    (1.0 / clamped).clamp(0.6, 1.7)
}

fn strip_sensevoice_special_tokens(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(start) = rest.find("<|") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 2..];
        if let Some(end) = after.find("|>") {
            rest = &after[end + 2..];
        } else {
            out.push_str(&rest[start..]);
            rest = "";
            break;
        }
    }
    out.push_str(rest);
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn parse_sherpa_sensevoice_output(stdout: &str, stderr: &str) -> String {
    let mut transcripts: Vec<String> = Vec::new();
    for stream in [stdout, stderr] {
        for line in stream.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Some(json_start) = trimmed.find('{') {
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(&trimmed[json_start..]) {
                    if let Some(text) = val.get("text").and_then(|v| v.as_str()) {
                        let cleaned = strip_sensevoice_special_tokens(text);
                        if !cleaned.is_empty() {
                            transcripts.push(cleaned);
                        }
                    }
                }
            }
        }
    }
    if !transcripts.is_empty() {
        return transcripts.join(" ").trim().to_string();
    }
    String::new()
}

fn map_lang_to_sensevoice(lang: Option<&str>) -> &'static str {
    match lang
        .map(str::trim)
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "zh" | "zh-cn" | "zh-hans" => "zh",
        "en" | "en-us" | "en-gb" => "en",
        "ja" | "ja-jp" => "ja",
        "ko" | "ko-kr" => "ko",
        "yue" | "zh-hk" => "yue",
        _ => "auto",
    }
}

#[tauri::command]
pub async fn ordis_sherpa_tts_synthesize(
    text: String,
    voice: Option<String>,
    rate: Option<f32>,
    lang: Option<String>,
    app: tauri::AppHandle,
) -> Result<serde_json::Value, String> {
    let cleaned = sanitize_sapi_text(&text)?;
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| crate::i18n_error::code("APP_DATA_DIR_UNAVAILABLE"))?;
    let sid = resolve_kokoro_speaker_id(voice.as_deref(), &cleaned, lang.as_deref());
    let length_scale = map_rate_to_kokoro_length_scale(rate.unwrap_or(1.0));

    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_sherpa_tts_synthesize");
        let sherpa_dir = voice_packs_root(&dir).join("sherpa-onnx");
        if !is_sherpa_runtime_ready(&sherpa_dir) || !is_sherpa_tts_model_ready(&sherpa_dir) {
            return Err(crate::i18n_error::code("ORDIS_SHERPA_TTS_NOT_INSTALLED"));
        }

        let bin_dir = sherpa_runtime_bin_dir(&sherpa_dir);
        let tts_exe = sherpa_tts_exe_path(&sherpa_dir);
        let tts_dir = sherpa_dir.join(SHERPA_TTS_SUBDIR);
        let model_path = find_onnx_model_in_dir(&tts_dir)
            .ok_or_else(|| crate::i18n_error::code("ORDIS_SHERPA_TTS_NOT_INSTALLED"))?;
        let voices_path = tts_dir.join("voices.bin");
        let tokens_path = tts_dir.join("tokens.txt");
        let data_dir = tts_dir.join("espeak-ng-data");
        let dict_dir = tts_dir.join("dict");

        let mut lexicons: Vec<String> = Vec::new();
        for lex in ["lexicon-us-en.txt", "lexicon-zh.txt"] {
            let p = tts_dir.join(lex);
            if p.is_file() && !is_symlink_path(&p) {
                lexicons.push(p.to_string_lossy().into_owned());
            }
        }

        let seq = TOKEN_SEQ.fetch_add(1, Ordering::Relaxed);
        let out_wav = std::env::temp_dir().join(format!(
            "tennoledger-sherpa-tts-{}-{}.wav",
            std::process::id(),
            seq
        ));
        let _wav_guard = TempPathGuard(out_wav.clone());

        let mut cmd = Command::new(&tts_exe);
        cmd.current_dir(&bin_dir)
            .arg(format!("--kokoro-model={}", model_path.to_string_lossy()))
            .arg(format!("--kokoro-voices={}", voices_path.to_string_lossy()))
            .arg(format!("--kokoro-tokens={}", tokens_path.to_string_lossy()))
            .arg(format!("--sid={sid}"))
            .arg(format!("--kokoro-length-scale={length_scale:.3}"))
            .arg("--num-threads=2")
            .arg(format!("--output-filename={}", out_wav.to_string_lossy()));

        if data_dir.is_dir() && !is_symlink_path(&data_dir) {
            cmd.arg(format!("--kokoro-data-dir={}", data_dir.to_string_lossy()));
        }
        if dict_dir.is_dir() && !is_symlink_path(&dict_dir) {
            cmd.arg(format!("--kokoro-dict-dir={}", dict_dir.to_string_lossy()));
        }
        if !lexicons.is_empty() {
            cmd.arg(format!("--kokoro-lexicon={}", lexicons.join(",")));
        }

        let cli_text = if cleaned.starts_with('-') {
            format!(" {cleaned}")
        } else {
            cleaned
        };
        cmd.arg(cli_text);

        let (code, _stdout, stderr) = run_bounded_command(
            cmd,
            SHERPA_PROCESS_TIMEOUT,
            "ORDIS_SHERPA_TTS_FAILED",
        )?;
        if code != 0 {
            let detail: String = String::from_utf8_lossy(&stderr)
                .trim()
                .chars()
                .take(240)
                .collect();
            return Err(crate::i18n_error::with_detail(
                "ORDIS_SHERPA_TTS_FAILED",
                if detail.is_empty() {
                    format!("exited with status {code}")
                } else {
                    detail
                },
            ));
        }

        let wav = std::fs::read(&out_wav)
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_SHERPA_TTS_FAILED", e))?;
        let Some(sample_rate) = parse_wav_sample_rate(&wav).filter(|_| wav.len() >= 44) else {
            return Err(crate::i18n_error::with_detail(
                "ORDIS_SHERPA_TTS_FAILED",
                "generated wav output is invalid",
            ));
        };
        let audio_base64 = base64::engine::general_purpose::STANDARD.encode(&wav);
        Ok(serde_json::json!({
            "ok": true,
            "mime": "audio/wav",
            "audioBase64": audio_base64,
            "sampleRate": sample_rate,
            "provider": "sherpa_onnx_offline",
        }))
    })
    .await
    .map_err(|_| crate::i18n_error::with_detail("ORDIS_SHERPA_TTS_FAILED", "task aborted"))?
}

#[tauri::command]
pub async fn ordis_sherpa_stt_transcribe(
    audio_wav_base64: String,
    lang: Option<String>,
    app: tauri::AppHandle,
) -> Result<serde_json::Value, String> {
    let trimmed_b64 = audio_wav_base64.trim();
    if trimmed_b64.is_empty() || trimmed_b64.len() > MAX_SHERPA_WAV_BASE64_BYTES {
        return Err(crate::i18n_error::code("ORDIS_SHERPA_AUDIO_INVALID"));
    }
    let wav_bytes = base64::engine::general_purpose::STANDARD
        .decode(trimmed_b64)
        .map_err(|_| crate::i18n_error::code("ORDIS_SHERPA_AUDIO_INVALID"))?;
    if wav_bytes.len() < 44 || parse_wav_sample_rate(&wav_bytes).is_none() {
        return Err(crate::i18n_error::code("ORDIS_SHERPA_AUDIO_INVALID"));
    }

    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| crate::i18n_error::code("APP_DATA_DIR_UNAVAILABLE"))?;
    let sv_lang = map_lang_to_sensevoice(lang.as_deref());

    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("ordis_sherpa_stt_transcribe");
        let sherpa_dir = voice_packs_root(&dir).join("sherpa-onnx");
        if !is_sherpa_runtime_ready(&sherpa_dir) || !is_sherpa_stt_model_ready(&sherpa_dir) {
            return Err(crate::i18n_error::code("ORDIS_SHERPA_STT_NOT_INSTALLED"));
        }

        let bin_dir = sherpa_runtime_bin_dir(&sherpa_dir);
        let stt_exe = sherpa_stt_exe_path(&sherpa_dir);
        let stt_dir = sherpa_dir.join(SHERPA_STT_SUBDIR);
        let model_path = find_onnx_model_in_dir(&stt_dir)
            .ok_or_else(|| crate::i18n_error::code("ORDIS_SHERPA_STT_NOT_INSTALLED"))?;
        let tokens_path = stt_dir.join("tokens.txt");

        let seq = TOKEN_SEQ.fetch_add(1, Ordering::Relaxed);
        let in_wav = std::env::temp_dir().join(format!(
            "tennoledger-sherpa-stt-{}-{}.wav",
            std::process::id(),
            seq
        ));
        let _wav_guard = TempPathGuard(in_wav.clone());
        std::fs::write(&in_wav, &wav_bytes)
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_SHERPA_STT_FAILED", e))?;

        let mut cmd = Command::new(&stt_exe);
        cmd.current_dir(&bin_dir)
            .arg(format!("--tokens={}", tokens_path.to_string_lossy()))
            .arg(format!(
                "--sense-voice-model={}",
                model_path.to_string_lossy()
            ))
            .arg("--sense-voice-use-itn=1")
            .arg(format!("--sense-voice-language={sv_lang}"))
            .arg("--num-threads=2")
            .arg("--debug=0")
            .arg(&in_wav);

        let (code, stdout, stderr) = run_bounded_command(
            cmd,
            SHERPA_PROCESS_TIMEOUT,
            "ORDIS_SHERPA_STT_FAILED",
        )?;
        let stdout_str = String::from_utf8_lossy(&stdout);
        let stderr_str = String::from_utf8_lossy(&stderr);
        if code != 0 {
            let detail: String = stderr_str.trim().chars().take(240).collect();
            return Err(crate::i18n_error::with_detail(
                "ORDIS_SHERPA_STT_FAILED",
                if detail.is_empty() {
                    format!("exited with status {code}")
                } else {
                    detail
                },
            ));
        }

        let transcript = parse_sherpa_sensevoice_output(&stdout_str, &stderr_str);
        Ok(serde_json::json!({
            "ok": true,
            "text": transcript,
            "provider": "sherpa_onnx_offline",
        }))
    })
    .await
    .map_err(|_| crate::i18n_error::with_detail("ORDIS_SHERPA_STT_FAILED", "task aborted"))?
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

    #[test]
    fn sherpa_pack_manifest_mirror_resolution_and_allowlist() {
        for comp in [
            SherpaPackComponent::Runtime,
            SherpaPackComponent::TtsKokoro,
            SherpaPackComponent::SttSenseVoice,
        ] {
            let cn_urls = comp.candidate_urls(Some("cn_mirror"));
            assert_eq!(cn_urls.len(), 2);
            assert!(cn_urls[0].starts_with("https://gh-proxy.com/"));
            assert!(cn_urls[1].starts_with("https://github.com/"));
            for u in &cn_urls {
                let parsed = reqwest::Url::parse(u).unwrap();
                assert!(is_allowed_voice_pack_url(&parsed), "not allowlisted: {u}");
            }

            let gh_urls = comp.candidate_urls(Some("github"));
            assert_eq!(gh_urls.len(), 1);
            assert!(gh_urls[0].starts_with("https://github.com/"));
            assert_eq!(comp.sha256().len(), 64);
        }

        assert_eq!(
            resolve_sherpa_components(Some("tts")),
            vec![SherpaPackComponent::Runtime, SherpaPackComponent::TtsKokoro]
        );
        assert_eq!(
            resolve_sherpa_components(Some("stt")),
            vec![
                SherpaPackComponent::Runtime,
                SherpaPackComponent::SttSenseVoice
            ]
        );
        assert_eq!(
            resolve_sherpa_components(None),
            vec![
                SherpaPackComponent::Runtime,
                SherpaPackComponent::TtsKokoro,
                SherpaPackComponent::SttSenseVoice
            ]
        );
    }

    #[test]
    fn tar_entry_path_validation_blocks_traversal_and_absolute_paths() {
        assert!(validate_tar_entry_path("kokoro-int8-multi-lang-v1_1/model.int8.onnx").is_ok());
        assert!(validate_tar_entry_path("runtime/bin/sherpa-onnx-offline-tts.exe").is_ok());
        for bad in [
            "",
            "../escape.dll",
            "a/../../escape.dll",
            "/etc/passwd",
            "\\Windows\\System32\\cmd.exe",
            "C:\\Windows\\evil.dll",
            "a/b\0c",
        ] {
            assert!(validate_tar_entry_path(bad).is_err(), "expected error for {bad:?}");
        }
    }

    #[test]
    fn sherpa_sensevoice_output_parser_extracts_text_and_strips_special_tokens() {
        let stderr = r#"
Creating recognizer ...
Started
Done!
test.wav
{"lang": "<|zh|>", "emotion": "<|NEUTRAL|>", "event": "<|Speech|>", "text": "<|zh|><|NEUTRAL|><|Speech|><|withitn|>帮我查一下 Wisp Prime 价格", "timestamps": [0.1, 0.2]}
----
"#;
        assert_eq!(
            parse_sherpa_sensevoice_output("", stderr),
            "帮我查一下 Wisp Prime 价格"
        );
        assert_eq!(
            strip_sensevoice_special_tokens("<|en|><|HAPPY|>Check Void Fissures"),
            "Check Void Fissures"
        );
        assert_eq!(map_lang_to_sensevoice(Some("zh-CN")), "zh");
        assert_eq!(map_lang_to_sensevoice(Some("en-US")), "en");
        assert_eq!(map_lang_to_sensevoice(Some("auto")), "auto");
        assert_eq!(map_lang_to_sensevoice(None), "auto");
    }

    #[test]
    fn kokoro_speaker_and_rate_mapping_selects_chinese_and_english_voices() {
        assert_eq!(resolve_kokoro_speaker_id(None, "指挥官，你好", None), 58);
        assert_eq!(resolve_kokoro_speaker_id(None, "Hello Operator", Some("en")), 0);
        assert_eq!(resolve_kokoro_speaker_id(Some("3"), "指挥官", None), 3);
        assert_eq!(resolve_kokoro_speaker_id(Some("999"), "Hello", None), 102);
        assert!((map_rate_to_kokoro_length_scale(1.0) - 1.0).abs() < 1e-4);
        assert!(map_rate_to_kokoro_length_scale(1.5) < 0.75);
        assert!(map_rate_to_kokoro_length_scale(f32::NAN) == 1.0);
    }

    #[test]
    fn inspect_voice_pack_status_detects_sherpa_runtime_tts_and_stt_components() {
        let temp_dir = std::env::temp_dir().join(format!(
            "tl-sherpa-status-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        let _guard = TempPathGuard(temp_dir.clone());
        let sherpa_dir = voice_packs_root(&temp_dir).join("sherpa-onnx");
        let bin_dir = sherpa_runtime_bin_dir(&sherpa_dir);
        let tts_dir = sherpa_dir.join(SHERPA_TTS_SUBDIR);
        let stt_dir = sherpa_dir.join(SHERPA_STT_SUBDIR);
        std::fs::create_dir_all(&bin_dir).unwrap();
        std::fs::create_dir_all(&tts_dir).unwrap();
        std::fs::create_dir_all(&stt_dir).unwrap();

        std::fs::write(sherpa_tts_exe_path(&sherpa_dir), b"exe").unwrap();
        std::fs::write(sherpa_stt_exe_path(&sherpa_dir), b"exe").unwrap();
        std::fs::write(tts_dir.join("model.int8.onnx"), vec![1u8; 1024 * 1024 + 16]).unwrap();
        std::fs::write(tts_dir.join("voices.bin"), b"voices").unwrap();
        std::fs::write(tts_dir.join("tokens.txt"), b"a 0\n").unwrap();
        std::fs::write(stt_dir.join("model.int8.onnx"), vec![2u8; 1024 * 1024 + 16]).unwrap();
        std::fs::write(stt_dir.join("tokens.txt"), b"b 1\n").unwrap();

        let status = inspect_voice_pack_status_in_dir(&temp_dir, None, None);
        assert!(status.installed);
        assert_eq!(status.engine_kind, "sherpa_onnx");
        assert!(status.runtime_installed);
        assert!(status.tts_installed);
        assert!(status.stt_installed);
        assert!(status.total_bytes >= 2 * 1024 * 1024);
    }

    #[test]
    fn write_manifest_atomically_and_remove_voice_pack_work_cleanly() {
        let temp_dir = std::env::temp_dir().join(format!(
            "tl-sherpa-manifest-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        let _guard = TempPathGuard(temp_dir.clone());
        let manifest_path = voice_packs_root(&temp_dir).join(SHERPA_PACK_MANIFEST_REL_PATH);
        write_manifest_atomically(&manifest_path, br#"{"packVersion":2}"#).unwrap();
        assert_eq!(std::fs::read(&manifest_path).unwrap(), br#"{"packVersion":2}"#);
        remove_voice_pack_dir_in(&temp_dir).unwrap();
        assert!(!voice_packs_root(&temp_dir).join("sherpa-onnx").exists());
    }

    #[test]
    fn r2_rs_net_04_voice_pack_blocks_ipv6_ssrf_special_ipv4_and_bad_proxy_ip() {
        for raw in [
            "64:ff9b::169.254.169.254",
            "64:ff9b::127.0.0.1",
            "64:ff9b::10.0.0.1",
            "64:ff9b:1::10.0.0.1",
            "::ffff:0:169.254.169.254",
            "::ffff:0:127.0.0.1",
            "fec0::1",
            "2002:a9fe:a9fe::1",
            "2002:7f00:0001::1",
            "2001:0000:4136:e378:8000:63bf:3fff:fdd2",
            "100::1",
            "2001:db8::1",
            "192.0.0.1",
            "192.0.2.1",
            "192.88.99.1",
            "198.51.100.1",
            "203.0.113.1",
        ] {
            let ip: IpAddr = raw.parse().unwrap();
            assert!(is_disallowed_remote_ip(ip), "must block {raw}");
        }

        use reqwest::dns::Resolve as _;
        use std::str::FromStr as _;
        let mut proxy_hosts = HashSet::new();
        proxy_hosts.insert("proxy.local".to_string());
        let bad_proxy_resolver = PinnedVoicePackDnsResolver::with_lookup(
            |_| Ok(vec!["169.254.169.254:0".parse().unwrap()]),
            proxy_hosts,
        );
        let name = reqwest::dns::Name::from_str("proxy.local").unwrap();
        assert!(tauri::async_runtime::handle()
            .block_on(bad_proxy_resolver.resolve(name))
            .is_err());
    }

    #[test]
    fn r2_rs_net_26_and_29_bounded_stderr_utf8_and_tar_verbose_listing_and_pipe_truncation() {
        // R2-RS-NET-26: oversized line with multi-byte UTF-8 straddling byte 512 must not split or emit U+FFFD.
        let raw = format!("{}错误详情\nsecond line\n", "A".repeat(511));
        let mut cursor = BufReader::new(std::io::Cursor::new(raw.as_bytes()));
        let first = read_bounded_stderr_line(&mut cursor, 512).unwrap().unwrap();
        let second = read_bounded_stderr_line(&mut cursor, 512).unwrap().unwrap();
        let eof = read_bounded_stderr_line(&mut cursor, 512).unwrap();
        assert!(!first.contains('\u{FFFD}'), "corrupted utf8: {first:?}");
        assert_eq!(second, "second line");
        assert!(eof.is_none());

        // R2-RS-NET-29: verbose tar listing rejects symlinks/hardlinks and accepts regular/dir entries with non-UTF-8 bsdtar dates.
        let valid_bsdtar = b"-rw-r--r--  0 0 0 2 \xd2\xbb\xd4\xc2 01 1970 sub/model.onnx\r\ndrw-r--r--  0 0 0 0 \xd2\xbb\xd4\xc2 01 1970 sub/\r\n";
        assert_eq!(validate_tar_verbose_listing(valid_bsdtar).unwrap(), 2);

        let symlink_bsdtar = b"-rw-r--r--  0 0 0 2 Jan 01 1970 sub/a.txt\r\nlrw-r--r--  0 0 0 0 Jan 01 1970 sub/link -> ../../outside\r\n";
        assert!(validate_tar_verbose_listing(symlink_bsdtar).is_err());

        let hardlink_bsdtar = b"hrw-r--r--  0 0 0 0 Jan 01 1970 sub/hlink link to ../../outside\r\n";
        assert!(validate_tar_verbose_listing(hardlink_bsdtar).is_err());

        let (data, truncated) = read_pipe_bounded(std::io::Cursor::new(vec![b'x'; 20]), 10);
        assert_eq!(data.len(), 10);
        assert!(truncated);
        let (data_ok, not_truncated) = read_pipe_bounded(std::io::Cursor::new(vec![b'x'; 10]), 10);
        assert_eq!(data_ok.len(), 10);
        assert!(!not_truncated);
    }
}
