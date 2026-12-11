//! CORS-free outbound HTTP proxy (async request + async SSE streaming with true cancellation)
//! and current-user DPAPI multi-profile API-key vault for the built-in AI assistant.
//! Decrypted API keys never return to the webview; JS references them via sentinel tokens.
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use sha2::Digest as _;
use std::cmp::Reverse;
use std::collections::{BTreeMap, BinaryHeap, HashMap, HashSet};
use std::future::Future;
use std::io::Write;
use std::net::{IpAddr, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::task::{Context, Poll, Waker};
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tauri::Manager;

#[path = "net_guard.rs"]
pub(crate) mod net_guard;
#[path = "redact.rs"]
pub(crate) mod redact;

pub const MCP_PROFILE_PREFIX: &str = "mcp_";
const MCP_SECRET_FILE_NAME: &str = "mcp-secrets.dpapi";

pub const SAVED_KEY_SENTINEL: &str = "__TENNO_SAVED_KEY__";
pub const SAVED_KEY_PREFIX: &str = "__TENNO_SAVED_KEY:";
pub const SAVED_KEY_SUFFIX: &str = "__";
const LEGACY_PROFILE_ID: &str = "__legacy__";

const SECRET_MAGIC_V1: &[u8; 5] = b"TLAI1";
const SECRET_MAGIC_V2: &[u8; 5] = b"TLAI2";
const SECRET_FILE_NAME: &str = "assistant-secret.dpapi";
const MAX_KEY_BYTES: usize = 8192;
const MAX_PROFILE_ID_LEN: usize = 48;
const MAX_PROFILES: usize = 64;
const MAX_VAULT_FILE_BYTES: usize = 512 * 1024;
const MAX_URL_BYTES: usize = 8192;
const MAX_REQUEST_ID_LEN: usize = 128;
const MAX_BODY_BYTES: usize = 8 * 1024 * 1024;
const MAX_RESPONSE_BYTES: usize = 12 * 1024 * 1024;
const MAX_STREAM_BYTES: usize = 16 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS: u64 = 90_000;
const MIN_TIMEOUT_MS: u64 = 5_000;
const MAX_TIMEOUT_MS: u64 = 180_000;
const POOL_IDLE_TIMEOUT_SECS: u64 = 20;
const TCP_KEEPALIVE_SECS: u64 = 15;
const LOOPBACK_PROXY_PROBE_TIMEOUT_MS: u64 = 80;
const LOOPBACK_PROXY_PROBE_TTL: Duration = Duration::from_secs(3);
const MAX_PROBE_CACHE_ENTRIES: usize = 32;
const STREAM_CONNECT_TIMEOUT_SECS: u64 = 30;
const MAX_STREAM_WALL_TIMEOUT: Duration = Duration::from_secs(600);
const CANCEL_TOMBSTONE_TTL: Duration = Duration::from_secs(60);
const MAX_CANCEL_TOMBSTONES: usize = 512;
const MAX_CLIENT_CACHE_ENTRIES: usize = 8;
const MAX_ERROR_CHAIN_DEPTH: usize = 6;
const MAX_ERROR_DETAIL_CHARS: usize = 600;

static TEMP_SEQ: AtomicU64 = AtomicU64::new(1);
static INFLIGHT_GEN: AtomicU64 = AtomicU64::new(1);
static VAULT_LOCK: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct SavedKeyRecordV1 {
    key: String,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct SavedKeyVaultV2 {
    entries: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    origins: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantHttpRequest {
    pub url: String,
    pub method: String,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub body_base64: Option<String>,
    #[serde(default)]
    pub timeout_ms: Option<u64>,
    #[serde(default)]
    pub proxy_mode: Option<String>,
    #[serde(default)]
    pub proxy_url: Option<String>,
    #[serde(default)]
    pub allow_private_network: Option<bool>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
enum ProxyMode {
    #[default]
    Auto,
    Direct,
    Custom,
    Env,
}

impl ProxyMode {
    fn parse(raw: Option<&str>) -> Result<Self, String> {
        let Some(raw) = raw else {
            return Ok(Self::Auto);
        };
        match raw.trim().to_ascii_lowercase().as_str() {
            "" | "auto" => Ok(Self::Auto),
            "direct" => Ok(Self::Direct),
            "custom" => Ok(Self::Custom),
            "env" => Ok(Self::Env),
            _ => Err(crate::i18n_error::with_detail(
                "AI_CLIENT_INIT_FAILED",
                "invalid proxyMode: expected auto, direct, custom, or env",
            )),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct RequestNetworkOptions {
    proxy_mode: ProxyMode,
    proxy_url: Option<String>,
    allow_private_network: bool,
    lan_only_dns: bool,
    allow_private_proxy: bool,
}

impl Default for RequestNetworkOptions {
    fn default() -> Self {
        Self {
            proxy_mode: ProxyMode::Auto,
            proxy_url: None,
            allow_private_network: false,
            lan_only_dns: false,
            allow_private_proxy: true,
        }
    }
}

fn validate_custom_proxy_url(raw: &str, allow_private_network: bool) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > MAX_URL_BYTES
        || trimmed.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err(crate::i18n_error::with_detail(
            "AI_CLIENT_INIT_FAILED",
            "invalid proxyUrl: expected http://, https://, socks5://, or socks5h://",
        ));
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| {
        crate::i18n_error::with_detail(
            "AI_CLIENT_INIT_FAILED",
            "invalid proxyUrl: expected http://, https://, socks5://, or socks5h://",
        )
    })?;
    if !matches!(parsed.scheme(), "http" | "https" | "socks5" | "socks5h")
        || parsed.host_str().is_none_or(str::is_empty)
    {
        return Err(crate::i18n_error::with_detail(
            "AI_CLIENT_INIT_FAILED",
            "invalid proxyUrl: expected http://, https://, socks5://, or socks5h://",
        ));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(crate::i18n_error::with_detail(
            "AI_CLIENT_INIT_FAILED",
            "proxyUrl must not contain embedded credentials",
        ));
    }
    if let Some(host) = parsed.host_str() {
        if net_guard::is_always_blocked_hostname(host)
            || net_guard::is_wildcard_ip_rebind_hostname(host)
        {
            return Err(crate::i18n_error::with_detail(
                "AI_CLIENT_INIT_FAILED",
                "blocked proxyUrl target address",
            ));
        }
        if let Some(ip) = parse_literal_ip(host) {
            if !net_guard::is_allowed_proxy_ip(ip, allow_private_network) {
                return Err(crate::i18n_error::with_detail(
                    "AI_CLIENT_INIT_FAILED",
                    "blocked proxyUrl target address",
                ));
            }
        } else if !allow_private_network && net_guard::is_private_lan_hostname(host) {
            return Err(crate::i18n_error::with_detail(
                "AI_CLIENT_INIT_FAILED",
                "blocked proxyUrl target address",
            ));
        }
    }
    Ok(trimmed.to_string())
}

impl RequestNetworkOptions {
    fn from_request(request: &AssistantHttpRequest) -> Result<Self, String> {
        let allow_private_network = request.allow_private_network.unwrap_or(false);
        let lan_only_dns = allow_private_network
            && reqwest::Url::parse(request.url.trim())
                .ok()
                .is_some_and(|u| u.scheme() == "http" && !is_loopback_host(&u));
        let raw_proxy_mode = ProxyMode::parse(request.proxy_mode.as_deref())?;
        let validated_custom_proxy = if raw_proxy_mode == ProxyMode::Custom {
            Some(validate_custom_proxy_url(
                request.proxy_url.as_deref().unwrap_or(""),
                allow_private_network,
            )?)
        } else {
            None
        };
        let (proxy_mode, proxy_url) = if lan_only_dns {
            (ProxyMode::Direct, None)
        } else {
            (raw_proxy_mode, validated_custom_proxy)
        };
        let allow_private_proxy = proxy_mode != ProxyMode::Custom || allow_private_network;
        Ok(Self {
            proxy_mode,
            proxy_url,
            allow_private_network,
            lan_only_dns,
            allow_private_proxy,
        })
    }

    fn enforce_public_network(&mut self) -> Result<(), String> {
        self.allow_private_network = false;
        self.lan_only_dns = false;
        if self.proxy_mode == ProxyMode::Custom {
            self.allow_private_proxy = false;
            if let Some(ref proxy_url) = self.proxy_url {
                validate_custom_proxy_url(proxy_url, false)?;
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantHttpResponse {
    pub status: u16,
    pub headers: BTreeMap<String, String>,
    pub body: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "event", rename_all = "camelCase")]
pub enum AssistantStreamEvent {
    Headers {
        status: u16,
        headers: BTreeMap<String, String>,
    },
    Chunk {
        #[serde(rename = "dataBase64")]
        data_base64: String,
    },
    End,
    Error {
        message: String,
    },
}

type InflightEntry = (u64, tauri::async_runtime::JoinHandle<()>);

#[derive(Default)]
struct InflightRegistry {
    active: HashMap<String, InflightEntry>,
    early_cancelled: HashMap<String, std::time::Instant>,
}

impl InflightRegistry {
    fn prune_tombstones(&mut self, now: std::time::Instant) {
        self.early_cancelled
            .retain(|_, ts| now.saturating_duration_since(*ts) < CANCEL_TOMBSTONE_TTL);
        while self.early_cancelled.len() >= MAX_CANCEL_TOMBSTONES {
            if let Some(oldest_key) = self
                .early_cancelled
                .iter()
                .min_by_key(|(_, ts)| *ts)
                .map(|(k, _)| k.clone())
            {
                self.early_cancelled.remove(&oldest_key);
            } else {
                break;
            }
        }
    }
}

struct LoopbackProbeCache {
    entries: Mutex<HashMap<String, (bool, Instant)>>,
}

impl Default for LoopbackProbeCache {
    fn default() -> Self {
        Self {
            entries: Mutex::new(HashMap::new()),
        }
    }
}

impl LoopbackProbeCache {
    fn get_or_probe_with<F>(&self, url: &str, now: Instant, ttl: Duration, probe: F) -> bool
    where
        F: FnOnce(&str) -> bool,
    {
        {
            let guard = self
                .entries
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if let Some(&(reachable, ts)) = guard.get(url) {
                if now.saturating_duration_since(ts) < ttl {
                    return reachable;
                }
            }
        }
        let reachable = probe(url);
        let mut guard = self
            .entries
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        guard.retain(|_, (_, ts)| now.saturating_duration_since(*ts) < ttl);
        if guard.len() >= MAX_PROBE_CACHE_ENTRIES && !guard.contains_key(url) {
            if let Some(oldest_key) = guard
                .iter()
                .min_by_key(|(_, (_, ts))| *ts)
                .map(|(k, _)| k.clone())
            {
                guard.remove(&oldest_key);
            }
        }
        guard.insert(url.to_string(), (reachable, now));
        reachable
    }

    fn probe_loopback(&self, url: &str, timeout: Duration) -> bool {
        self.get_or_probe_with(url, Instant::now(), LOOPBACK_PROXY_PROBE_TTL, |target| {
            is_loopback_proxy_url_reachable(target, timeout)
        })
    }
}

struct ClientBuildSlot {
    done: Mutex<Option<Result<reqwest::Client, String>>>,
    ready: Condvar,
}

impl ClientBuildSlot {
    fn new() -> Self {
        Self {
            done: Mutex::new(None),
            ready: Condvar::new(),
        }
    }

    fn wait(&self) -> Result<reqwest::Client, String> {
        let mut guard = self
            .done
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        loop {
            if let Some(ref res) = *guard {
                return res.clone();
            }
            guard = self
                .ready
                .wait(guard)
                .unwrap_or_else(|poisoned| poisoned.into_inner());
        }
    }

    fn complete(&self, res: Result<reqwest::Client, String>) {
        let mut guard = self
            .done
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if guard.is_none() {
            *guard = Some(res);
            self.ready.notify_all();
        }
    }
}

struct ProxyClientPool {
    client_cache: Mutex<Vec<(String, reqwest::Client)>>,
    in_flight_builds: Mutex<HashMap<String, Arc<ClientBuildSlot>>>,
    probe_cache: LoopbackProbeCache,
}

impl ProxyClientPool {
    fn new(initial: Option<(String, reqwest::Client)>) -> Self {
        let mut cache = Vec::with_capacity(MAX_CLIENT_CACHE_ENTRIES);
        if let Some(entry) = initial {
            cache.push(entry);
        }
        Self {
            client_cache: Mutex::new(cache),
            in_flight_builds: Mutex::new(HashMap::new()),
            probe_cache: LoopbackProbeCache::default(),
        }
    }

    fn lookup_lru(&self, sig: &str) -> Option<reqwest::Client> {
        let mut guard = self
            .client_cache
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let pos = guard.iter().position(|(key, _)| key == sig)?;
        let entry = guard.remove(pos);
        let client = entry.1.clone();
        guard.push(entry);
        Some(client)
    }

    fn insert_lru(&self, sig: String, client: reqwest::Client) -> reqwest::Client {
        let mut guard = self
            .client_cache
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(pos) = guard.iter().position(|(key, _)| key == &sig) {
            let entry = guard.remove(pos);
            let existing = entry.1.clone();
            guard.push(entry);
            return existing;
        }
        if guard.len() >= MAX_CLIENT_CACHE_ENTRIES {
            guard.remove(0);
        }
        guard.push((sig, client.clone()));
        client
    }

    fn get_or_build_with<B>(&self, sig: String, build: B) -> Result<reqwest::Client, String>
    where
        B: FnOnce() -> Result<reqwest::Client, String>,
    {
        if let Some(existing) = self.lookup_lru(&sig) {
            return Ok(existing);
        }

        let slot = {
            let mut inflight = self
                .in_flight_builds
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if let Some(existing_slot) = inflight.get(&sig) {
                let wait_slot = Arc::clone(existing_slot);
                drop(inflight);
                return wait_slot.wait();
            }
            if let Some(existing) = self.lookup_lru(&sig) {
                return Ok(existing);
            }
            let new_slot = Arc::new(ClientBuildSlot::new());
            inflight.insert(sig.clone(), Arc::clone(&new_slot));
            new_slot
        };

        struct BuildSlotGuard<'a> {
            pool: &'a ProxyClientPool,
            sig: String,
            slot: Arc<ClientBuildSlot>,
            completed: bool,
        }

        impl Drop for BuildSlotGuard<'_> {
            fn drop(&mut self) {
                if !self.completed {
                    let mut inflight = self
                        .pool
                        .in_flight_builds
                        .lock()
                        .unwrap_or_else(|poisoned| poisoned.into_inner());
                    inflight.remove(&self.sig);
                    drop(inflight);
                    self.slot.complete(Err(crate::i18n_error::code("AI_TASK_ABORTED")));
                }
            }
        }

        let mut guard = BuildSlotGuard {
            pool: self,
            sig: sig.clone(),
            slot: Arc::clone(&slot),
            completed: false,
        };

        let result = build().map(|client| self.insert_lru(sig, client));
        {
            let mut inflight = self
                .in_flight_builds
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            inflight.remove(&guard.sig);
        }
        guard.completed = true;
        slot.complete(result.clone());
        result
    }

    #[cfg(test)]
    fn client_for_options(&self, options: &RequestNetworkOptions) -> Result<reqwest::Client, String> {
        self.client_for_options_with_proxy_flag(options)
            .map(|(client, _)| client)
    }

    fn client_for_options_with_proxy_flag(
        &self,
        options: &RequestNetworkOptions,
    ) -> Result<(reqwest::Client, bool), String> {
        let (current_sig, plan) =
            build_client_and_signature_for_options_with_cache(options, &self.probe_cache);
        let uses_proxy = plan.http.is_some() || plan.https.is_some() || plan.all.is_some();
        let allow_private_network = options.allow_private_network;
        let lan_only_dns = options.lan_only_dns;
        let allow_private_proxy = options.allow_private_proxy;
        let client = self.get_or_build_with(current_sig, move || {
            build_assistant_http_client_from_plan(
                allow_private_network,
                lan_only_dns,
                allow_private_proxy,
                &plan,
            )
        })?;
        Ok((client, uses_proxy))
    }
}

pub struct AssistantProxyState {
    client_pool: Arc<ProxyClientPool>,
    inflight: Arc<Mutex<InflightRegistry>>,
}

struct TimerSlot {
    fired: AtomicBool,
    cancelled: AtomicBool,
    waker: Mutex<Option<Waker>>,
}

#[derive(Default)]
struct TimerWheelState {
    next_id: u64,
    heap: BinaryHeap<Reverse<(Instant, u64)>>,
    entries: HashMap<u64, Arc<TimerSlot>>,
}

struct TimerWheel {
    state: Mutex<TimerWheelState>,
    condvar: Condvar,
}

impl TimerWheel {
    fn global() -> &'static Arc<TimerWheel> {
        static WHEEL: OnceLock<Arc<TimerWheel>> = OnceLock::new();
        WHEEL.get_or_init(|| {
            let wheel = Arc::new(TimerWheel {
                state: Mutex::new(TimerWheelState::default()),
                condvar: Condvar::new(),
            });
            let worker_wheel = Arc::clone(&wheel);
            let _ = std::thread::Builder::new()
                .name("tennoledger-async-timer".into())
                .spawn(move || worker_wheel.run_loop());
            wheel
        })
    }

    fn run_loop(&self) {
        let mut to_wake: Vec<Waker> = Vec::new();
        loop {
            to_wake.clear();
            let mut guard = self
                .state
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            loop {
                let now = Instant::now();
                while let Some(&Reverse((deadline, id))) = guard.heap.peek() {
                    if !guard.entries.contains_key(&id) {
                        guard.heap.pop();
                        continue;
                    }
                    if deadline <= now {
                        guard.heap.pop();
                        if let Some(slot) = guard.entries.remove(&id) {
                            slot.fired.store(true, Ordering::Release);
                            if !slot.cancelled.load(Ordering::Acquire) {
                                if let Some(waker) = slot
                                    .waker
                                    .lock()
                                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                                    .take()
                                {
                                    to_wake.push(waker);
                                }
                            }
                        }
                    } else {
                        break;
                    }
                }
                if !to_wake.is_empty() {
                    break;
                }
                match guard.heap.peek() {
                    Some(&Reverse((next_deadline, _))) => {
                        let wait = next_deadline.saturating_duration_since(Instant::now());
                        if !wait.is_zero() {
                            let (next_guard, _) = self
                                .condvar
                                .wait_timeout(guard, wait)
                                .unwrap_or_else(|poisoned| poisoned.into_inner());
                            guard = next_guard;
                        }
                    }
                    None => {
                        guard = self
                            .condvar
                            .wait(guard)
                            .unwrap_or_else(|poisoned| poisoned.into_inner());
                    }
                }
            }
            drop(guard);
            for waker in to_wake.drain(..) {
                waker.wake();
            }
        }
    }

    fn register(&self, deadline: Instant, waker: Waker) -> (u64, Arc<TimerSlot>) {
        let slot = Arc::new(TimerSlot {
            fired: AtomicBool::new(false),
            cancelled: AtomicBool::new(false),
            waker: Mutex::new(Some(waker)),
        });
        let mut guard = self
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        guard.next_id = guard.next_id.wrapping_add(1);
        let id = guard.next_id;
        let prev_earliest = guard.heap.peek().map(|Reverse((ts, _))| *ts);
        guard.entries.insert(id, Arc::clone(&slot));
        guard.heap.push(Reverse((deadline, id)));
        if prev_earliest.is_none_or(|prev| deadline < prev) {
            self.condvar.notify_one();
        }
        (id, slot)
    }

    fn cancel(&self, id: u64, slot: &TimerSlot) {
        slot.cancelled.store(true, Ordering::Release);
        *slot
            .waker
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = None;
        let mut guard = self
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        guard.entries.remove(&id);
        if guard.heap.len() > 256 && guard.heap.len() > guard.entries.len().saturating_mul(2) + 64 {
            let entries = &guard.entries;
            let live: BinaryHeap<Reverse<(Instant, u64)>> = guard
                .heap
                .iter()
                .copied()
                .filter(|Reverse((_, entry_id))| entries.contains_key(entry_id))
                .collect();
            guard.heap = live;
        }
    }
}

struct TimeoutFuture<F> {
    fut: Pin<Box<F>>,
    deadline: Instant,
    timer: Option<(u64, Arc<TimerSlot>)>,
}

impl<F> TimeoutFuture<F> {
    fn cancel_timer(&mut self) {
        if let Some((id, slot)) = self.timer.take() {
            TimerWheel::global().cancel(id, &slot);
        }
    }
}

impl<F> Drop for TimeoutFuture<F> {
    fn drop(&mut self) {
        self.cancel_timer();
    }
}

impl<F: Future> Future for TimeoutFuture<F> {
    type Output = Result<F::Output, ()>;

    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        if let Poll::Ready(val) = self.fut.as_mut().poll(cx) {
            self.cancel_timer();
            return Poll::Ready(Ok(val));
        }
        if Instant::now() >= self.deadline {
            self.cancel_timer();
            return Poll::Ready(Err(()));
        }
        if let Some((_, ref slot)) = self.timer {
            if slot.fired.load(Ordering::Acquire) {
                self.cancel_timer();
                return Poll::Ready(Err(()));
            }
            *slot
                .waker
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(cx.waker().clone());
            if slot.fired.load(Ordering::Acquire) {
                self.cancel_timer();
                return Poll::Ready(Err(()));
            }
        } else {
            let registered = TimerWheel::global().register(self.deadline, cx.waker().clone());
            self.timer = Some(registered);
        }
        Poll::Pending
    }
}

fn async_timeout<F: Future>(duration: Duration, fut: F) -> TimeoutFuture<F> {
    TimeoutFuture {
        fut: Box::pin(fut),
        deadline: Instant::now() + duration,
        timer: None,
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct WindowsInternetProxySettings {
    pub(crate) proxy_enable: bool,
    pub(crate) proxy_server: Option<String>,
    pub(crate) proxy_override: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct ParsedPerProtocolProxy {
    http: Option<String>,
    https: Option<String>,
    socks: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum WindowsProxyServer {
    Single(String),
    PerProtocol(ParsedPerProtocolProxy),
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct ResolvedProxyPlan {
    pub(crate) http: Option<String>,
    pub(crate) https: Option<String>,
    pub(crate) all: Option<String>,
    pub(crate) no_proxy: Option<String>,
}

#[cfg(windows)]
fn read_hkcu_reg_sz(
    subkey: windows::core::PCWSTR,
    value_name: windows::core::PCWSTR,
) -> Option<String> {
    use windows::Win32::System::Registry::{
        RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_EXPAND_SZ, RRF_RT_REG_SZ,
    };
    let flags = RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ;
    let mut bytes: u32 = 0;
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            subkey,
            value_name,
            flags,
            None,
            None,
            Some(&mut bytes),
        )
    };
    if status.0 != 0 || bytes == 0 || bytes > 65_536 {
        return None;
    }
    let u16_len = (bytes as usize).div_ceil(2);
    let mut buffer = vec![0u16; u16_len];
    let mut read_bytes = (buffer.len() * 2) as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            subkey,
            value_name,
            flags,
            None,
            Some(buffer.as_mut_ptr().cast()),
            Some(&mut read_bytes),
        )
    };
    if status.0 != 0 {
        return None;
    }
    let valid_u16 = (read_bytes as usize / 2).min(buffer.len());
    let slice = &buffer[..valid_u16];
    let nul_pos = slice.iter().position(|&c| c == 0).unwrap_or(slice.len());
    let text = String::from_utf16_lossy(&slice[..nul_pos]).trim().to_string();
    if text.is_empty() {
        None
    } else {
        Some(text)
    }
}

#[cfg(windows)]
fn read_windows_internet_proxy_settings() -> WindowsInternetProxySettings {
    use windows::core::w;
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};

    let subkey = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings");
    let mut enabled: u32 = 0;
    let mut bytes = std::mem::size_of::<u32>() as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            subkey,
            w!("ProxyEnable"),
            RRF_RT_REG_DWORD,
            None,
            Some((&mut enabled as *mut u32).cast()),
            Some(&mut bytes),
        )
    };
    let proxy_enable = status.0 == 0 && enabled != 0;
    let proxy_server = read_hkcu_reg_sz(subkey, w!("ProxyServer"));
    let proxy_override = read_hkcu_reg_sz(subkey, w!("ProxyOverride"));
    WindowsInternetProxySettings {
        proxy_enable,
        proxy_server,
        proxy_override,
    }
}

#[cfg(not(windows))]
fn read_windows_internet_proxy_settings() -> WindowsInternetProxySettings {
    WindowsInternetProxySettings::default()
}

fn split_scheme_proxy_pair(token: &str) -> Option<(&str, &str)> {
    let (scheme, value) = token.split_once('=')?;
    let scheme = scheme.trim();
    let value = value.trim();
    if scheme.is_empty()
        || value.is_empty()
        || !scheme.bytes().all(|b| b.is_ascii_alphanumeric())
    {
        return None;
    }
    Some((scheme, value))
}

fn normalize_proxy_url_with_default_scheme(raw: &str, default_scheme: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control()) {
        return None;
    }
    let candidate = if let Some(rest) = trimmed
        .strip_prefix("socks://")
        .or_else(|| trimmed.strip_prefix("SOCKS://"))
    {
        format!("socks5h://{rest}")
    } else if trimmed.contains("://") {
        trimmed.to_string()
    } else {
        format!("{default_scheme}://{trimmed}")
    };
    let parsed = reqwest::Url::parse(&candidate).ok()?;
    if !matches!(parsed.scheme(), "http" | "https" | "socks5" | "socks5h") {
        return None;
    }
    if parsed.host_str().is_none_or(str::is_empty) {
        return None;
    }
    Some(candidate)
}

fn normalize_http_proxy_url(raw: &str) -> Option<String> {
    normalize_proxy_url_with_default_scheme(raw, "http")
}

fn normalize_socks_proxy_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control()) {
        return None;
    }
    let candidate = if let Some(rest) = trimmed
        .strip_prefix("socks://")
        .or_else(|| trimmed.strip_prefix("SOCKS://"))
    {
        format!("socks5h://{rest}")
    } else if trimmed.contains("://") {
        trimmed.to_string()
    } else {
        format!("socks5h://{trimmed}")
    };
    let parsed = reqwest::Url::parse(&candidate).ok()?;
    if !matches!(parsed.scheme(), "socks5" | "socks5h") {
        return None;
    }
    if parsed.host_str().is_none_or(str::is_empty) {
        return None;
    }
    Some(candidate)
}

fn parse_windows_per_protocol_proxy(raw: &str) -> Option<ParsedPerProtocolProxy> {
    let mut has_protocol_pair = false;
    let mut out = ParsedPerProtocolProxy::default();
    for token in raw.split(|c: char| c == ';' || c.is_whitespace()) {
        let trimmed = token.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some((scheme, value)) = split_scheme_proxy_pair(trimmed) {
            has_protocol_pair = true;
            match scheme.to_ascii_lowercase().as_str() {
                "http" => {
                    if let Some(url) = normalize_http_proxy_url(value) {
                        out.http = Some(url);
                    }
                }
                "https" => {
                    if let Some(url) = normalize_http_proxy_url(value) {
                        out.https = Some(url);
                    }
                }
                "socks" | "socks5" | "socks5h" => {
                    if let Some(url) = normalize_socks_proxy_url(value) {
                        out.socks = Some(url);
                    }
                }
                _ => {}
            }
        }
    }
    if has_protocol_pair && (out.http.is_some() || out.https.is_some() || out.socks.is_some()) {
        Some(out)
    } else {
        None
    }
}

fn parse_windows_proxy_server(raw: &str) -> Option<WindowsProxyServer> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let has_protocol_pair = trimmed
        .split(|c: char| c == ';' || c.is_whitespace())
        .any(|token| split_scheme_proxy_pair(token.trim()).is_some());
    if has_protocol_pair {
        parse_windows_per_protocol_proxy(trimmed).map(WindowsProxyServer::PerProtocol)
    } else {
        normalize_http_proxy_url(trimmed).map(WindowsProxyServer::Single)
    }
}

fn extract_proxy_hostname(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let candidate = if trimmed.contains("://") {
        trimmed.to_string()
    } else {
        format!("http://{trimmed}")
    };
    let parsed = reqwest::Url::parse(&candidate).ok()?;
    let host = parsed
        .host_str()?
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if host.is_empty() {
        None
    } else {
        Some(host)
    }
}

#[cfg(test)]
fn collect_configured_proxy_hosts<F>(
    win_settings: &WindowsInternetProxySettings,
    lookup_env: F,
) -> HashSet<String>
where
    F: Fn(&str) -> Option<String>,
{
    let mut hosts = HashSet::new();
    for var in [
        "HTTP_PROXY",
        "http_proxy",
        "HTTPS_PROXY",
        "https_proxy",
        "ALL_PROXY",
        "all_proxy",
    ] {
        if let Some(val) = lookup_env(var) {
            if let Some(host) = extract_proxy_hostname(&val) {
                hosts.insert(host);
            }
        }
    }
    if win_settings.proxy_enable {
        if let Some(ref raw_server) = win_settings.proxy_server {
            match parse_windows_proxy_server(raw_server) {
                Some(WindowsProxyServer::Single(url)) => {
                    if let Some(host) = extract_proxy_hostname(&url) {
                        hosts.insert(host);
                    }
                }
                Some(WindowsProxyServer::PerProtocol(per_proto)) => {
                    for url in [per_proto.http, per_proto.https, per_proto.socks]
                        .into_iter()
                        .flatten()
                    {
                        if let Some(host) = extract_proxy_hostname(&url) {
                            hosts.insert(host);
                        }
                    }
                }
                None => {}
            }
        }
    }
    hosts
}

pub(crate) fn collect_plan_proxy_hosts(plan: &ResolvedProxyPlan) -> HashSet<String> {
    let mut hosts = HashSet::new();
    for url in [&plan.http, &plan.https, &plan.all].into_iter().flatten() {
        if let Some(host) = extract_proxy_hostname(url) {
            hosts.insert(host);
        }
    }
    hosts
}

fn convert_windows_override_entry(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("<local>") {
        return None;
    }
    if let Some(prefix) = trimmed.strip_suffix(".*") {
        let parts: Vec<&str> = prefix.split('.').collect();
        if (1..=3).contains(&parts.len()) && parts.iter().all(|p| p.parse::<u8>().is_ok()) {
            let cidr = match parts.len() {
                1 => format!("{}.0.0.0/8", parts[0]),
                2 => format!("{}.{}.0.0/16", parts[0], parts[1]),
                _ => format!("{}.{}.{}.0/24", parts[0], parts[1], parts[2]),
            };
            return Some(cidr);
        }
    }
    if let Some(rest) = trimmed.strip_prefix("*.") {
        if !rest.is_empty() {
            return Some(format!(".{rest}"));
        }
        return None;
    }
    Some(trimmed.to_string())
}

pub(crate) fn build_windows_no_proxy_string(
    proxy_override: Option<&str>,
    env_no_proxy: Option<&str>,
) -> String {
    let mut rules: Vec<String> = Vec::new();
    let mut push_unique = |rule: String| {
        if !rule.is_empty() && !rules.iter().any(|r| r.eq_ignore_ascii_case(&rule)) {
            rules.push(rule);
        }
    };
    for loopback in ["localhost", "127.0.0.1", "127.0.0.0/8", "::1"] {
        push_unique(loopback.to_string());
    }
    if let Some(override_raw) = proxy_override {
        for entry in override_raw.split(|c: char| c == ';' || c == ',') {
            if let Some(converted) = convert_windows_override_entry(entry) {
                push_unique(converted);
            }
        }
    }
    if let Some(env_raw) = env_no_proxy {
        for entry in env_raw.split(|c: char| c == ',' || c == ';') {
            let trimmed = entry.trim();
            if !trimmed.is_empty() {
                push_unique(trimmed.to_string());
            }
        }
    }
    rules.join(",")
}

#[cfg(test)]
fn current_system_proxy_signature_with(
    win_settings: &WindowsInternetProxySettings,
    hyper_sig: &str,
) -> String {
    format!(
        "win:en={};srv={};ovr={}|sys:{}",
        u8::from(win_settings.proxy_enable),
        win_settings.proxy_server.as_deref().unwrap_or(""),
        win_settings.proxy_override.as_deref().unwrap_or(""),
        hyper_sig,
    )
}

fn lookup_first_non_empty_env<F>(lookup_env: &F, names: &[&str]) -> Option<String>
where
    F: Fn(&str) -> Option<String>,
{
    for name in names {
        if let Some(raw) = lookup_env(name) {
            let trimmed = raw.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

fn resolve_env_proxy_plan<F>(lookup_env: &F) -> ResolvedProxyPlan
where
    F: Fn(&str) -> Option<String>,
{
    let http = lookup_first_non_empty_env(lookup_env, &["HTTP_PROXY", "http_proxy"])
        .and_then(|v| normalize_http_proxy_url(&v));
    let https = lookup_first_non_empty_env(lookup_env, &["HTTPS_PROXY", "https_proxy"])
        .and_then(|v| normalize_http_proxy_url(&v));
    let all = lookup_first_non_empty_env(lookup_env, &["ALL_PROXY", "all_proxy"])
        .and_then(|v| normalize_http_proxy_url(&v));
    let env_no_proxy = lookup_first_non_empty_env(lookup_env, &["NO_PROXY", "no_proxy"]);
    let no_proxy = if http.is_some() || https.is_some() || all.is_some() {
        Some(build_windows_no_proxy_string(None, env_no_proxy.as_deref()))
    } else {
        None
    };
    ResolvedProxyPlan {
        http,
        https,
        all,
        no_proxy,
    }
}

fn is_loopback_proxy_url_reachable(raw_url: &str, timeout: Duration) -> bool {
    let Ok(parsed) = reqwest::Url::parse(raw_url) else {
        return false;
    };
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let trimmed_host = host.trim_matches(|c| c == '[' || c == ']');
    let is_loopback = trimmed_host.eq_ignore_ascii_case("localhost")
        || trimmed_host
            .parse::<IpAddr>()
            .map(|ip| ip.is_loopback())
            .unwrap_or(false);
    if !is_loopback {
        return false;
    }
    let Some(port) = parsed.port_or_known_default() else {
        return false;
    };
    let Ok(addrs) = (trimmed_host, port).to_socket_addrs() else {
        return false;
    };
    for addr in addrs {
        if addr.ip().is_loopback()
            && std::net::TcpStream::connect_timeout(&addr, timeout).is_ok()
        {
            return true;
        }
    }
    false
}

fn filter_reachable_env_proxy_plan<P>(
    env_plan: ResolvedProxyPlan,
    is_reachable: &P,
) -> ResolvedProxyPlan
where
    P: Fn(&str) -> bool,
{
    let mut cache: HashMap<String, bool> = HashMap::new();
    let mut check = |candidate: Option<String>| -> Option<String> {
        let url = candidate?;
        let ok = *cache
            .entry(url.clone())
            .or_insert_with(|| is_reachable(&url));
        if ok {
            Some(url)
        } else {
            None
        }
    };
    let http = check(env_plan.http);
    let https = check(env_plan.https);
    let all = check(env_plan.all);
    if http.is_none() && https.is_none() && all.is_none() {
        return ResolvedProxyPlan::default();
    }
    ResolvedProxyPlan {
        http,
        https,
        all,
        no_proxy: env_plan.no_proxy,
    }
}

fn resolve_proxy_plan_with_probe<F, P>(
    options: &RequestNetworkOptions,
    win_settings: &WindowsInternetProxySettings,
    lookup_env: &F,
    use_windows_registry: bool,
    is_env_proxy_reachable: &P,
) -> ResolvedProxyPlan
where
    F: Fn(&str) -> Option<String>,
    P: Fn(&str) -> bool,
{
    match options.proxy_mode {
        ProxyMode::Direct => ResolvedProxyPlan::default(),
        ProxyMode::Custom => ResolvedProxyPlan {
            http: None,
            https: None,
            all: options.proxy_url.clone(),
            no_proxy: Some(build_windows_no_proxy_string(None, None)),
        },
        ProxyMode::Env => resolve_env_proxy_plan(lookup_env),
        ProxyMode::Auto => {
            if use_windows_registry {
                if !win_settings.proxy_enable {
                    let env_plan = resolve_env_proxy_plan(lookup_env);
                    return filter_reachable_env_proxy_plan(env_plan, is_env_proxy_reachable);
                }
                let env_no_proxy =
                    lookup_first_non_empty_env(lookup_env, &["NO_PROXY", "no_proxy"]);
                let no_proxy = Some(build_windows_no_proxy_string(
                    win_settings.proxy_override.as_deref(),
                    env_no_proxy.as_deref(),
                ));
                match win_settings
                    .proxy_server
                    .as_deref()
                    .and_then(parse_windows_proxy_server)
                {
                    Some(WindowsProxyServer::Single(url)) => ResolvedProxyPlan {
                        http: None,
                        https: None,
                        all: Some(url),
                        no_proxy,
                    },
                    Some(WindowsProxyServer::PerProtocol(per_proto)) => ResolvedProxyPlan {
                        http: per_proto.http,
                        https: per_proto.https,
                        all: per_proto.socks,
                        no_proxy,
                    },
                    None => ResolvedProxyPlan::default(),
                }
            } else {
                resolve_env_proxy_plan(lookup_env)
            }
        }
    }
}

#[cfg(test)]
fn resolve_proxy_plan<F>(
    options: &RequestNetworkOptions,
    win_settings: &WindowsInternetProxySettings,
    lookup_env: &F,
    use_windows_registry: bool,
) -> ResolvedProxyPlan
where
    F: Fn(&str) -> Option<String>,
{
    resolve_proxy_plan_with_probe(options, win_settings, lookup_env, use_windows_registry, &|_| {
        false
    })
}

fn hash_signature_material(material: &str) -> String {
    let mut hasher = sha2::Sha256::new();
    hasher.update(material.as_bytes());
    format!("{:x}", hasher.finalize())
}

fn client_cache_signature(options: &RequestNetworkOptions, plan: &ResolvedProxyPlan) -> String {
    let material = format!(
        "lan={}|lan_only={}|priv_proxy={}|http={}|https={}|all={}|noproxy={}",
        u8::from(options.allow_private_network),
        u8::from(options.lan_only_dns),
        u8::from(options.allow_private_proxy),
        plan.http.as_deref().unwrap_or(""),
        plan.https.as_deref().unwrap_or(""),
        plan.all.as_deref().unwrap_or(""),
        plan.no_proxy.as_deref().unwrap_or(""),
    );
    hash_signature_material(&material)
}

fn build_assistant_http_client_from_plan(
    allow_private_network: bool,
    lan_only_dns: bool,
    allow_private_proxy: bool,
    plan: &ResolvedProxyPlan,
) -> Result<reqwest::Client, String> {
    let exempt_proxy_hosts = collect_plan_proxy_hosts(plan);

    let mut builder = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .dns_resolver(Arc::new(SafeDnsResolver::system_with_proxy_policy(
            exempt_proxy_hosts,
            allow_private_network,
            lan_only_dns,
            allow_private_proxy,
        )))
        .pool_idle_timeout(Duration::from_secs(POOL_IDLE_TIMEOUT_SECS))
        .tcp_keepalive(Duration::from_secs(TCP_KEEPALIVE_SECS))
        .connect_timeout(Duration::from_secs(STREAM_CONNECT_TIMEOUT_SECS))
        .read_timeout(Duration::from_millis(MAX_TIMEOUT_MS));

    let make_no_proxy = || {
        plan.no_proxy
            .as_deref()
            .and_then(reqwest::NoProxy::from_string)
    };
    let mut applied_proxy = false;

    if let Some(ref http_url) = plan.http {
        let proxy = reqwest::Proxy::http(http_url).map_err(|e| {
            crate::i18n_error::with_detail("AI_CLIENT_INIT_FAILED", format_error_chain(&e))
        })?;
        builder = builder.proxy(proxy.no_proxy(make_no_proxy()));
        applied_proxy = true;
    }
    if let Some(ref https_url) = plan.https {
        let proxy = reqwest::Proxy::https(https_url).map_err(|e| {
            crate::i18n_error::with_detail("AI_CLIENT_INIT_FAILED", format_error_chain(&e))
        })?;
        builder = builder.proxy(proxy.no_proxy(make_no_proxy()));
        applied_proxy = true;
    }
    if let Some(ref all_url) = plan.all {
        let proxy = reqwest::Proxy::all(all_url).map_err(|e| {
            crate::i18n_error::with_detail("AI_CLIENT_INIT_FAILED", format_error_chain(&e))
        })?;
        builder = builder.proxy(proxy.no_proxy(make_no_proxy()));
        applied_proxy = true;
    }
    if !applied_proxy {
        // Explicit no-op proxy disables reqwest's default env-var proxy fallback.
        builder = builder.proxy(reqwest::Proxy::custom(|_| None::<reqwest::Url>));
    }

    builder
        .build()
        .map_err(|e| crate::i18n_error::with_detail("AI_CLIENT_INIT_FAILED", format_error_chain(&e)))
}

#[cfg(test)]
fn build_assistant_http_client_with<F>(
    win_settings: &WindowsInternetProxySettings,
    lookup_env: F,
) -> Result<reqwest::Client, String>
where
    F: Fn(&str) -> Option<String>,
{
    let options = RequestNetworkOptions::default();
    let plan = resolve_proxy_plan(&options, win_settings, &lookup_env, true);
    build_assistant_http_client_from_plan(
        options.allow_private_network,
        options.lan_only_dns,
        options.allow_private_proxy,
        &plan,
    )
}

fn build_client_and_signature_for_options_with_cache(
    options: &RequestNetworkOptions,
    probe_cache: &LoopbackProbeCache,
) -> (String, ResolvedProxyPlan) {
    let win_settings = read_windows_internet_proxy_settings();
    let plan = resolve_proxy_plan_with_probe(
        options,
        &win_settings,
        &|name| std::env::var(name).ok(),
        cfg!(windows),
        &|url| {
            probe_cache.probe_loopback(url, Duration::from_millis(LOOPBACK_PROXY_PROBE_TIMEOUT_MS))
        },
    );
    let sig = client_cache_signature(options, &plan);
    (sig, plan)
}

fn build_client_and_signature_for_options(
    options: &RequestNetworkOptions,
) -> (String, ResolvedProxyPlan) {
    let probe_cache = LoopbackProbeCache::default();
    build_client_and_signature_for_options_with_cache(options, &probe_cache)
}

pub(crate) fn resolve_system_auto_proxy_plan() -> (String, ResolvedProxyPlan) {
    static SHARED_PROBE_CACHE: OnceLock<LoopbackProbeCache> = OnceLock::new();
    let cache = SHARED_PROBE_CACHE.get_or_init(LoopbackProbeCache::default);
    let options = RequestNetworkOptions::default();
    build_client_and_signature_for_options_with_cache(&options, cache)
}

pub(crate) fn apply_system_auto_proxy_to_blocking_builder(
    mut builder: reqwest::blocking::ClientBuilder,
    plan: &ResolvedProxyPlan,
) -> Result<reqwest::blocking::ClientBuilder, String> {
    let make_no_proxy = || {
        plan.no_proxy
            .as_deref()
            .and_then(reqwest::NoProxy::from_string)
    };
    let mut applied_proxy = false;
    if let Some(ref http_url) = plan.http {
        let proxy = reqwest::Proxy::http(http_url).map_err(|e| format_error_chain(&e))?;
        builder = builder.proxy(proxy.no_proxy(make_no_proxy()));
        applied_proxy = true;
    }
    if let Some(ref https_url) = plan.https {
        let proxy = reqwest::Proxy::https(https_url).map_err(|e| format_error_chain(&e))?;
        builder = builder.proxy(proxy.no_proxy(make_no_proxy()));
        applied_proxy = true;
    }
    if let Some(ref all_url) = plan.all {
        let proxy = reqwest::Proxy::all(all_url).map_err(|e| format_error_chain(&e))?;
        builder = builder.proxy(proxy.no_proxy(make_no_proxy()));
        applied_proxy = true;
    }
    if !applied_proxy {
        builder = builder.proxy(reqwest::Proxy::custom(|_| None::<reqwest::Url>));
    }
    Ok(builder)
}

pub(crate) fn resolved_proxy_plan_is_active(plan: &ResolvedProxyPlan) -> bool {
    plan.http.is_some() || plan.https.is_some() || plan.all.is_some()
}

pub(crate) fn system_proxy_plan_is_active() -> bool {
    let (_, plan) = resolve_system_auto_proxy_plan();
    resolved_proxy_plan_is_active(&plan)
}

pub(crate) fn build_system_blocking_client_with_proxy_flag<F>(
    configure: F,
) -> Result<(reqwest::blocking::Client, bool), String>
where
    F: FnOnce(reqwest::blocking::ClientBuilder) -> reqwest::blocking::ClientBuilder,
{
    let (_, plan) = resolve_system_auto_proxy_plan();
    let has_proxy = resolved_proxy_plan_is_active(&plan);
    let builder = configure(reqwest::blocking::Client::builder());
    let client = apply_system_auto_proxy_to_blocking_builder(builder, &plan)?
        .build()
        .map_err(|e| format_error_chain(&e))?;
    Ok((client, has_proxy))
}

pub(crate) fn build_direct_blocking_client<F>(
    configure: F,
) -> Result<reqwest::blocking::Client, String>
where
    F: FnOnce(reqwest::blocking::ClientBuilder) -> reqwest::blocking::ClientBuilder,
{
    let builder = configure(reqwest::blocking::Client::builder());
    apply_system_auto_proxy_to_blocking_builder(builder, &ResolvedProxyPlan::default())?
        .build()
        .map_err(|e| format_error_chain(&e))
}

#[allow(dead_code)]
pub(crate) fn build_system_blocking_client<F>(configure: F) -> Result<reqwest::blocking::Client, String>
where
    F: FnOnce(reqwest::blocking::ClientBuilder) -> reqwest::blocking::ClientBuilder,
{
    build_system_blocking_client_with_proxy_flag(configure).map(|(client, _)| client)
}

pub(crate) fn cached_system_blocking_client<F>(
    cache: &Mutex<Option<(String, reqwest::blocking::Client)>>,
    configure: F,
) -> Result<reqwest::blocking::Client, String>
where
    F: FnOnce(reqwest::blocking::ClientBuilder) -> reqwest::blocking::ClientBuilder,
{
    let (sig, plan) = resolve_system_auto_proxy_plan();
    {
        let guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((cached_sig, client)) = guard.as_ref() {
            if cached_sig == &sig {
                return Ok(client.clone());
            }
        }
    }
    let builder = configure(reqwest::blocking::Client::builder());
    let built = apply_system_auto_proxy_to_blocking_builder(builder, &plan)?
        .build()
        .map_err(|e| format_error_chain(&e))?;
    let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
    *guard = Some((sig, built.clone()));
    Ok(built)
}

#[cfg(test)]
pub(crate) fn resolve_system_auto_proxy_plan_with<F, P>(
    win_settings: &WindowsInternetProxySettings,
    lookup_env: &F,
    use_windows_registry: bool,
    is_env_proxy_reachable: &P,
) -> ResolvedProxyPlan
where
    F: Fn(&str) -> Option<String>,
    P: Fn(&str) -> bool,
{
    let options = RequestNetworkOptions::default();
    resolve_proxy_plan_with_probe(
        &options,
        win_settings,
        lookup_env,
        use_windows_registry,
        is_env_proxy_reachable,
    )
}

struct StreamTerminalGuard<E: FnMut(AssistantStreamEvent) -> bool> {
    emit: E,
    terminal_sent: bool,
}

impl<E: FnMut(AssistantStreamEvent) -> bool> StreamTerminalGuard<E> {
    fn new(emit: E) -> Self {
        Self {
            emit,
            terminal_sent: false,
        }
    }

    fn emit(&mut self, evt: AssistantStreamEvent) -> bool {
        if matches!(
            evt,
            AssistantStreamEvent::End | AssistantStreamEvent::Error { .. }
        ) {
            self.terminal_sent = true;
        }
        let ok = (self.emit)(evt);
        if !ok {
            self.terminal_sent = true;
        }
        ok
    }
}

impl<E: FnMut(AssistantStreamEvent) -> bool> Drop for StreamTerminalGuard<E> {
    fn drop(&mut self) {
        if !self.terminal_sent {
            let _ = (self.emit)(AssistantStreamEvent::Error {
                message: crate::i18n_error::code("AI_REQUEST_ABORTED"),
            });
        }
    }
}

impl AssistantProxyState {
    pub fn new() -> Result<Self, String> {
        let default_options = RequestNetworkOptions::default();
        let (signature, plan) = build_client_and_signature_for_options(&default_options);
        let client = build_assistant_http_client_from_plan(
            default_options.allow_private_network,
            default_options.lan_only_dns,
            default_options.allow_private_proxy,
            &plan,
        )?;
        Ok(Self {
            client_pool: Arc::new(ProxyClientPool::new(Some((signature, client)))),
            inflight: Arc::new(Mutex::new(InflightRegistry::default())),
        })
    }

    async fn client_for_options_with_pool(
        pool: Arc<ProxyClientPool>,
        options: RequestNetworkOptions,
    ) -> Result<(reqwest::Client, bool), String> {
        tauri::async_runtime::spawn_blocking(move || pool.client_for_options_with_proxy_flag(&options))
            .await
            .map_err(|_| crate::i18n_error::code("AI_TASK_ABORTED"))?
    }

    pub fn cancel(&self, request_id: &str) -> bool {
        let request_id = request_id.trim();
        let Ok(mut reg) = self.inflight.lock() else {
            return false;
        };
        if let Some((_, handle)) = reg.active.remove(request_id) {
            handle.abort();
            true
        } else {
            let now = std::time::Instant::now();
            reg.prune_tombstones(now);
            reg.early_cancelled.insert(request_id.to_string(), now);
            false
        }
    }

    fn take_early_cancel(&self, request_id: &str) -> Result<bool, String> {
        let request_id = request_id.trim();
        let mut reg = self
            .inflight
            .lock()
            .map_err(|_| crate::i18n_error::code("AI_STREAM_LOCK_FAILED"))?;
        let now = std::time::Instant::now();
        reg.prune_tombstones(now);
        Ok(reg.early_cancelled.remove(request_id).is_some())
    }

    fn register_stream_with<C, F>(
        &self,
        request_id: String,
        ctx: C,
        spawn_task: F,
    ) -> Result<Result<(), C>, String>
    where
        F: FnOnce(InflightGuard, C) -> tauri::async_runtime::JoinHandle<()>,
    {
        let request_id = request_id.trim().to_string();
        let inflight = Arc::clone(&self.inflight);
        let generation = INFLIGHT_GEN.fetch_add(1, Ordering::Relaxed);
        let id_for_task = request_id.clone();

        // Hold the registry lock across tombstone check, stale abort, spawn, and insert.
        let mut reg = self
            .inflight
            .lock()
            .map_err(|_| crate::i18n_error::code("AI_STREAM_LOCK_FAILED"))?;
        let now = std::time::Instant::now();
        reg.prune_tombstones(now);
        if reg.early_cancelled.remove(&request_id).is_some() {
            return Ok(Err(ctx));
        }
        if let Some((_, old_handle)) = reg.active.remove(&request_id) {
            old_handle.abort();
        }
        let guard = InflightGuard {
            inflight,
            request_id: id_for_task,
            generation,
        };
        let handle = spawn_task(guard, ctx);
        reg.active.insert(request_id, (generation, handle));
        Ok(Ok(()))
    }

    fn register_stream<F>(&self, request_id: String, spawn_task: F) -> Result<bool, String>
    where
        F: FnOnce(InflightGuard) -> tauri::async_runtime::JoinHandle<()>,
    {
        let res = self.register_stream_with(request_id, (), |guard, ()| spawn_task(guard))?;
        Ok(res.is_ok())
    }

    fn start_stream_cancellable<F, E>(
        &self,
        request_id: String,
        mut net_options: RequestNetworkOptions,
        prepare: F,
        emit: E,
    ) -> Result<(), String>
    where
        F: FnOnce() -> Result<PreparedRequest, String> + Send + 'static,
        E: FnMut(AssistantStreamEvent) -> bool + Send + 'static,
    {
        let pool = Arc::clone(&self.client_pool);
        let registered = self.register_stream_with(request_id, emit, move |guard, emit_fn| {
            let mut terminal = StreamTerminalGuard::new(emit_fn);
            tauri::async_runtime::spawn(async move {
                let _guard = guard;
                let prepared = match tauri::async_runtime::spawn_blocking(prepare).await {
                    Ok(Ok(prepared)) => prepared,
                    Ok(Err(err)) => {
                        terminal.emit(AssistantStreamEvent::Error { message: err });
                        return;
                    }
                    Err(_) => {
                        terminal.emit(AssistantStreamEvent::Error {
                            message: crate::i18n_error::code("AI_TASK_ABORTED"),
                        });
                        return;
                    }
                };
                if prepared.requires_public_network {
                    if let Err(err) = net_options.enforce_public_network() {
                        terminal.emit(AssistantStreamEvent::Error { message: err });
                        return;
                    }
                }
                let host = prepared.url.host_str().map(str::to_string);
                let (client, uses_proxy) = match Self::client_for_options_with_pool(
                    Arc::clone(&pool),
                    net_options.clone(),
                )
                .await
                {
                    Ok(res) => res,
                    Err(err) => {
                        crate::diagnostics::assistant_http_failure(
                            "http_stream",
                            host.as_deref(),
                            None,
                            0,
                            "proxy",
                            Some(&redact_error_text(&err)),
                        );
                        terminal.emit(AssistantStreamEvent::Error { message: err });
                        return;
                    }
                };
                if uses_proxy && !is_loopback_host(&prepared.url) {
                    if let Some(target_host) = prepared.url.host_str().map(str::to_string) {
                        let port = prepared.url.port_or_known_default().unwrap_or(443);
                        let allow_priv = net_options.allow_private_network;
                        let check_host = target_host.clone();
                        let preflight = tauri::async_runtime::spawn_blocking(move || {
                            net_guard::preflight_check_proxied_target(&check_host, port, allow_priv)
                        })
                        .await;
                        match preflight {
                            Ok(Ok(())) => {}
                            Ok(Err(blocked)) => {
                                terminal.emit(AssistantStreamEvent::Error {
                                    message: crate::i18n_error::with_params(
                                        "AI_DNS_PRIVATE_IP_BLOCKED",
                                        serde_json::json!({ "host": target_host, "ip": blocked }),
                                    ),
                                });
                                return;
                            }
                            Err(_) => {
                                terminal.emit(AssistantStreamEvent::Error {
                                    message: crate::i18n_error::code("AI_DNS_TASK_ABORTED"),
                                });
                                return;
                            }
                        }
                    }
                }
                execute_prepared_stream(client, prepared, |evt| terminal.emit(evt)).await;
            })
        })?;
        if let Err(mut emit_fn) = registered {
            let _ = emit_fn(AssistantStreamEvent::Error {
                message: crate::i18n_error::code("AI_REQUEST_ABORTED"),
            });
        }
        Ok(())
    }

    async fn execute_request_cancellable<F>(
        &self,
        request_id: Option<String>,
        mut net_options: RequestNetworkOptions,
        prepare: F,
    ) -> Result<AssistantHttpResponse, String>
    where
        F: FnOnce() -> Result<PreparedRequest, String> + Send + 'static,
    {
        let pool = Arc::clone(&self.client_pool);
        let run = async move {
            let prepared = tauri::async_runtime::spawn_blocking(prepare)
                .await
                .map_err(|_| crate::i18n_error::code("AI_TASK_ABORTED"))??;
            if prepared.requires_public_network {
                net_options.enforce_public_network()?;
            }
            let host = prepared.url.host_str().map(str::to_string);
            let (client, uses_proxy) =
                Self::client_for_options_with_pool(Arc::clone(&pool), net_options.clone())
                    .await
                    .inspect_err(|err| {
                        crate::diagnostics::assistant_http_failure(
                            "http_request",
                            host.as_deref(),
                            None,
                            0,
                            "proxy",
                            Some(&redact_error_text(err)),
                        );
                    })?;
            if uses_proxy && !is_loopback_host(&prepared.url) {
                if let Some(target_host) = prepared.url.host_str().map(str::to_string) {
                    let port = prepared.url.port_or_known_default().unwrap_or(443);
                    let allow_priv = net_options.allow_private_network;
                    let check_host = target_host.clone();
                    tauri::async_runtime::spawn_blocking(move || {
                        net_guard::preflight_check_proxied_target(&check_host, port, allow_priv)
                    })
                    .await
                    .map_err(|_| crate::i18n_error::code("AI_DNS_TASK_ABORTED"))?
                    .map_err(|blocked| {
                        crate::i18n_error::with_params(
                            "AI_DNS_PRIVATE_IP_BLOCKED",
                            serde_json::json!({ "host": target_host, "ip": blocked }),
                        )
                    })?;
                }
            }
            execute_prepared(&client, prepared).await
        };

        let Some(id) = request_id else {
            return run.await;
        };
        let (tx, mut rx) =
            tauri::async_runtime::channel::<Result<AssistantHttpResponse, String>>(1);
        let started = self.register_stream(id, move |guard| {
            tauri::async_runtime::spawn(async move {
                let _guard = guard;
                let res = run.await;
                let _ = tx.send(res).await;
            })
        })?;
        if !started {
            return Err(crate::i18n_error::code("AI_REQUEST_ABORTED"));
        }
        match rx.recv().await {
            Some(res) => res,
            None => Err(crate::i18n_error::code("AI_REQUEST_ABORTED")),
        }
    }

    #[cfg(test)]
    async fn execute_prepared_cancellable(
        &self,
        request_id: Option<String>,
        client: reqwest::Client,
        prepared: PreparedRequest,
    ) -> Result<AssistantHttpResponse, String> {
        let Some(id) = request_id else {
            return execute_prepared(&client, prepared).await;
        };
        let (tx, mut rx) = tauri::async_runtime::channel::<Result<AssistantHttpResponse, String>>(1);
        let started = self.register_stream(id, move |guard| {
            tauri::async_runtime::spawn(async move {
                let _guard = guard;
                let res = execute_prepared(&client, prepared).await;
                let _ = tx.send(res).await;
            })
        })?;
        if !started {
            return Err(crate::i18n_error::code("AI_REQUEST_ABORTED"));
        }
        match rx.recv().await {
            Some(res) => res,
            None => Err(crate::i18n_error::code("AI_REQUEST_ABORTED")),
        }
    }
}

struct InflightGuard {
    inflight: Arc<Mutex<InflightRegistry>>,
    request_id: String,
    generation: u64,
}

impl Drop for InflightGuard {
    fn drop(&mut self) {
        if let Ok(mut reg) = self.inflight.lock() {
            if reg
                .active
                .get(&self.request_id)
                .is_some_and(|(gen_id, _)| *gen_id == self.generation)
            {
                reg.active.remove(&self.request_id);
            }
        }
    }
}

struct PreparedRequest {
    url: reqwest::Url,
    method: reqwest::Method,
    headers: Vec<(String, String)>,
    body: Option<Vec<u8>>,
    timeout_ms: u64,
    explicit_timeout_ms: Option<u64>,
    key_for_redaction: Option<String>,
    extra_keys_for_redaction: Vec<String>,
    requires_public_network: bool,
}

pub fn secret_path(directory: &Path) -> PathBuf {
    directory.join(SECRET_FILE_NAME)
}

fn app_secret_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| crate::i18n_error::code("APP_DATA_DIR_UNAVAILABLE"))?;
    Ok(secret_path(&dir))
}

fn valid_api_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= MAX_KEY_BYTES && !key.chars().any(|c| c.is_control())
}

pub fn valid_profile_id(profile_id: &str) -> bool {
    let trimmed = profile_id.trim();
    !trimmed.is_empty()
        && trimmed.len() <= MAX_PROFILE_ID_LEN
        && trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn valid_request_id(request_id: &str) -> bool {
    let trimmed = request_id.trim();
    !trimmed.is_empty()
        && trimmed.len() <= MAX_REQUEST_ID_LEN
        && trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
}

fn normalize_request_id(request_id: &str) -> Option<String> {
    if !valid_request_id(request_id) {
        return None;
    }
    Some(request_id.trim().to_string())
}

fn write_vault_to_path(path: &Path, vault: &SavedKeyVaultV2) -> Result<(), String> {
    if vault.entries.is_empty() {
        return remove_vault_file_unlocked(path);
    }
    if vault.entries.len() > MAX_PROFILES {
        return Err(crate::i18n_error::code("AI_KEY_VAULT_LIMIT_EXCEEDED"));
    }
    let plain = serde_json::to_vec(vault)
        .map_err(|_| crate::i18n_error::code("AI_KEY_VAULT_SERIALIZE_FAILED"))?;
    let cipher = protect(&plain, false)?;
    let mut bytes = SECRET_MAGIC_V2.to_vec();
    bytes.extend(cipher);
    if bytes.len() > MAX_VAULT_FILE_BYTES {
        return Err(crate::i18n_error::code("AI_KEY_VAULT_LIMIT_EXCEEDED"));
    }

    let parent = path
        .parent()
        .ok_or_else(|| crate::i18n_error::code("AI_KEY_VAULT_PATH_INVALID"))?;
    std::fs::create_dir_all(parent)
        .map_err(|_| crate::i18n_error::code("AI_KEY_VAULT_DIR_FAILED"))?;

    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let temporary = parent.join(format!("assistant-secret.{}.{seq}.tmp", std::process::id()));
    {
        let mut file = std::fs::File::create(&temporary)
            .map_err(|_| crate::i18n_error::code("AI_KEY_VAULT_WRITE_FAILED"))?;
        if file.write_all(&bytes).is_err() || file.sync_all().is_err() {
            drop(file);
            let _ = std::fs::remove_file(&temporary);
            return Err(crate::i18n_error::code("AI_KEY_VAULT_WRITE_FAILED"));
        }
    }
    for attempt in 0..6 {
        if std::fs::rename(&temporary, path).is_ok() {
            return Ok(());
        }
        if attempt < 5 {
            std::thread::sleep(Duration::from_millis(40));
        }
    }
    let _ = std::fs::remove_file(&temporary);
    Err(crate::i18n_error::code("AI_KEY_VAULT_UPDATE_FAILED"))
}

fn load_vault_from_path(path: &Path) -> Result<SavedKeyVaultV2, String> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(SavedKeyVaultV2::default()),
        Err(_) => return Err(crate::i18n_error::code("AI_KEY_VAULT_READ_FAILED")),
    };
    if bytes.len() > MAX_VAULT_FILE_BYTES {
        return Err(crate::i18n_error::code("AI_KEY_VAULT_CORRUPTED"));
    }
    if bytes.starts_with(SECRET_MAGIC_V2) {
        let plain = protect(&bytes[SECRET_MAGIC_V2.len()..], true)?;
        let vault: SavedKeyVaultV2 = serde_json::from_slice(&plain)
            .map_err(|_| crate::i18n_error::code("AI_KEY_VAULT_INVALID"))?;
        for (profile, key) in &vault.entries {
            if (profile != LEGACY_PROFILE_ID && !valid_profile_id(profile)) || !valid_api_key(key) {
                return Err(crate::i18n_error::code("AI_KEY_VAULT_INVALID"));
            }
        }
        return Ok(vault);
    }
    if bytes.starts_with(SECRET_MAGIC_V1) {
        let plain = protect(&bytes[SECRET_MAGIC_V1.len()..], true)?;
        let record: SavedKeyRecordV1 = serde_json::from_slice(&plain)
            .map_err(|_| crate::i18n_error::code("AI_KEY_VAULT_INVALID"))?;
        if !valid_api_key(&record.key) {
            return Err(crate::i18n_error::code("AI_KEY_VAULT_INVALID"));
        }
        let mut vault = SavedKeyVaultV2::default();
        vault
            .entries
            .insert(LEGACY_PROFILE_ID.to_string(), record.key);
        return Ok(vault);
    }
    Err(crate::i18n_error::code("AI_KEY_VAULT_CORRUPTED"))
}

pub fn save_profile_key_to_path(
    path: &Path,
    profile_id: &str,
    raw_key: &str,
) -> Result<(), String> {
    let profile = profile_id.trim();
    if !valid_profile_id(profile) {
        return Err(crate::i18n_error::code("AI_KEY_PROFILE_ID_INVALID"));
    }
    let key = raw_key.trim();
    if !valid_api_key(key) {
        return Err(crate::i18n_error::code("AI_KEY_INVALID"));
    }
    let _guard = VAULT_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut vault = load_vault_from_path(path)?;
    vault.entries.insert(profile.to_string(), key.to_string());
    if profile == "default" {
        vault.entries.remove(LEGACY_PROFILE_ID);
    }
    write_vault_to_path(path, &vault)
}

fn load_profile_key_with_id_from_path(
    path: &Path,
    profile_id: Option<&str>,
) -> Result<Option<(String, String)>, String> {
    let _guard = VAULT_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let vault = load_vault_from_path(path)?;
    match profile_id {
        Some(id) => {
            let trimmed = id.trim();
            if let Some(found) = vault.entries.get(trimmed) {
                return Ok(Some((trimmed.to_string(), found.clone())));
            }
            if trimmed == LEGACY_PROFILE_ID || trimmed == "default" {
                return Ok(vault
                    .entries
                    .get(LEGACY_PROFILE_ID)
                    .map(|v| (LEGACY_PROFILE_ID.to_string(), v.clone())));
            }
            Ok(None)
        }
        None => {
            if let Some(found) = vault.entries.get("default") {
                return Ok(Some(("default".to_string(), found.clone())));
            }
            if let Some(found) = vault.entries.get(LEGACY_PROFILE_ID) {
                return Ok(Some((LEGACY_PROFILE_ID.to_string(), found.clone())));
            }
            if vault.entries.len() == 1 {
                return Ok(vault
                    .entries
                    .iter()
                    .next()
                    .map(|(k, v)| (k.clone(), v.clone())));
            }
            Ok(None)
        }
    }
}

const ENV_KEY_PROFILES: &[(&str, &[&str])] = &[
    ("deepseek", &["DEEPSEEK_API_KEY"]),
    ("openai", &["OPENAI_API_KEY"]),
    ("anthropic", &["ANTHROPIC_API_KEY"]),
    (
        "google",
        &[
            "GEMINI_API_KEY",
            "GOOGLE_API_KEY",
            "GOOGLE_GENERATIVE_AI_API_KEY",
        ],
    ),
    ("qwen", &["DASHSCOPE_API_KEY", "QWEN_API_KEY"]),
    ("kimi", &["MOONSHOT_API_KEY", "KIMI_API_KEY"]),
    ("glm", &["ZHIPUAI_API_KEY", "GLM_API_KEY", "BIGMODEL_API_KEY"]),
    ("siliconflow", &["SILICONFLOW_API_KEY"]),
    ("openrouter", &["OPENROUTER_API_KEY"]),
    ("groq", &["GROQ_API_KEY"]),
    ("xai", &["XAI_API_KEY"]),
    ("volcengine", &["ARK_API_KEY", "VOLCENGINE_API_KEY"]),
    ("minimax", &["MINIMAX_API_KEY"]),
];

fn env_var_names_for_profile(profile_id: &str) -> &'static [&'static str] {
    let lower = profile_id.trim().to_ascii_lowercase();
    ENV_KEY_PROFILES
        .iter()
        .find(|(id, _)| *id == lower)
        .map(|(_, vars)| *vars)
        .unwrap_or(&[])
}

fn load_env_key_for_profile_with<F>(profile_id: &str, lookup: F) -> Option<(String, String)>
where
    F: Fn(&str) -> Option<String>,
{
    for &var_name in env_var_names_for_profile(profile_id) {
        if let Some(raw) = lookup(var_name) {
            let trimmed = raw.trim();
            if valid_api_key(trimmed) {
                return Some((var_name.to_string(), trimmed.to_string()));
            }
        }
    }
    None
}

fn list_env_key_profiles_with<F>(lookup: F) -> BTreeMap<String, String>
where
    F: Fn(&str) -> Option<String>,
{
    let mut out = BTreeMap::new();
    for &(profile_id, vars) in ENV_KEY_PROFILES {
        for &var_name in vars {
            if let Some(raw) = lookup(var_name) {
                if valid_api_key(raw.trim()) {
                    out.insert(profile_id.to_string(), var_name.to_string());
                    break;
                }
            }
        }
    }
    out
}

fn load_profile_key_with_env_fallback_with<F>(
    path: &Path,
    profile_id: Option<&str>,
    lookup_env: F,
) -> Result<Option<(String, String)>, String>
where
    F: Fn(&str) -> Option<String>,
{
    if let Some(found) = load_profile_key_with_id_from_path(path, profile_id)? {
        return Ok(Some(found));
    }
    if let Some(id) = profile_id {
        let trimmed = id.trim();
        if let Some((_, secret)) = load_env_key_for_profile_with(trimmed, lookup_env) {
            return Ok(Some((trimmed.to_string(), secret)));
        }
    }
    Ok(None)
}

fn load_profile_key_with_env_fallback(
    path: &Path,
    profile_id: Option<&str>,
) -> Result<Option<(String, String)>, String> {
    load_profile_key_with_env_fallback_with(path, profile_id, |name| std::env::var(name).ok())
}

pub fn valid_mcp_bearer_profile_id(profile_id: &str) -> bool {
    let trimmed = profile_id.trim();
    trimmed.starts_with(MCP_PROFILE_PREFIX)
        && trimmed.len() > MCP_PROFILE_PREFIX.len()
        && valid_profile_id(trimmed)
}

fn is_mcp_prefixed_profile_id(profile_id: &str) -> bool {
    profile_id
        .trim()
        .to_ascii_lowercase()
        .starts_with(MCP_PROFILE_PREFIX)
}

pub fn mcp_secret_path(directory: &Path) -> PathBuf {
    directory.join(MCP_SECRET_FILE_NAME)
}

pub fn canonical_mcp_origin(url: &reqwest::Url) -> Result<String, String> {
    let origin = url.origin().ascii_serialization();
    if origin == "null" || origin.is_empty() {
        return Err(crate::i18n_error::code("MCP_CLIENT_URL_INVALID"));
    }
    Ok(origin)
}

pub fn save_mcp_profile_key_in_dir(
    directory: &Path,
    profile_id: &str,
    raw_key: &str,
    origin: Option<&str>,
) -> Result<(), String> {
    let profile = profile_id.trim();
    if !valid_mcp_bearer_profile_id(profile) {
        return Err(crate::i18n_error::code("AI_KEY_PROFILE_ID_INVALID"));
    }
    let key = raw_key.trim();
    if !valid_api_key(key) {
        return Err(crate::i18n_error::code("AI_KEY_INVALID"));
    }
    let bound_origin = match origin.map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => {
            let parsed = crate::mcp_bridge::validate_mcp_server_url(raw)?;
            Some(canonical_mcp_origin(&parsed)?)
        }
        None => None,
    };

    let mcp_path = mcp_secret_path(directory);
    let legacy_path = secret_path(directory);
    let _guard = VAULT_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut mcp_vault = load_vault_from_path(&mcp_path)?;
    mcp_vault.entries.insert(profile.to_string(), key.to_string());
    if let Some(origin_str) = bound_origin {
        mcp_vault.origins.insert(profile.to_string(), origin_str);
    } else {
        mcp_vault.origins.remove(profile);
    }
    write_vault_to_path(&mcp_path, &mcp_vault)?;

    // Purge any stale legacy copy from assistant-secret.dpapi so it cannot be accessed via LLM sentinels.
    let mut legacy_vault = load_vault_from_path(&legacy_path)?;
    let removed_entry = legacy_vault.entries.remove(profile).is_some();
    let removed_origin = legacy_vault.origins.remove(profile).is_some();
    if removed_entry || removed_origin {
        write_vault_to_path(&legacy_path, &legacy_vault)?;
    }
    Ok(())
}

pub fn load_mcp_bearer_key_for_origin_from_dir(
    directory: &Path,
    profile_id: &str,
    server_url: &reqwest::Url,
) -> Result<Option<String>, String> {
    let profile = profile_id.trim();
    if !valid_mcp_bearer_profile_id(profile) {
        return Err(crate::i18n_error::code("MCP_CLIENT_REQUEST_FAILED"));
    }
    let target_origin = canonical_mcp_origin(server_url)?;
    let mcp_path = mcp_secret_path(directory);
    let legacy_path = secret_path(directory);
    let _guard = VAULT_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());

    let mut mcp_vault = load_vault_from_path(&mcp_path)?;
    if let Some(secret) = mcp_vault.entries.get(profile).cloned() {
        if let Some(bound_origin) = mcp_vault.origins.get(profile) {
            if bound_origin != &target_origin {
                return Err(crate::i18n_error::with_detail(
                    "MCP_CLIENT_REQUEST_FAILED",
                    "bearer profile is bound to a different server origin",
                ));
            }
        } else {
            mcp_vault
                .origins
                .insert(profile.to_string(), target_origin);
            write_vault_to_path(&mcp_path, &mcp_vault)?;
        }
        return Ok(Some(secret));
    }

    let mut legacy_vault = load_vault_from_path(&legacy_path)?;
    let Some(secret) = legacy_vault.entries.remove(profile) else {
        return Ok(None);
    };
    legacy_vault.origins.remove(profile);
    mcp_vault
        .entries
        .insert(profile.to_string(), secret.clone());
    mcp_vault
        .origins
        .insert(profile.to_string(), target_origin);
    write_vault_to_path(&mcp_path, &mcp_vault)?;
    write_vault_to_path(&legacy_path, &legacy_vault)?;
    Ok(Some(secret))
}

#[cfg(test)]
pub fn load_mcp_bearer_key_from_dir(
    directory: &Path,
    profile_id: &str,
) -> Result<Option<String>, String> {
    let profile = profile_id.trim();
    if !valid_mcp_bearer_profile_id(profile) {
        return Err(crate::i18n_error::code("MCP_CLIENT_REQUEST_FAILED"));
    }
    let mcp_path = mcp_secret_path(directory);
    if let Some(secret) = load_profile_key_from_path(&mcp_path, Some(profile))? {
        return Ok(Some(secret));
    }
    let legacy_path = secret_path(directory);
    let _guard = VAULT_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let vault = load_vault_from_path(&legacy_path)?;
    Ok(vault.entries.get(profile).cloned())
}

fn load_profile_key_from_path(
    path: &Path,
    profile_id: Option<&str>,
) -> Result<Option<String>, String> {
    Ok(load_profile_key_with_id_from_path(path, profile_id)?.map(|(_, key)| key))
}

pub fn clear_profile_key_at_path(path: &Path, profile_id: &str) -> Result<(), String> {
    let profile = profile_id.trim();
    if !valid_profile_id(profile) {
        return Err(crate::i18n_error::code("AI_KEY_PROFILE_ID_INVALID"));
    }
    let _guard = VAULT_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut vault = load_vault_from_path(path)?;
    let removed_named = vault.entries.remove(profile).is_some();
    let removed_origin = vault.origins.remove(profile).is_some();
    let removed_legacy = if profile == "default" {
        vault.entries.remove(LEGACY_PROFILE_ID).is_some()
    } else {
        false
    };
    if !removed_named && !removed_origin && !removed_legacy {
        return Ok(());
    }
    write_vault_to_path(path, &vault)
}

pub fn list_saved_key_profiles_at_path(path: &Path) -> Result<Vec<String>, String> {
    let _guard = VAULT_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let vault = load_vault_from_path(path)?;
    Ok(vault.entries.keys().cloned().collect())
}

pub fn migrate_legacy_key_at_path(path: &Path, target_profile_id: &str) -> Result<bool, String> {
    let target = target_profile_id.trim();
    if !valid_profile_id(target) || is_mcp_prefixed_profile_id(target) {
        return Err(crate::i18n_error::code("AI_KEY_PROFILE_ID_INVALID"));
    }
    let _guard = VAULT_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut vault = load_vault_from_path(path)?;
    let Some(legacy_key) = vault.entries.remove(LEGACY_PROFILE_ID) else {
        return Ok(false);
    };
    vault.entries.entry(target.to_string()).or_insert(legacy_key);
    write_vault_to_path(path, &vault)?;
    Ok(true)
}

pub fn save_key_to_path(path: &Path, raw_key: &str) -> Result<(), String> {
    save_profile_key_to_path(path, "default", raw_key)
}

#[cfg(test)]
pub fn load_key_from_path(path: &Path) -> Result<Option<String>, String> {
    load_profile_key_from_path(path, None)
}

fn remove_vault_file_unlocked(path: &Path) -> Result<(), String> {
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err(crate::i18n_error::code("AI_KEY_VAULT_CLEAR_FAILED")),
    }
}

pub fn has_key_at_path(path: &Path) -> bool {
    let _guard = VAULT_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    load_vault_from_path(path)
        .map(|v| !v.entries.is_empty())
        .unwrap_or(false)
}

pub fn clear_key_at_path(path: &Path) -> Result<(), String> {
    let _guard = VAULT_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    remove_vault_file_unlocked(path)
}

#[cfg(windows)]
fn protect(bytes: &[u8], decrypt: bool) -> Result<Vec<u8>, String> {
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
    let success = unsafe {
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
    if success == 0 {
        return Err(crate::i18n_error::code("AI_KEY_DPAPI_FAILED"));
    }
    let result = if output.bytes.is_null() || output.len == 0 {
        Vec::new()
    } else {
        unsafe { std::slice::from_raw_parts(output.bytes, output.len as usize).to_vec() }
    };
    if !output.bytes.is_null() {
        unsafe {
            LocalFree(output.bytes.cast());
        }
    }
    Ok(result)
}

#[cfg(not(windows))]
fn protect(_: &[u8], _: bool) -> Result<Vec<u8>, String> {
    Err(crate::i18n_error::code("AI_KEY_PLATFORM_UNSUPPORTED"))
}

fn is_loopback_host(url: &reqwest::Url) -> bool {
    match url.host_str() {
        Some(host) => {
            host.eq_ignore_ascii_case("localhost")
                || host == "127.0.0.1"
                || host == "::1"
                || host == "[::1]"
        }
        None => false,
    }
}

fn parse_literal_ip(host: &str) -> Option<IpAddr> {
    let trimmed = host
        .strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .unwrap_or(host);
    trimmed.parse::<IpAddr>().ok()
}

fn is_disallowed_remote_ip(ip: IpAddr, allow_private_network: bool) -> bool {
    net_guard::is_disallowed_remote_ip(ip, allow_private_network)
}

fn is_opt_in_private_ip(ip: IpAddr) -> bool {
    net_guard::is_opt_in_private_ip(ip)
}

fn is_private_lan_hostname(host: &str) -> bool {
    net_guard::is_private_lan_hostname(host)
}

#[derive(Debug)]
struct SafeDnsError(String);

impl std::fmt::Display for SafeDnsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for SafeDnsError {}

fn validate_resolved_ips_with(
    host: &str,
    ips: impl IntoIterator<Item = IpAddr>,
    allow_private_network: bool,
    lan_only_dns: bool,
) -> Result<(), String> {
    let is_literal_localhost = host.eq_ignore_ascii_case("localhost");
    for ip in ips {
        if is_literal_localhost && ip.is_loopback() {
            continue;
        }
        if is_disallowed_remote_ip(ip, allow_private_network) {
            return Err(crate::i18n_error::with_params(
                "AI_DNS_PRIVATE_IP_BLOCKED",
                serde_json::json!({ "host": host, "ip": ip.to_string() }),
            ));
        }
        if lan_only_dns && !is_opt_in_private_ip(ip) {
            return Err(crate::i18n_error::code("AI_URL_HTTPS_REQUIRED"));
        }
    }
    Ok(())
}

#[cfg(test)]
fn validate_resolved_ips(
    host: &str,
    ips: impl IntoIterator<Item = IpAddr>,
) -> Result<(), String> {
    validate_resolved_ips_with(host, ips, false, false)
}

fn validate_resolved_addrs_with(
    host: &str,
    addrs: Vec<std::net::SocketAddr>,
    allow_private_network: bool,
    lan_only_dns: bool,
) -> Result<Vec<std::net::SocketAddr>, String> {
    if addrs.is_empty() {
        return Err(crate::i18n_error::with_params(
            "AI_DNS_NO_VALID_IP",
            serde_json::json!({ "host": host }),
        ));
    }
    let filtered = net_guard::filter_tun_dual_stack_addrs(addrs);
    if filtered.is_empty() {
        return Err(crate::i18n_error::with_params(
            "AI_DNS_NO_VALID_IP",
            serde_json::json!({ "host": host }),
        ));
    }
    validate_resolved_ips_with(
        host,
        filtered.iter().map(|addr| addr.ip()),
        allow_private_network,
        lan_only_dns,
    )?;
    Ok(filtered)
}

#[cfg(test)]
fn validate_resolved_addrs(
    host: &str,
    addrs: Vec<std::net::SocketAddr>,
) -> Result<Vec<std::net::SocketAddr>, String> {
    validate_resolved_addrs_with(host, addrs, false, false)
}

type DnsLookupFn = dyn Fn(&str) -> std::io::Result<Vec<std::net::SocketAddr>> + Send + Sync;

struct SafeDnsResolver {
    lookup: Arc<DnsLookupFn>,
    exempt_proxy_hosts: Arc<HashSet<String>>,
    allow_private_network: bool,
    lan_only_dns: bool,
    allow_private_proxy: bool,
}

impl SafeDnsResolver {
    fn system_with_proxy_policy(
        exempt_proxy_hosts: HashSet<String>,
        allow_private_network: bool,
        lan_only_dns: bool,
        allow_private_proxy: bool,
    ) -> Self {
        Self {
            lookup: Arc::new(|host| {
                (host, 0u16)
                    .to_socket_addrs()
                    .map(|iter| iter.collect::<Vec<_>>())
            }),
            exempt_proxy_hosts: Arc::new(exempt_proxy_hosts),
            allow_private_network,
            lan_only_dns,
            allow_private_proxy,
        }
    }

    #[cfg(test)]
    fn with_lookup<F>(f: F) -> Self
    where
        F: Fn(&str) -> std::io::Result<Vec<std::net::SocketAddr>> + Send + Sync + 'static,
    {
        Self {
            lookup: Arc::new(f),
            exempt_proxy_hosts: Arc::new(HashSet::new()),
            allow_private_network: false,
            lan_only_dns: false,
            allow_private_proxy: false,
        }
    }

    #[cfg(test)]
    fn with_lookup_and_proxy_hosts<F>(f: F, exempt_proxy_hosts: HashSet<String>) -> Self
    where
        F: Fn(&str) -> std::io::Result<Vec<std::net::SocketAddr>> + Send + Sync + 'static,
    {
        Self {
            lookup: Arc::new(f),
            exempt_proxy_hosts: Arc::new(exempt_proxy_hosts),
            allow_private_network: false,
            lan_only_dns: false,
            allow_private_proxy: true,
        }
    }

    #[cfg(test)]
    fn with_lookup_and_options<F>(
        f: F,
        exempt_proxy_hosts: HashSet<String>,
        allow_private_network: bool,
    ) -> Self
    where
        F: Fn(&str) -> std::io::Result<Vec<std::net::SocketAddr>> + Send + Sync + 'static,
    {
        Self {
            lookup: Arc::new(f),
            exempt_proxy_hosts: Arc::new(exempt_proxy_hosts),
            allow_private_network,
            lan_only_dns: false,
            allow_private_proxy: allow_private_network,
        }
    }

    #[cfg(test)]
    fn with_lookup_and_lan_only<F>(
        f: F,
        exempt_proxy_hosts: HashSet<String>,
        allow_private_network: bool,
        lan_only_dns: bool,
    ) -> Self
    where
        F: Fn(&str) -> std::io::Result<Vec<std::net::SocketAddr>> + Send + Sync + 'static,
    {
        Self {
            lookup: Arc::new(f),
            exempt_proxy_hosts: Arc::new(exempt_proxy_hosts),
            allow_private_network,
            lan_only_dns,
            allow_private_proxy: allow_private_network,
        }
    }
}

impl reqwest::dns::Resolve for SafeDnsResolver {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let host = name.as_str().to_string();
        let normalized_host = host.trim_end_matches('.').to_ascii_lowercase();
        let is_exempt_proxy = self.exempt_proxy_hosts.contains(&normalized_host);
        let allow_private_network = self.allow_private_network;
        let lan_only_dns = self.lan_only_dns;
        let allow_private_proxy = self.allow_private_proxy;
        let lookup = Arc::clone(&self.lookup);
        Box::pin(async move {
            let lookup_host = host.clone();
            let resolved = tauri::async_runtime::spawn_blocking(move || lookup(&lookup_host))
                .await
                .map_err(|_| {
                    Box::new(SafeDnsError(crate::i18n_error::code("AI_DNS_TASK_ABORTED")))
                        as Box<dyn std::error::Error + Send + Sync>
                })?
                .map_err(|e| {
                    Box::new(SafeDnsError(crate::i18n_error::with_params(
                        "AI_DNS_RESOLVE_FAILED",
                        serde_json::json!({ "host": host, "detail": e.to_string() }),
                    ))) as Box<dyn std::error::Error + Send + Sync>
                })?;
            let validated = if is_exempt_proxy {
                if resolved.is_empty() {
                    return Err(Box::new(SafeDnsError(crate::i18n_error::with_params(
                        "AI_DNS_PROXY_NO_VALID_IP",
                        serde_json::json!({ "host": host }),
                    ))) as Box<dyn std::error::Error + Send + Sync>);
                }
                for addr in &resolved {
                    if !net_guard::is_allowed_proxy_ip(addr.ip(), allow_private_proxy) {
                        return Err(Box::new(SafeDnsError(crate::i18n_error::with_params(
                            "AI_DNS_PRIVATE_IP_BLOCKED",
                            serde_json::json!({ "host": host, "ip": addr.ip().to_string() }),
                        ))) as Box<dyn std::error::Error + Send + Sync>);
                    }
                }
                resolved
            } else {
                validate_resolved_addrs_with(&host, resolved, allow_private_network, lan_only_dns)
                    .map_err(|msg| {
                        Box::new(SafeDnsError(msg)) as Box<dyn std::error::Error + Send + Sync>
                    })?
            };
            let addrs: reqwest::dns::Addrs = Box::new(validated.into_iter());
            Ok(addrs)
        })
    }
}

fn redact_error_text(raw: &str) -> String {
    static RE_URL: OnceLock<regex::Regex> = OnceLock::new();
    let re_url = RE_URL.get_or_init(|| {
        regex::Regex::new(r#"(?i)\b(?:https?|socks5h?|socks4a?|wss?)://(?:\[REDACTED\]|[^\s"'<>)\],;])+"#)
            .expect("valid url regex")
    });
    let out = redact::redact_secrets_in_text(raw);
    let out = re_url.replace_all(&out, "[REDACTED_URL]");

    let mut collapsed = String::with_capacity(out.len().min(MAX_ERROR_DETAIL_CHARS));
    let mut prev_space = true;
    for ch in out.chars() {
        let ch = if ch == '\r' || ch == '\n' || ch == '\t' {
            ' '
        } else if ch.is_control() {
            continue;
        } else {
            ch
        };
        if ch == ' ' {
            if !prev_space {
                collapsed.push(' ');
                prev_space = true;
            }
        } else {
            collapsed.push(ch);
            prev_space = false;
        }
    }
    collapsed.trim().to_string()
}

fn format_std_error_chain(
    head: &str,
    mut source: Option<&(dyn std::error::Error + 'static)>,
) -> String {
    let mut parts: Vec<String> = Vec::new();
    let head_clean = redact_error_text(head);
    if !head_clean.is_empty() {
        parts.push(head_clean);
    }
    for _ in 0..MAX_ERROR_CHAIN_DEPTH {
        let Some(err) = source else {
            break;
        };
        let msg = redact_error_text(&err.to_string());
        if !msg.is_empty() {
            let msg_lower = msg.to_ascii_lowercase();
            let already_present = parts.iter().any(|existing| {
                let ex_lower = existing.to_ascii_lowercase();
                ex_lower == msg_lower || ex_lower.contains(&msg_lower)
            });
            if !already_present {
                parts.push(msg);
            }
        }
        source = err.source();
    }
    let joined = parts.join(": ");
    if joined.chars().count() > MAX_ERROR_DETAIL_CHARS {
        let mut truncated: String = joined.chars().take(MAX_ERROR_DETAIL_CHARS - 3).collect();
        truncated.push_str("...");
        truncated
    } else {
        joined
    }
}

fn format_error_chain(err: &reqwest::Error) -> String {
    let raw_head = err.to_string();
    let head = if let Some(url) = err.url() {
        let suffix = format!(" for url ({url})");
        raw_head.strip_suffix(&suffix).unwrap_or(&raw_head)
    } else {
        raw_head.as_str()
    };
    format_std_error_chain(head, std::error::Error::source(err))
}

fn find_safe_dns_error(err: &reqwest::Error) -> Option<String> {
    let mut current: Option<&(dyn std::error::Error + 'static)> = std::error::Error::source(err);
    while let Some(source) = current {
        if let Some(dns_err) = source.downcast_ref::<SafeDnsError>() {
            return Some(dns_err.0.clone());
        }
        current = source.source();
    }
    None
}

fn classify_reqwest_fault(err: &reqwest::Error, detail: &str) -> &'static str {
    if find_safe_dns_error(err).is_some() {
        return "dns";
    }
    if err.is_timeout() {
        return "timeout";
    }
    let lower = detail.to_ascii_lowercase();
    if lower.contains("tls")
        || lower.contains("ssl")
        || lower.contains("certificate")
        || lower.contains("unknownissuer")
        || lower.contains("invalid peer")
    {
        return "tls";
    }
    if lower.contains("proxy") || lower.contains("socks") {
        return "proxy";
    }
    if lower.contains("dns") || lower.contains("failed to lookup address") {
        return "dns";
    }
    if err.is_connect() || lower.contains("connect") || lower.contains("10061") {
        return "connection";
    }
    "transport"
}

fn format_reqwest_error_sanitized(
    error_code: &str,
    err: reqwest::Error,
    primary_key: Option<&str>,
    extra_keys: &[String],
) -> String {
    if let Some(dns_err) = find_safe_dns_error(&err) {
        return dns_err;
    }
    let detail = sanitize_error_keys(&format_error_chain(&err), primary_key, extra_keys);
    crate::i18n_error::with_detail(error_code, detail)
}

#[cfg(test)]
fn format_reqwest_error(error_code: &str, err: reqwest::Error) -> String {
    format_reqwest_error_sanitized(error_code, err, None, &[])
}

fn allowed_host_suffixes_for_profile(profile_id: &str) -> Option<&'static [&'static str]> {
    match profile_id.trim().to_ascii_lowercase().as_str() {
        "deepseek" => Some(&["deepseek.com"]),
        "openai" => Some(&["openai.com"]),
        "anthropic" => Some(&["anthropic.com"]),
        "google" => Some(&["generativelanguage.googleapis.com"]),
        "qwen" => Some(&["dashscope.aliyuncs.com", "dashscope-intl.aliyuncs.com"]),
        "kimi" => Some(&["moonshot.cn", "moonshot.ai"]),
        "glm" => Some(&["bigmodel.cn", "z.ai"]),
        "siliconflow" => Some(&["siliconflow.cn", "siliconflow.com"]),
        "openrouter" => Some(&["openrouter.ai"]),
        "groq" => Some(&["groq.com"]),
        "xai" => Some(&["x.ai"]),
        "volcengine" => Some(&["volces.com"]),
        "minimax" => Some(&["minimaxi.com", "minimax.io"]),
        "websearch_bocha" => Some(&["bochaai.com"]),
        "websearch_tavily" => Some(&["tavily.com"]),
        "websearch_brave" => Some(&["search.brave.com"]),
        "websearch_serper" => Some(&["serper.dev"]),
        _ => None,
    }
}

fn host_matches_suffix(host: &str, allowed_suffix: &str) -> bool {
    let normalized = host.trim_end_matches('.').to_ascii_lowercase();
    normalized == allowed_suffix
        || (normalized.len() > allowed_suffix.len()
            && normalized.ends_with(allowed_suffix)
            && normalized.as_bytes()[normalized.len() - allowed_suffix.len() - 1] == b'.')
}

fn is_cloud_voice_profile(profile_id: &str) -> bool {
    matches!(
        profile_id.trim().to_ascii_lowercase().as_str(),
        "voice_tts" | "voice_stt"
    )
}

fn validate_profile_host_binding(
    profile_id: Option<&str>,
    url: &reqwest::Url,
) -> Result<(), String> {
    let Some(profile_id) = profile_id else {
        return Ok(());
    };
    if is_cloud_voice_profile(profile_id) {
        if url.scheme() != "https" {
            return Err(crate::i18n_error::code("AI_URL_HTTPS_REQUIRED"));
        }
        let host = url
            .host_str()
            .ok_or_else(|| crate::i18n_error::code("AI_URL_MISSING_HOST"))?;
        if is_loopback_host(url)
            || is_private_lan_hostname(host)
            || parse_literal_ip(host).is_some_and(|ip| is_disallowed_remote_ip(ip, false))
        {
            return Err(crate::i18n_error::with_params(
                "AI_URL_PRIVATE_IP_BLOCKED",
                serde_json::json!({ "ip": host }),
            ));
        }
        return Ok(());
    }
    let Some(allowed_suffixes) = allowed_host_suffixes_for_profile(profile_id) else {
        return Ok(());
    };
    let host = url
        .host_str()
        .ok_or_else(|| crate::i18n_error::code("AI_URL_MISSING_HOST"))?;
    if allowed_suffixes
        .iter()
        .any(|suffix| host_matches_suffix(host, suffix))
    {
        return Ok(());
    }
    Err(crate::i18n_error::with_params(
        "AI_OFFICIAL_HOST_MISMATCH",
        serde_json::json!({
            "profile": profile_id,
            "allowed": allowed_suffixes.join(" / "),
            "host": host,
        }),
    ))
}

pub fn validate_assistant_url_with(
    raw: &str,
    allow_private_network: bool,
) -> Result<reqwest::Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_URL_BYTES {
        return Err(crate::i18n_error::code("AI_URL_EMPTY_OR_TOO_LONG"));
    }
    let parsed = reqwest::Url::parse(trimmed)
        .map_err(|_| crate::i18n_error::code("AI_URL_INVALID"))?;
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(crate::i18n_error::code("AI_URL_EMBEDDED_CREDENTIALS"));
    }
    let Some(host) = parsed.host_str() else {
        return Err(crate::i18n_error::code("AI_URL_MISSING_HOST"));
    };
    if net_guard::is_always_blocked_hostname(host)
        || net_guard::is_wildcard_ip_rebind_hostname(host)
    {
        return Err(crate::i18n_error::with_params(
            "AI_URL_PRIVATE_IP_BLOCKED",
            serde_json::json!({ "ip": host }),
        ));
    }
    match parsed.scheme() {
        "https" => {
            if !is_loopback_host(&parsed) {
                if let Some(ip) = parse_literal_ip(host) {
                    if is_disallowed_remote_ip(ip, allow_private_network)
                        || net_guard::is_tun_fake_ipv4(ip)
                    {
                        return Err(crate::i18n_error::with_params(
                            "AI_URL_PRIVATE_IP_BLOCKED",
                            serde_json::json!({ "ip": ip.to_string() }),
                        ));
                    }
                }
            }
            Ok(parsed)
        }
        "http" if is_loopback_host(&parsed) => Ok(parsed),
        "http" if allow_private_network => {
            if let Some(ip) = parse_literal_ip(host) {
                if is_disallowed_remote_ip(ip, true) || net_guard::is_tun_fake_ipv4(ip) {
                    return Err(crate::i18n_error::with_params(
                        "AI_URL_PRIVATE_IP_BLOCKED",
                        serde_json::json!({ "ip": ip.to_string() }),
                    ));
                }
                if is_opt_in_private_ip(ip) {
                    return Ok(parsed);
                }
                return Err(crate::i18n_error::code("AI_URL_HTTPS_REQUIRED"));
            }
            if is_private_lan_hostname(host) {
                return Ok(parsed);
            }
            Err(crate::i18n_error::code("AI_URL_HTTPS_REQUIRED"))
        }
        "http" => Err(crate::i18n_error::code("AI_URL_HTTPS_REQUIRED")),
        _ => Err(crate::i18n_error::code("AI_URL_UNSUPPORTED_SCHEME")),
    }
}

#[cfg(test)]
pub fn validate_assistant_url(raw: &str) -> Result<reqwest::Url, String> {
    validate_assistant_url_with(raw, false)
}

fn validate_method(raw: &str) -> Result<reqwest::Method, String> {
    match raw.trim().to_ascii_uppercase().as_str() {
        "GET" => Ok(reqwest::Method::GET),
        "POST" => Ok(reqwest::Method::POST),
        _ => Err(crate::i18n_error::code("AI_HTTP_METHOD_UNSUPPORTED")),
    }
}

fn is_hop_by_hop_header(name_lower: &str) -> bool {
    matches!(
        name_lower,
        "host" | "content-length" | "connection" | "transfer-encoding" | "accept-encoding"
    )
}

fn contains_any_sentinel_marker(text: &str) -> bool {
    text.contains(SAVED_KEY_SENTINEL) || text.contains(SAVED_KEY_PREFIX)
}

/// Collects all sentinel tokens inside `text` as `(full_sentinel, Option<profile_id>)` without duplicates.
/// Returns `Err` if a malformed scoped sentinel is found.
fn collect_sentinels_in_str(
    text: &str,
    out: &mut Vec<(String, Option<String>)>,
) -> Result<(), String> {
    let mut pos = 0usize;
    while pos < text.len() {
        let rest = &text[pos..];
        let unscoped_idx = rest.find(SAVED_KEY_SENTINEL);
        let scoped_idx = rest.find(SAVED_KEY_PREFIX);
        match (unscoped_idx, scoped_idx) {
            (None, None) => break,
            (Some(u), None) => {
                let entry = (SAVED_KEY_SENTINEL.to_string(), None);
                if !out.contains(&entry) {
                    out.push(entry);
                }
                pos += u + SAVED_KEY_SENTINEL.len();
            }
            (Some(u), Some(s)) if u <= s => {
                let entry = (SAVED_KEY_SENTINEL.to_string(), None);
                if !out.contains(&entry) {
                    out.push(entry);
                }
                pos += u + SAVED_KEY_SENTINEL.len();
            }
            (_, Some(s)) => {
                let after_prefix = &rest[s + SAVED_KEY_PREFIX.len()..];
                let Some(end_offset) = after_prefix.find(SAVED_KEY_SUFFIX) else {
                    return Err(crate::i18n_error::code("AI_KEY_SENTINEL_INVALID"));
                };
                let profile_id = &after_prefix[..end_offset];
                if !valid_profile_id(profile_id) || is_mcp_prefixed_profile_id(profile_id) {
                    return Err(crate::i18n_error::code("AI_KEY_SENTINEL_PROFILE_INVALID"));
                }
                let full = format!("{SAVED_KEY_PREFIX}{profile_id}{SAVED_KEY_SUFFIX}");
                let entry = (full, Some(profile_id.to_string()));
                if !out.contains(&entry) {
                    out.push(entry);
                }
                pos += s + SAVED_KEY_PREFIX.len() + end_offset + SAVED_KEY_SUFFIX.len();
            }
        }
    }
    Ok(())
}

fn replace_sentinels_in_str(text: &str, replacements: &BTreeMap<String, String>) -> String {
    if replacements.is_empty() || !contains_any_sentinel_marker(text) {
        return text.to_string();
    }
    let mut out = String::with_capacity(text.len());
    let mut pos = 0usize;
    while pos < text.len() {
        let rest = &text[pos..];
        let unscoped_idx = rest.find(SAVED_KEY_SENTINEL);
        let scoped_idx = rest.find(SAVED_KEY_PREFIX);
        match (unscoped_idx, scoped_idx) {
            (None, None) => {
                out.push_str(rest);
                break;
            }
            (Some(u), None) => {
                out.push_str(&rest[..u]);
                if let Some(val) = replacements.get(SAVED_KEY_SENTINEL) {
                    out.push_str(val);
                } else {
                    out.push_str(SAVED_KEY_SENTINEL);
                }
                pos += u + SAVED_KEY_SENTINEL.len();
            }
            (Some(u), Some(s)) if u <= s => {
                out.push_str(&rest[..u]);
                if let Some(val) = replacements.get(SAVED_KEY_SENTINEL) {
                    out.push_str(val);
                } else {
                    out.push_str(SAVED_KEY_SENTINEL);
                }
                pos += u + SAVED_KEY_SENTINEL.len();
            }
            (_, Some(s)) => {
                out.push_str(&rest[..s]);
                let after_prefix = &rest[s + SAVED_KEY_PREFIX.len()..];
                if let Some(end_offset) = after_prefix.find(SAVED_KEY_SUFFIX) {
                    let full_len = SAVED_KEY_PREFIX.len() + end_offset + SAVED_KEY_SUFFIX.len();
                    let full = &rest[s..s + full_len];
                    if let Some(val) = replacements.get(full) {
                        out.push_str(val);
                    } else {
                        out.push_str(full);
                    }
                    pos += s + full_len;
                } else {
                    out.push_str(&rest[s..]);
                    break;
                }
            }
        }
    }
    out
}

fn percent_decode_str(raw: &str) -> Option<String> {
    if !raw.contains('%') {
        return None;
    }
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16);
            let lo = (bytes[i + 2] as char).to_digit(16);
            if let (Some(h), Some(l)) = (hi, lo) {
                out.push(((h << 4) | l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).ok()
}

fn sanitize_error_keys(message: &str, primary: Option<&str>, extra: &[String]) -> String {
    let mut out = sanitize_error(message, primary);
    for key in extra {
        out = sanitize_error(&out, Some(key.as_str()));
    }
    out
}

fn sanitize_error(message: &str, key_value: Option<&str>) -> String {
    let Some(key_value) = key_value else {
        return message.to_string();
    };
    if key_value.is_empty() {
        return message.to_string();
    }
    let mut scrubbed = message.replace(key_value, "[REDACTED]");
    // Also scrub both RFC 3986 percent-encoding and application/x-www-form-urlencoded forms
    // in both uppercase and lowercase hex.
    let mut rfc3986_upper = String::with_capacity(key_value.len());
    let mut rfc3986_lower = String::with_capacity(key_value.len());
    let mut form_upper = String::with_capacity(key_value.len());
    let mut form_lower = String::with_capacity(key_value.len());
    for byte in key_value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            rfc3986_upper.push(byte as char);
            rfc3986_lower.push(byte as char);
        } else {
            use std::fmt::Write as _;
            let _ = write!(rfc3986_upper, "%{byte:02X}");
            let _ = write!(rfc3986_lower, "%{byte:02x}");
        }
        if byte == b' ' {
            form_upper.push('+');
            form_lower.push('+');
        } else if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'*') {
            form_upper.push(byte as char);
            form_lower.push(byte as char);
        } else {
            use std::fmt::Write as _;
            let _ = write!(form_upper, "%{byte:02X}");
            let _ = write!(form_lower, "%{byte:02x}");
        }
    }
    for encoded in [&rfc3986_upper, &rfc3986_lower, &form_upper, &form_lower] {
        if !encoded.is_empty() && encoded.as_str() != key_value {
            scrubbed = scrubbed.replace(encoded.as_str(), "[REDACTED]");
        }
    }
    scrubbed
}

fn prepare_request(
    request: &AssistantHttpRequest,
    mut load_key: impl FnMut(Option<&str>) -> Result<Option<(String, String)>, String>,
) -> Result<PreparedRequest, String> {
    let method = validate_method(&request.method)?;
    let allow_private_network = request.allow_private_network.unwrap_or(false);
    let mut url = validate_assistant_url_with(&request.url, allow_private_network)?;

    let body_bytes: Option<Vec<u8>> = match (&request.body, &request.body_base64) {
        (Some(_), Some(_)) => {
            return Err(crate::i18n_error::code("AI_BODY_CONFLICT"));
        }
        (Some(body), None) => {
            if body.len() > MAX_BODY_BYTES {
                return Err(crate::i18n_error::code("AI_BODY_TOO_LARGE"));
            }
            Some(body.as_bytes().to_vec())
        }
        (None, Some(b64)) => {
            // Base64 expands 3 bytes into 4 chars; cap encoded length before decoding.
            let max_b64_len = (MAX_BODY_BYTES / 3 + 2) * 4;
            if b64.len() > max_b64_len {
                return Err(crate::i18n_error::code("AI_BODY_TOO_LARGE"));
            }
            let decoded = base64::engine::general_purpose::STANDARD
                .decode(b64.trim())
                .map_err(|_| crate::i18n_error::code("AI_BODY_BASE64_INVALID"))?;
            if decoded.len() > MAX_BODY_BYTES {
                return Err(crate::i18n_error::code("AI_BODY_TOO_LARGE"));
            }
            Some(decoded)
        }
        (None, None) => None,
    };

    // Disallow sentinel in non-query parts of the URL (host, path, fragment).
    if contains_any_sentinel_marker(url.path())
        || url.host_str().is_some_and(contains_any_sentinel_marker)
        || url.fragment().is_some_and(contains_any_sentinel_marker)
    {
        return Err(crate::i18n_error::code("AI_KEY_SENTINEL_LOCATION_INVALID"));
    }

    let mut sentinels: Vec<(String, Option<String>)> = Vec::new();
    for (k, v) in url.query_pairs() {
        collect_sentinels_in_str(&k, &mut sentinels)?;
        collect_sentinels_in_str(&v, &mut sentinels)?;
    }
    for v in request.headers.values() {
        collect_sentinels_in_str(v, &mut sentinels)?;
    }

    // Pre-decryption check for every explicit scoped sentinel before accessing the vault.
    let mut requires_public_network = false;
    for (_, profile_id) in &sentinels {
        if let Some(pid) = profile_id.as_deref() {
            if is_mcp_prefixed_profile_id(pid) {
                return Err(crate::i18n_error::code("AI_KEY_SENTINEL_PROFILE_INVALID"));
            }
            if is_cloud_voice_profile(pid) || allowed_host_suffixes_for_profile(pid).is_some() {
                requires_public_network = true;
            }
        }
        validate_profile_host_binding(profile_id.as_deref(), &url)?;
    }

    let mut replacements: BTreeMap<String, String> = BTreeMap::new();
    let mut loaded_keys: Vec<String> = Vec::new();
    for (full_sentinel, profile_id) in &sentinels {
        let Some((resolved_profile_id, found)) = load_key(profile_id.as_deref())? else {
            return Err(crate::i18n_error::code("AI_KEY_NOT_SAVED"));
        };
        if is_mcp_prefixed_profile_id(&resolved_profile_id) {
            return Err(crate::i18n_error::code("AI_KEY_SENTINEL_PROFILE_INVALID"));
        }
        if is_cloud_voice_profile(&resolved_profile_id)
            || allowed_host_suffixes_for_profile(&resolved_profile_id).is_some()
        {
            requires_public_network = true;
        }
        // Enforce host binding against the actual resolved vault entry (closes unscoped sentinel bypass).
        validate_profile_host_binding(Some(&resolved_profile_id), &url)?;
        if !loaded_keys.contains(&found) {
            loaded_keys.push(found.clone());
        }
        replacements.insert(full_sentinel.clone(), found);
    }

    if !replacements.is_empty() {
        let has_query_sentinel = url
            .query_pairs()
            .any(|(k, v)| contains_any_sentinel_marker(&k) || contains_any_sentinel_marker(&v));
        if has_query_sentinel {
            let pairs: Vec<(String, String)> = url
                .query_pairs()
                .map(|(k, v)| {
                    (
                        replace_sentinels_in_str(&k, &replacements),
                        replace_sentinels_in_str(&v, &replacements),
                    )
                })
                .collect();
            url.query_pairs_mut().clear().extend_pairs(pairs);
        }
    }

    let mut headers = Vec::with_capacity(request.headers.len());
    for (name, value) in &request.headers {
        let trimmed_name = name.trim();
        if trimmed_name.is_empty() {
            continue;
        }
        let lower = trimmed_name.to_ascii_lowercase();
        if is_hop_by_hop_header(&lower) {
            continue;
        }
        let resolved_value = replace_sentinels_in_str(value, &replacements);
        // Validate header syntax without echoing the key on error.
        reqwest::header::HeaderName::from_bytes(trimmed_name.as_bytes()).map_err(|_| {
            crate::i18n_error::with_params(
                "AI_HEADER_NAME_INVALID",
                serde_json::json!({ "name": trimmed_name }),
            )
        })?;
        reqwest::header::HeaderValue::from_str(&resolved_value).map_err(|_| {
            crate::i18n_error::with_params(
                "AI_HEADER_VALUE_INVALID",
                serde_json::json!({ "name": trimmed_name }),
            )
        })?;
        headers.push((trimmed_name.to_string(), resolved_value));
    }

    let explicit_timeout_ms = request
        .timeout_ms
        .map(|ms| ms.clamp(MIN_TIMEOUT_MS, MAX_TIMEOUT_MS));
    let timeout_ms = explicit_timeout_ms.unwrap_or(DEFAULT_TIMEOUT_MS);
    let mut keys_iter = loaded_keys.into_iter();
    let key_for_redaction = keys_iter.next();
    let mut extra_keys_for_redaction: Vec<String> = keys_iter.collect();
    let mut push_secret = |val: &str| {
        if !val.is_empty()
            && key_for_redaction.as_deref() != Some(val)
            && !extra_keys_for_redaction.iter().any(|k| k == val)
        {
            extra_keys_for_redaction.push(val.to_string());
        }
    };
    if let Some(ref raw_proxy) = request.proxy_url {
        if let Ok(parsed_proxy) = reqwest::Url::parse(raw_proxy.trim()) {
            let user = parsed_proxy.username();
            if !user.is_empty() {
                push_secret(user);
                if let Some(decoded) = percent_decode_str(user) {
                    push_secret(&decoded);
                }
            }
            if let Some(pass) = parsed_proxy.password() {
                push_secret(pass);
                if let Some(decoded) = percent_decode_str(pass) {
                    push_secret(&decoded);
                }
            }
        }
    }

    Ok(PreparedRequest {
        url,
        method,
        headers,
        body: body_bytes,
        timeout_ms,
        explicit_timeout_ms,
        key_for_redaction,
        extra_keys_for_redaction,
        requires_public_network,
    })
}

fn collect_response_headers(headers: &reqwest::header::HeaderMap) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    for (name, value) in headers {
        let key = name.as_str().to_ascii_lowercase();
        if let Ok(val_str) = value.to_str() {
            out.entry(key)
                .and_modify(|existing: &mut String| {
                    existing.push_str(", ");
                    existing.push_str(val_str);
                })
                .or_insert_with(|| val_str.to_string());
        }
    }
    out
}

async fn execute_prepared(
    client: &reqwest::Client,
    prepared: PreparedRequest,
) -> Result<AssistantHttpResponse, String> {
    let key_ref = prepared.key_for_redaction.as_deref();
    let extra_keys = &prepared.extra_keys_for_redaction;
    let host = prepared.url.host_str().map(str::to_string);
    let started_at = std::time::Instant::now();

    let mut builder = client
        .request(prepared.method, prepared.url)
        .timeout(Duration::from_millis(prepared.timeout_ms));
    for (name, value) in &prepared.headers {
        builder = builder.header(name.as_str(), value.as_str());
    }
    if let Some(body) = prepared.body {
        builder = builder.body(body);
    }

    let mut response = builder.send().await.map_err(|e| {
        let elapsed_ms = started_at.elapsed().as_millis() as u64;
        let chain = sanitize_error_keys(&format_error_chain(&e), key_ref, extra_keys);
        let fault = classify_reqwest_fault(&e, &chain);
        crate::diagnostics::assistant_http_failure(
            "http_request",
            host.as_deref(),
            None,
            elapsed_ms,
            fault,
            Some(&chain),
        );
        format_reqwest_error_sanitized("AI_REQUEST_FAILED", e, key_ref, extra_keys)
    })?;

    let status = response.status().as_u16();
    let headers = collect_response_headers(response.headers());

    let mut buf = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| {
        let elapsed_ms = started_at.elapsed().as_millis() as u64;
        let chain = sanitize_error_keys(&format_error_chain(&e), key_ref, extra_keys);
        crate::diagnostics::assistant_http_failure(
            "http_request",
            host.as_deref(),
            Some(status),
            elapsed_ms,
            "response_read",
            Some(&chain),
        );
        format_reqwest_error_sanitized("AI_RESPONSE_READ_FAILED", e, key_ref, extra_keys)
    })? {
        if buf.len().saturating_add(chunk.len()) > MAX_RESPONSE_BYTES {
            crate::diagnostics::assistant_http_failure(
                "http_request",
                host.as_deref(),
                Some(status),
                started_at.elapsed().as_millis() as u64,
                "response_read",
                Some("response exceeded size limit"),
            );
            return Err(crate::i18n_error::code("AI_RESPONSE_TOO_LARGE"));
        }
        buf.extend_from_slice(&chunk);
    }
    if !(200..300).contains(&status) {
        crate::diagnostics::assistant_http_failure(
            "http_request",
            host.as_deref(),
            Some(status),
            started_at.elapsed().as_millis() as u64,
            "http_error",
            None,
        );
    }
    let body = String::from_utf8_lossy(&buf).into_owned();

    Ok(AssistantHttpResponse {
        status,
        headers,
        body,
    })
}

async fn execute_prepared_stream(
    client: reqwest::Client,
    prepared: PreparedRequest,
    emit: impl FnMut(AssistantStreamEvent) -> bool,
) {
    let stage_timeout = Duration::from_millis(
        prepared.explicit_timeout_ms.unwrap_or(prepared.timeout_ms),
    );
    execute_prepared_stream_with_timeouts(
        client,
        prepared,
        stage_timeout,
        MAX_STREAM_WALL_TIMEOUT,
        emit,
    )
    .await;
}

async fn execute_prepared_stream_with_timeouts(
    client: reqwest::Client,
    prepared: PreparedRequest,
    stage_timeout: Duration,
    max_stream_wall: Duration,
    mut emit: impl FnMut(AssistantStreamEvent) -> bool,
) {
    let key_ref = prepared.key_for_redaction.as_deref();
    let extra_keys = &prepared.extra_keys_for_redaction;
    let host = prepared.url.host_str().map(str::to_string);

    let mut builder = client.request(prepared.method, prepared.url);
    let started_at = Instant::now();
    for (name, value) in &prepared.headers {
        builder = builder.header(name.as_str(), value.as_str());
    }
    if let Some(body) = prepared.body {
        builder = builder.body(body);
    }

    let send_budget = stage_timeout.min(max_stream_wall);
    let mut response = match async_timeout(send_budget, builder.send()).await {
        Ok(Ok(resp)) => resp,
        Ok(Err(e)) => {
            let elapsed_ms = started_at.elapsed().as_millis() as u64;
            let chain = sanitize_error_keys(&format_error_chain(&e), key_ref, extra_keys);
            let fault = classify_reqwest_fault(&e, &chain);
            crate::diagnostics::assistant_http_failure(
                "http_stream",
                host.as_deref(),
                None,
                elapsed_ms,
                fault,
                Some(&chain),
            );
            let msg = format_reqwest_error_sanitized("AI_REQUEST_FAILED", e, key_ref, extra_keys);
            let _ = emit(AssistantStreamEvent::Error { message: msg });
            return;
        }
        Err(()) => {
            let elapsed_ms = started_at.elapsed().as_millis() as u64;
            crate::diagnostics::assistant_http_failure(
                "http_stream",
                host.as_deref(),
                None,
                elapsed_ms,
                "timeout",
                Some("stream response headers timeout"),
            );
            let _ = emit(AssistantStreamEvent::Error {
                message: crate::i18n_error::code("AI_STREAM_TIMEOUT"),
            });
            return;
        }
    };

    let status = response.status().as_u16();
    if !(200..300).contains(&status) {
        crate::diagnostics::assistant_http_failure(
            "http_stream",
            host.as_deref(),
            Some(status),
            started_at.elapsed().as_millis() as u64,
            "http_error",
            None,
        );
    }
    let headers = collect_response_headers(response.headers());
    if !emit(AssistantStreamEvent::Headers { status, headers }) {
        return;
    }

    let mut total_bytes: usize = 0;
    loop {
        let remaining_wall = max_stream_wall.saturating_sub(started_at.elapsed());
        if remaining_wall.is_zero() {
            crate::diagnostics::assistant_http_failure(
                "http_stream",
                host.as_deref(),
                Some(status),
                started_at.elapsed().as_millis() as u64,
                "timeout",
                Some("stream wall timeout"),
            );
            let _ = emit(AssistantStreamEvent::Error {
                message: crate::i18n_error::code("AI_STREAM_TIMEOUT"),
            });
            return;
        }
        let chunk_budget = stage_timeout.min(remaining_wall);
        match async_timeout(chunk_budget, response.chunk()).await {
            Ok(Ok(Some(chunk))) => {
                total_bytes = total_bytes.saturating_add(chunk.len());
                if total_bytes > MAX_STREAM_BYTES {
                    crate::diagnostics::assistant_http_failure(
                        "http_stream",
                        host.as_deref(),
                        Some(status),
                        started_at.elapsed().as_millis() as u64,
                        "stream_read",
                        Some("stream exceeded size limit"),
                    );
                    let _ = emit(AssistantStreamEvent::Error {
                        message: crate::i18n_error::code("AI_STREAM_TOO_LARGE"),
                    });
                    return;
                }
                if !chunk.is_empty() {
                    let encoded = base64::engine::general_purpose::STANDARD.encode(&chunk);
                    if !emit(AssistantStreamEvent::Chunk {
                        data_base64: encoded,
                    }) {
                        return;
                    }
                }
            }
            Ok(Ok(None)) => {
                let _ = emit(AssistantStreamEvent::End);
                return;
            }
            Ok(Err(e)) => {
                let elapsed_ms = started_at.elapsed().as_millis() as u64;
                let chain = sanitize_error_keys(&format_error_chain(&e), key_ref, extra_keys);
                crate::diagnostics::assistant_http_failure(
                    "http_stream",
                    host.as_deref(),
                    Some(status),
                    elapsed_ms,
                    "stream_read",
                    Some(&chain),
                );
                let msg = format_reqwest_error_sanitized(
                    "AI_STREAM_READ_FAILED",
                    e,
                    key_ref,
                    extra_keys,
                );
                let _ = emit(AssistantStreamEvent::Error { message: msg });
                return;
            }
            Err(()) => {
                let detail = if remaining_wall <= stage_timeout {
                    "stream wall timeout"
                } else {
                    "stream chunk idle timeout"
                };
                crate::diagnostics::assistant_http_failure(
                    "http_stream",
                    host.as_deref(),
                    Some(status),
                    started_at.elapsed().as_millis() as u64,
                    "timeout",
                    Some(detail),
                );
                let _ = emit(AssistantStreamEvent::Error {
                    message: crate::i18n_error::code("AI_STREAM_TIMEOUT"),
                });
                return;
            }
        }
    }
}

#[tauri::command]
pub async fn assistant_save_api_key(key: String, app: tauri::AppHandle) -> Result<(), String> {
    let path = app_secret_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || save_key_to_path(&path, &key))
        .await
        .map_err(|_| crate::i18n_error::code("AI_TASK_ABORTED"))?
}

#[tauri::command]
pub async fn assistant_has_api_key(app: tauri::AppHandle) -> Result<bool, String> {
    let path = app_secret_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || has_key_at_path(&path))
        .await
        .map_err(|_| crate::i18n_error::code("AI_TASK_ABORTED"))
}

#[tauri::command]
pub async fn assistant_clear_api_key(app: tauri::AppHandle) -> Result<(), String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| crate::i18n_error::code("APP_DATA_DIR_UNAVAILABLE"))?;
    let main_path = secret_path(&dir);
    let mcp_path = mcp_secret_path(&dir);
    tauri::async_runtime::spawn_blocking(move || {
        clear_key_at_path(&main_path)?;
        clear_key_at_path(&mcp_path)
    })
    .await
    .map_err(|_| crate::i18n_error::code("AI_TASK_ABORTED"))?
}

#[tauri::command]
pub async fn assistant_save_profile_key(
    profile_id: String,
    key: String,
    origin: Option<String>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| crate::i18n_error::code("APP_DATA_DIR_UNAVAILABLE"))?;
    tauri::async_runtime::spawn_blocking(move || {
        if valid_mcp_bearer_profile_id(&profile_id) {
            save_mcp_profile_key_in_dir(&dir, &profile_id, &key, origin.as_deref())
        } else {
            let path = secret_path(&dir);
            save_profile_key_to_path(&path, &profile_id, &key)
        }
    })
    .await
    .map_err(|_| crate::i18n_error::code("AI_TASK_ABORTED"))?
}

#[tauri::command]
pub async fn assistant_clear_profile_key(
    profile_id: String,
    app: tauri::AppHandle,
) -> Result<(), String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| crate::i18n_error::code("APP_DATA_DIR_UNAVAILABLE"))?;
    let main_path = secret_path(&dir);
    let mcp_path = mcp_secret_path(&dir);
    tauri::async_runtime::spawn_blocking(move || {
        if valid_mcp_bearer_profile_id(&profile_id) {
            clear_profile_key_at_path(&mcp_path, &profile_id)?;
        }
        clear_profile_key_at_path(&main_path, &profile_id)
    })
    .await
    .map_err(|_| crate::i18n_error::code("AI_TASK_ABORTED"))?
}

#[tauri::command]
pub async fn assistant_list_saved_key_profiles(
    app: tauri::AppHandle,
) -> Result<Vec<String>, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| crate::i18n_error::code("APP_DATA_DIR_UNAVAILABLE"))?;
    let main_path = secret_path(&dir);
    let mcp_path = mcp_secret_path(&dir);
    tauri::async_runtime::spawn_blocking(move || {
        let mut set: std::collections::BTreeSet<String> =
            list_saved_key_profiles_at_path(&main_path)?
                .into_iter()
                .collect();
        for id in list_saved_key_profiles_at_path(&mcp_path)? {
            set.insert(id);
        }
        Ok(set.into_iter().collect())
    })
    .await
    .map_err(|_| crate::i18n_error::code("AI_TASK_ABORTED"))?
}

#[tauri::command]
pub fn assistant_list_env_key_profiles() -> Result<BTreeMap<String, String>, String> {
    Ok(list_env_key_profiles_with(|name| std::env::var(name).ok()))
}

#[tauri::command]
pub async fn assistant_migrate_legacy_key(
    profile_id: String,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    let path = app_secret_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || migrate_legacy_key_at_path(&path, &profile_id))
        .await
        .map_err(|_| crate::i18n_error::code("AI_TASK_ABORTED"))?
}

#[tauri::command]
pub async fn assistant_http_request(
    request: AssistantHttpRequest,
    request_id: Option<String>,
    state: tauri::State<'_, AssistantProxyState>,
    app: tauri::AppHandle,
) -> Result<AssistantHttpResponse, String> {
    let clean_request_id = match request_id {
        Some(id) => {
            let Some(id) = normalize_request_id(&id) else {
                return Err(crate::i18n_error::code("AI_REQUEST_ID_INVALID"));
            };
            if state.take_early_cancel(&id)? {
                return Err(crate::i18n_error::code("AI_REQUEST_ABORTED"));
            }
            Some(id)
        }
        None => None,
    };
    let net_options = RequestNetworkOptions::from_request(&request).map_err(|err| {
        let host = reqwest::Url::parse(request.url.trim())
            .ok()
            .and_then(|u| u.host_str().map(str::to_string));
        crate::diagnostics::assistant_http_failure(
            "http_request",
            host.as_deref(),
            None,
            0,
            "proxy",
            Some(&redact_error_text(&err)),
        );
        err
    })?;
    let path = app_secret_path(&app)?;
    state
        .execute_request_cancellable(clean_request_id, net_options, move || {
            prepare_request(&request, |profile| {
                load_profile_key_with_env_fallback(&path, profile)
            })
        })
        .await
}

#[tauri::command]
pub async fn assistant_http_stream(
    request_id: String,
    request: AssistantHttpRequest,
    on_event: Channel<AssistantStreamEvent>,
    state: tauri::State<'_, AssistantProxyState>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    let Some(request_id) = normalize_request_id(&request_id) else {
        return Err(crate::i18n_error::code("AI_STREAM_REQUEST_ID_INVALID"));
    };
    if state.take_early_cancel(&request_id)? {
        let _ = on_event.send(AssistantStreamEvent::Error {
            message: crate::i18n_error::code("AI_REQUEST_ABORTED"),
        });
        return Ok(());
    }
    let net_options = RequestNetworkOptions::from_request(&request).map_err(|err| {
        let host = reqwest::Url::parse(request.url.trim())
            .ok()
            .and_then(|u| u.host_str().map(str::to_string));
        crate::diagnostics::assistant_http_failure(
            "http_stream",
            host.as_deref(),
            None,
            0,
            "proxy",
            Some(&redact_error_text(&err)),
        );
        err
    })?;
    let path = app_secret_path(&app)?;
    state.start_stream_cancellable(
        request_id,
        net_options,
        move || {
            prepare_request(&request, |profile| {
                load_profile_key_with_env_fallback(&path, profile)
            })
        },
        move |evt| on_event.send(evt).is_ok(),
    )
}

#[tauri::command]
pub fn assistant_http_cancel(
    request_id: String,
    state: tauri::State<'_, AssistantProxyState>,
) -> Result<bool, String> {
    let Some(request_id) = normalize_request_id(&request_id) else {
        return Ok(false);
    };
    Ok(state.cancel(&request_id))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read as _;

    #[test]
    fn url_validation_allows_https_and_loopback_http_only() {
        for ok_url in [
            "https://api.openai.com/v1/chat/completions",
            "https://api.deepseek.com/v1/chat/completions",
            "https://api.anthropic.com/v1/messages",
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=__TENNO_SAVED_KEY__",
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?key=__TENNO_SAVED_KEY:google__&alt=sse",
            "http://127.0.0.1:11434/v1/chat/completions",
            "http://localhost:1234/v1/models",
            "http://[::1]:11434/v1/chat/completions",
        ] {
            assert!(
                validate_assistant_url(ok_url).is_ok(),
                "expected allowed URL: {ok_url}"
            );
        }

        for bad_url in [
            "",
            "   ",
            "not-a-url",
            "http://example.com/v1/chat/completions",
            "http://api.openai.com/v1/chat/completions",
            "http://192.168.1.50:11434/v1/models",
            "file:///C:/Windows/System32/drivers/etc/hosts",
            "ftp://example.com/model",
            "https://user:pass@api.openai.com/v1/chat/completions",
            "javascript:alert(1)",
        ] {
            assert!(
                validate_assistant_url(bad_url).is_err(),
                "expected rejected URL: {bad_url}"
            );
        }
    }

    #[test]
    fn method_validation_only_allows_get_and_post() {
        assert_eq!(validate_method("POST").unwrap(), reqwest::Method::POST);
        assert_eq!(validate_method("get").unwrap(), reqwest::Method::GET);
        for bad in ["PUT", "DELETE", "PATCH", "HEAD", "OPTIONS", ""] {
            assert!(
                validate_method(bad).is_err(),
                "expected rejected method: {bad}"
            );
        }
    }

    #[test]
    fn sentinel_substitution_supports_legacy_and_scoped_profiles() {
        const SECRET: &str = "sk-test-super-secret-value-9988";
        let mut headers = BTreeMap::new();
        headers.insert(
            "Authorization".to_string(),
            "Bearer __TENNO_SAVED_KEY:deepseek__".to_string(),
        );
        headers.insert("Host".to_string(), "evil.example".to_string());

        let req = AssistantHttpRequest {
            url: "https://api.deepseek.com/v1/chat/completions".to_string(),
            method: "POST".to_string(),
            headers,
            body: Some("{\"stream\":true}".to_string()),
            body_base64: None,
            timeout_ms: Some(15_000),
            ..Default::default()
        };

        let mut requested_profile = None;
        let prepared = prepare_request(&req, |profile| {
            requested_profile = profile.map(str::to_string);
            Ok(Some((
                profile.unwrap_or("default").to_string(),
                SECRET.to_string(),
            )))
        })
        .unwrap();
        assert_eq!(requested_profile.as_deref(), Some("deepseek"));
        assert_eq!(prepared.timeout_ms, 15_000);
        assert!(!prepared
            .headers
            .iter()
            .any(|(k, _)| k.eq_ignore_ascii_case("host")));
        assert_eq!(
            prepared
                .headers
                .iter()
                .find(|(k, _)| k == "Authorization")
                .map(|(_, v)| v.as_str()),
            Some("Bearer sk-test-super-secret-value-9988")
        );

        let sanitized = sanitize_error(
            &format!("request failed for https://example.com?key={SECRET}"),
            Some(SECRET),
        );
        assert!(!sanitized.contains(SECRET));
        assert!(sanitized.contains("[REDACTED]"));
    }

    #[test]
    fn sentinel_errors_cleanly_when_missing_key_or_in_path() {
        let mut headers = BTreeMap::new();
        headers.insert(
            "Authorization".into(),
            format!("Bearer {SAVED_KEY_SENTINEL}"),
        );
        let req = AssistantHttpRequest {
            url: "https://api.deepseek.com/v1/chat/completions".into(),
            method: "POST".into(),
            headers,
            body: None,
            body_base64: None,
            timeout_ms: None,
            ..Default::default()
        };
        let err = prepare_request(&req, |_| Ok(None)).err().unwrap();
        assert_eq!(err, "ERR::AI_KEY_NOT_SAVED");

        let path_req = AssistantHttpRequest {
            url: format!("https://api.deepseek.com/{SAVED_KEY_PREFIX}deepseek{SAVED_KEY_SUFFIX}/v1"),
            method: "GET".into(),
            headers: BTreeMap::new(),
            body: None,
            body_base64: None,
            timeout_ms: None,
            ..Default::default()
        };
        assert!(prepare_request(&path_req, |_| Ok(Some(("deepseek".into(), "sk-abc".into())))).is_err());
    }

    #[test]
    fn local_request_without_sentinel_does_not_require_saved_key() {
        let req = AssistantHttpRequest {
            url: "http://127.0.0.1:11434/v1/chat/completions".into(),
            method: "POST".into(),
            headers: BTreeMap::new(),
            body: Some("{}".into()),
            body_base64: None,
            timeout_ms: None,
            ..Default::default()
        };
        let prepared = prepare_request(&req, |_| {
            panic!("should not load saved key when sentinel is absent")
        })
        .unwrap();
        assert_eq!(prepared.timeout_ms, DEFAULT_TIMEOUT_MS);
        assert!(prepared.key_for_redaction.is_none());
    }

    #[cfg(windows)]
    #[test]
    fn dpapi_v2_multi_profile_isolation_and_v1_migration() {
        let directory = std::env::temp_dir().join(format!(
            "tennoledger-assistant-vault-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let file = secret_path(&directory);
        std::fs::create_dir_all(&directory).unwrap();

        // Simulate legacy TLAI1 file on disk and verify seamless migration.
        let legacy_plain = serde_json::to_vec(&SavedKeyRecordV1 {
            key: "sk-legacy-deepseek-2026".into(),
        })
        .unwrap();
        let mut legacy_bytes = SECRET_MAGIC_V1.to_vec();
        legacy_bytes.extend(protect(&legacy_plain, false).unwrap());
        std::fs::write(&file, &legacy_bytes).unwrap();

        assert_eq!(
            list_saved_key_profiles_at_path(&file).unwrap(),
            vec![LEGACY_PROFILE_ID.to_string()]
        );
        assert!(migrate_legacy_key_at_path(&file, "deepseek").unwrap());
        assert!(!migrate_legacy_key_at_path(&file, "deepseek").unwrap());
        assert_eq!(
            load_profile_key_from_path(&file, Some("deepseek"))
                .unwrap()
                .as_deref(),
            Some("sk-legacy-deepseek-2026")
        );
        // Must never cross-leak deepseek key to openai profile.
        assert!(load_profile_key_from_path(&file, Some("openai"))
            .unwrap()
            .is_none());

        // Save second independent profile key.
        save_profile_key_to_path(&file, "openai", "sk-openai-isolated-key").unwrap();
        let disk_bytes = std::fs::read(&file).unwrap();
        assert!(disk_bytes.starts_with(SECRET_MAGIC_V2));
        assert!(!disk_bytes
            .windows("sk-openai-isolated-key".len())
            .any(|w| w == b"sk-openai-isolated-key"));

        assert_eq!(
            list_saved_key_profiles_at_path(&file).unwrap(),
            vec!["deepseek".to_string(), "openai".to_string()]
        );
        assert_eq!(
            load_profile_key_from_path(&file, Some("openai"))
                .unwrap()
                .as_deref(),
            Some("sk-openai-isolated-key")
        );

        // Clearing one profile leaves the other intact.
        clear_profile_key_at_path(&file, "deepseek").unwrap();
        assert!(load_profile_key_from_path(&file, Some("deepseek"))
            .unwrap()
            .is_none());
        assert_eq!(
            load_profile_key_from_path(&file, Some("openai"))
                .unwrap()
                .as_deref(),
            Some("sk-openai-isolated-key")
        );

        clear_profile_key_at_path(&file, "openai").unwrap();
        assert!(!has_key_at_path(&file));
        let _ = std::fs::remove_dir_all(&directory);
    }

    #[test]
    fn async_stream_preserves_split_multibyte_utf8_chunks() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();

        let payload = "data: {\"text\":\"指挥官，奥迪斯流式传输正常！\"}\n\ndata: [DONE]\n\n";
        let payload_bytes = payload.as_bytes().to_vec();
        let split_at = payload.find('指').unwrap() + 1; // intentionally cut inside a 3-byte UTF-8 char

        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut req_buf = [0u8; 1024];
            let _ = stream.read(&mut req_buf);
            let header = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n";
            stream.write_all(header.as_bytes()).unwrap();
            let part1 = &payload_bytes[..split_at];
            let part2 = &payload_bytes[split_at..];
            write!(stream, "{:x}\r\n", part1.len()).unwrap();
            stream.write_all(part1).unwrap();
            stream.write_all(b"\r\n").unwrap();
            stream.flush().unwrap();
            std::thread::sleep(Duration::from_millis(20));
            write!(stream, "{:x}\r\n", part2.len()).unwrap();
            stream.write_all(part2).unwrap();
            stream.write_all(b"\r\n0\r\n\r\n").unwrap();
            stream.flush().unwrap();
        });

        let req = AssistantHttpRequest {
            url: format!("http://{addr}/v1/chat/completions"),
            method: "POST".into(),
            headers: BTreeMap::new(),
            body: Some("{}".into()),
            body_base64: None,
            timeout_ms: Some(10_000),
            ..Default::default()
        };
        let prepared = prepare_request(&req, |_| Ok(None)).unwrap();

        let rt = tauri::async_runtime::handle();
        let events = rt.block_on(async move {
            let client = reqwest::Client::builder()
                .no_proxy()
                .connect_timeout(Duration::from_secs(5))
                .build()
                .unwrap();
            let mut collected = Vec::new();
            execute_prepared_stream(client, prepared, |evt| {
                collected.push(evt);
                true
            })
            .await;
            collected
        });

        server.join().unwrap();

        assert!(matches!(
            events.first(),
            Some(AssistantStreamEvent::Headers { status: 200, .. })
        ));
        assert!(matches!(events.last(), Some(AssistantStreamEvent::End)));

        let mut reconstructed = Vec::new();
        for evt in &events {
            if let AssistantStreamEvent::Chunk { data_base64 } = evt {
                reconstructed.extend(
                    base64::engine::general_purpose::STANDARD
                        .decode(data_base64)
                        .unwrap(),
                );
            }
        }
        assert_eq!(String::from_utf8(reconstructed).unwrap(), payload);
    }

    #[test]
    fn ssrf_guard_rejects_private_link_local_cgnat_multicast_unspecified_and_dns_rebind() {
        // Explicit loopback HTTP/HTTPS remain allowed for Ollama / LM Studio / local SearXNG.
        for allowed in [
            "http://127.0.0.1:11434/v1/chat/completions",
            "https://127.0.0.1:8443/v1/models",
            "http://localhost:1234/v1/models",
            "https://localhost:8443/v1/models",
            "http://[::1]:11434/v1/models",
            "https://[::1]:8443/v1/models",
            "https://1.1.1.1/v1/chat/completions",
            "https://[2606:4700:4700::1111]/v1/chat/completions",
        ] {
            assert!(
                validate_assistant_url(allowed).is_ok(),
                "expected allowed URL: {allowed}"
            );
        }

        // Literal private / link-local / CGNAT / multicast / unspecified / non-127.0.0.1 loopback IPs are rejected.
        for blocked in [
            "https://10.0.0.1/v1/chat/completions",
            "https://172.16.0.1/v1/chat/completions",
            "https://172.31.255.254/v1/chat/completions",
            "https://192.168.1.1/v1/chat/completions",
            "https://169.254.169.254/latest/meta-data/",
            "https://100.64.0.1/v1/models",
            "https://100.127.255.254/v1/models",
            "https://127.0.0.2/v1/models",
            "https://0.0.0.0/v1/models",
            "https://0.1.2.3/v1/models",
            "https://224.0.0.1/v1/models",
            "https://240.0.0.1/v1/models",
            "https://[fc00::1]/v1/models",
            "https://[fd12:3456:789a::1]/v1/models",
            "https://[fe80::1]/v1/models",
            "https://[::]/v1/models",
            "https://[ff02::1]/v1/models",
            "https://[::ffff:169.254.169.254]/latest/meta-data/",
            "https://[::ffff:10.0.0.1]/v1/models",
        ] {
            assert!(
                validate_assistant_url(blocked).is_err(),
                "expected SSRF guard to reject literal URL: {blocked}"
            );
        }

        // DNS-resolved private / loopback / link-local / CGNAT / IPv6 internal IPs are rejected,
        // even when mixed with a valid public IP.
        let public_v4: IpAddr = "93.184.216.34".parse().unwrap();
        let public_v6: IpAddr = "2606:2800:220:1:248:1893:25c8:1946".parse().unwrap();
        assert!(validate_resolved_ips("api.example.com", [public_v4, public_v6]).is_ok());

        for bad_ip_str in [
            "10.0.0.5",
            "172.20.10.2",
            "192.168.0.1",
            "169.254.169.254",
            "100.64.1.1",
            "127.0.0.1",
            "0.0.0.0",
            "224.0.0.251",
            "fc00::1",
            "fe80::1",
            "::1",
            "::",
            "::ffff:127.0.0.1",
        ] {
            let bad_ip: IpAddr = bad_ip_str.parse().unwrap();
            assert!(
                validate_resolved_ips("rebind.evil.example", [public_v4, bad_ip]).is_err(),
                "expected resolved IP {bad_ip_str} to be rejected"
            );
        }
    }

    #[test]
    fn profile_key_host_binding_allows_official_hosts_and_rejects_cross_host() {
        let make_req = |url: &str, profile: &str| {
            let mut headers = BTreeMap::new();
            headers.insert(
                "Authorization".to_string(),
                format!("Bearer {SAVED_KEY_PREFIX}{profile}{SAVED_KEY_SUFFIX}"),
            );
            AssistantHttpRequest {
                url: url.to_string(),
                method: "POST".to_string(),
                headers,
                body: Some("{}".to_string()),
                body_base64: None,
                timeout_ms: None,
                ..Default::default()
            }
        };

        for (profile, url) in [
            ("deepseek", "https://api.deepseek.com/v1/chat/completions"),
            ("openai", "https://api.openai.com/v1/chat/completions"),
            ("anthropic", "https://api.anthropic.com/v1/messages"),
            (
                "google",
                "https://generativelanguage.googleapis.com/v1beta/models/gemini:generateContent",
            ),
            ("qwen", "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions"),
            ("qwen", "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions"),
            ("kimi", "https://api.moonshot.cn/v1/chat/completions"),
            ("kimi", "https://api.moonshot.ai/v1/chat/completions"),
            ("glm", "https://open.bigmodel.cn/api/paas/v4/chat/completions"),
            ("glm", "https://api.z.ai/api/paas/v4/chat/completions"),
            ("siliconflow", "https://api.siliconflow.cn/v1/chat/completions"),
            ("siliconflow", "https://api.siliconflow.com/v1/chat/completions"),
            ("openrouter", "https://openrouter.ai/api/v1/chat/completions"),
            ("groq", "https://api.groq.com/openai/v1/chat/completions"),
            ("xai", "https://api.x.ai/v1/chat/completions"),
            ("volcengine", "https://ark.cn-beijing.volces.com/api/v3/chat/completions"),
            ("minimax", "https://api.minimaxi.com/v1/chat/completions"),
            ("minimax", "https://api.minimax.io/v1/chat/completions"),
            ("websearch_bocha", "https://api.bochaai.com/v1/web-search"),
            ("websearch_tavily", "https://api.tavily.com/search"),
            ("websearch_brave", "https://api.search.brave.com/res/v1/web/search"),
            ("websearch_serper", "https://google.serper.dev/search"),
            // Custom / local / unknown profiles remain allowed on any validated HTTPS or loopback URL.
            ("custom", "https://relay.example.org/v1/chat/completions"),
            ("ollama", "http://127.0.0.1:11434/v1/chat/completions"),
            ("lmstudio", "http://localhost:1234/v1/chat/completions"),
            ("my_self_hosted_01", "https://llm.internal-public.example/v1/chat/completions"),
        ] {
            let req = make_req(url, profile);
            assert!(
                prepare_request(&req, |p| Ok(Some((p.unwrap_or("default").into(), "sk-valid-key".into())))).is_ok(),
                "expected profile '{profile}' to be allowed for {url}"
            );
        }

        for (profile, bad_url) in [
            ("openai", "https://api.deepseek.com/v1/chat/completions"),
            ("deepseek", "https://evil-deepseek.com/v1/chat/completions"),
            ("deepseek", "https://deepseek.com.evil.example/v1/chat/completions"),
            ("google", "https://evil.googleapis.com/v1beta/models"),
            ("openai", "http://127.0.0.1:11434/v1/chat/completions"),
            ("OpenAI", "https://attacker.example/steal"),
            ("websearch_tavily", "https://evil.example/search"),
            ("websearch_serper", "https://notserper.dev/search"),
        ] {
            let req = make_req(bad_url, profile);
            let err = prepare_request(&req, |_| {
                panic!("must reject cross-host profile key before decrypting vault")
            })
            .err()
            .unwrap_or_else(|| panic!("expected rejection for profile '{profile}' on {bad_url}"));
            assert!(
                err.starts_with("ERR::AI_OFFICIAL_HOST_MISMATCH::"),
                "unexpected error message: {err}"
            );
        }
    }

    #[test]
    fn async_http_request_reuses_client_for_chunked_loopback_response() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();

        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut req_buf = [0u8; 1024];
            let _ = stream.read(&mut req_buf);
            let body = "{\"ok\":true,\"msg\":\"异步复用客户端正常\"}";
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            stream.write_all(resp.as_bytes()).unwrap();
            stream.flush().unwrap();
        });

        let req = AssistantHttpRequest {
            url: format!("http://{addr}/v1/models"),
            method: "GET".into(),
            headers: BTreeMap::new(),
            body: None,
            body_base64: None,
            timeout_ms: Some(10_000),
            ..Default::default()
        };
        let prepared = prepare_request(&req, |_| Ok(None)).unwrap();

        let rt = tauri::async_runtime::handle();
        let resp = rt.block_on(async move {
            let client = reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(5))
                .build()
                .unwrap();
            execute_prepared(&client, prepared).await.unwrap()
        });

        server.join().unwrap();
        assert_eq!(resp.status, 200);
        assert_eq!(resp.body, "{\"ok\":true,\"msg\":\"异步复用客户端正常\"}");
    }

    #[cfg(windows)]
    #[test]
    fn unscoped_sentinel_enforces_resolved_official_profile_host_binding() {
        let directory = std::env::temp_dir().join(format!(
            "tennoledger-assistant-hostbind-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let file = secret_path(&directory);
        std::fs::create_dir_all(&directory).unwrap();
        save_profile_key_to_path(&file, "openai", "sk-openai-only-secret-1234").unwrap();

        let make_unscoped_req = |url: &str| {
            let mut headers = BTreeMap::new();
            headers.insert(
                "Authorization".to_string(),
                format!("Bearer {SAVED_KEY_SENTINEL}"),
            );
            AssistantHttpRequest {
                url: url.to_string(),
                method: "POST".to_string(),
                headers,
                body: Some("{}".to_string()),
                body_base64: None,
                timeout_ms: None,
                ..Default::default()
            }
        };

        // Attacker host must be rejected even with unscoped sentinel when vault resolves to "openai".
        let evil_req = make_unscoped_req("https://attacker.example/steal");
        let err = prepare_request(&evil_req, |profile| {
            load_profile_key_with_id_from_path(&file, profile)
        })
        .err()
        .expect("unscoped sentinel resolving to openai must be rejected on attacker host");
        assert!(err.starts_with("ERR::AI_OFFICIAL_HOST_MISMATCH::"));

        // Loopback host must also be rejected when unscoped sentinel resolves to official "openai".
        let loopback_req = make_unscoped_req("http://127.0.0.1:9999/steal");
        assert!(prepare_request(&loopback_req, |profile| {
            load_profile_key_with_id_from_path(&file, profile)
        })
        .is_err());

        // Official host still succeeds with unscoped sentinel.
        let ok_req = make_unscoped_req("https://api.openai.com/v1/chat/completions");
        let prepared = prepare_request(&ok_req, |profile| {
            load_profile_key_with_id_from_path(&file, profile)
        })
        .unwrap();
        assert_eq!(
            prepared
                .headers
                .iter()
                .find(|(k, _)| k == "Authorization")
                .map(|(_, v)| v.as_str()),
            Some("Bearer sk-openai-only-secret-1234")
        );

        let _ = std::fs::remove_dir_all(&directory);
    }

    #[test]
    fn safe_dns_resolver_validates_in_single_pass_and_fails_closed() {
        use reqwest::dns::Resolve as _;
        use std::net::SocketAddr;
        use std::str::FromStr as _;
        use std::sync::atomic::AtomicUsize;

        let rt = tauri::async_runtime::handle();

        // 1. Public IP succeeds in exactly one lookup and returns the exact validated SocketAddr.
        let calls = Arc::new(AtomicUsize::new(0));
        let calls_clone = Arc::clone(&calls);
        let public_addr: SocketAddr = "93.184.216.34:0".parse().unwrap();
        let resolver = SafeDnsResolver::with_lookup(move |_| {
            calls_clone.fetch_add(1, Ordering::SeqCst);
            Ok(vec![public_addr])
        });
        let name = reqwest::dns::Name::from_str("api.example.com").unwrap();
        let resolved: Vec<SocketAddr> = rt
            .block_on(resolver.resolve(name))
            .unwrap()
            .collect();
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(resolved, vec![public_addr]);

        // 2. Mixed public + private IP is rejected.
        let mixed_resolver = SafeDnsResolver::with_lookup(|_| {
            Ok(vec![
                "93.184.216.34:0".parse().unwrap(),
                "10.0.0.5:0".parse().unwrap(),
            ])
        });
        let name = reqwest::dns::Name::from_str("rebind.evil.example").unwrap();
        let err = rt.block_on(mixed_resolver.resolve(name)).err().unwrap();
        assert!(err.to_string().contains("ERR::AI_DNS_PRIVATE_IP_BLOCKED"));

        // 3. Literal "localhost" allows loopback, but non-localhost resolving to loopback is rejected.
        let loopback_resolver =
            SafeDnsResolver::with_lookup(|_| Ok(vec!["127.0.0.1:0".parse().unwrap()]));
        let localhost_name = reqwest::dns::Name::from_str("localhost").unwrap();
        let localhost_addrs: Vec<SocketAddr> = rt
            .block_on(loopback_resolver.resolve(localhost_name))
            .unwrap()
            .collect();
        assert_eq!(localhost_addrs, vec!["127.0.0.1:0".parse().unwrap()]);

        let spoof_name = reqwest::dns::Name::from_str("localhost.evil.example").unwrap();
        assert!(rt.block_on(loopback_resolver.resolve(spoof_name)).is_err());

        // 4. DNS error and empty answer both fail closed.
        let err_resolver = SafeDnsResolver::with_lookup(|_| {
            Err(std::io::Error::new(
                std::io::ErrorKind::Other,
                "SERVFAIL",
            ))
        });
        let fail_name = reqwest::dns::Name::from_str("servfail.example").unwrap();
        assert!(rt.block_on(err_resolver.resolve(fail_name)).is_err());

        let empty_resolver = SafeDnsResolver::with_lookup(|_| Ok(Vec::new()));
        let empty_name = reqwest::dns::Name::from_str("empty.example").unwrap();
        assert!(rt.block_on(empty_resolver.resolve(empty_name)).is_err());

        // 5. End-to-end reqwest client using SafeDnsResolver rejects DNS rebinding in a single lookup.
        let rebind_calls = Arc::new(AtomicUsize::new(0));
        let rebind_calls_clone = Arc::clone(&rebind_calls);
        let rebind_resolver = SafeDnsResolver::with_lookup(move |_| {
            rebind_calls_clone.fetch_add(1, Ordering::SeqCst);
            Ok(vec!["127.0.0.1:0".parse().unwrap()])
        });
        let req = AssistantHttpRequest {
            url: "https://rebind.evil.example/v1/chat/completions".into(),
            method: "POST".into(),
            headers: BTreeMap::new(),
            body: Some("{}".into()),
            body_base64: None,
            timeout_ms: Some(5_000),
            ..Default::default()
        };
        let prepared = prepare_request(&req, |_| Ok(None)).unwrap();
        let err = rt.block_on(async move {
            let client = reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .dns_resolver(Arc::new(rebind_resolver))
                .build()
                .unwrap();
            execute_prepared(&client, prepared).await.unwrap_err()
        });
        assert_eq!(rebind_calls.load(Ordering::SeqCst), 1);
        assert!(
            err.starts_with("ERR::AI_DNS_PRIVATE_IP_BLOCKED::"),
            "expected security error, got: {err}"
        );
    }

    #[test]
    fn early_cancel_tombstone_prevents_stream_spawn_and_active_cancel_aborts() {
        let state = AssistantProxyState::new().unwrap();

        // Cancel before register_stream records a tombstone and suppresses spawn.
        assert!(!state.cancel("req-early-1"));
        let mut spawned = false;
        let started = state
            .register_stream("req-early-1".into(), |_guard| {
                spawned = true;
                tauri::async_runtime::spawn(async {})
            })
            .unwrap();
        assert!(!started);
        assert!(!spawned);

        // Pre-prepare check also consumes tombstone.
        assert!(!state.cancel("req-early-2"));
        assert!(state.take_early_cancel("req-early-2").unwrap());
        assert!(!state.take_early_cancel("req-early-2").unwrap());

        // Active stream cancellation aborts the registered task and returns true.
        let rt = tauri::async_runtime::handle();
        let registered = rt.block_on(async {
            let started = state
                .register_stream("req-active-1".into(), |guard| {
                    tauri::async_runtime::spawn(async move {
                        let _guard = guard;
                        std::future::pending::<()>().await;
                    })
                })
                .unwrap();
            assert!(started);
            state.cancel("req-active-1")
        });
        assert!(registered);
    }

    #[cfg(windows)]
    #[test]
    fn vault_lock_serializes_concurrent_save_has_and_clear() {
        let directory = std::env::temp_dir().join(format!(
            "tennoledger-assistant-race-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let file = Arc::new(secret_path(&directory));
        std::fs::create_dir_all(&directory).unwrap();

        let mut threads = Vec::new();
        for idx in 0..4 {
            let file_clone = Arc::clone(&file);
            threads.push(std::thread::spawn(move || {
                for iter in 0..10 {
                    let profile = format!("custom_{idx}");
                    let key = format!("sk-concurrent-{idx}-{iter}");
                    save_profile_key_to_path(&file_clone, &profile, &key).unwrap();
                    let _ = has_key_at_path(&file_clone);
                    if iter % 3 == 0 {
                        clear_key_at_path(&file_clone).unwrap();
                    }
                }
            }));
        }
        for handle in threads {
            handle.join().unwrap();
        }
        save_profile_key_to_path(&file, "custom_final", "sk-final-ok").unwrap();
        assert!(has_key_at_path(&file));
        assert_eq!(
            load_profile_key_from_path(&file, Some("custom_final"))
                .unwrap()
                .as_deref(),
            Some("sk-final-ok")
        );
        clear_key_at_path(&file).unwrap();
        assert!(!has_key_at_path(&file));
        let _ = std::fs::remove_dir_all(&directory);
    }

    #[cfg(windows)]
    #[test]
    fn dpapi_empty_slice_roundtrip_is_safe() {
        let cipher = protect(&[], false).unwrap();
        let plain = protect(&cipher, true).unwrap();
        assert!(plain.is_empty());
    }

    #[test]
    fn sanitize_error_redacts_raw_and_url_encoded_secrets() {
        let secret = "sk-abc+def/ghi=jkl mno";
        let message = "failed https://api.example.com?a=sk-abc+def/ghi=jkl mno&b=sk-abc%2Bdef%2Fghi%3Djkl%20mno&c=sk-abc%2Bdef%2Fghi%3Djkl+mno&d=sk-abc%2bdef%2fghi%3djkl%20mno&e=sk-abc%2bdef%2fghi%3djkl+mno";
        let scrubbed = sanitize_error(message, Some(secret));
        assert!(!scrubbed.contains("sk-abc"));
        assert_eq!(scrubbed.matches("[REDACTED]").count(), 5);
    }

    #[test]
    fn execute_prepared_blocks_redirects_and_enforces_max_response_bytes() {
        // 1. Redirect is returned as 302 directly without following.
        let redirect_listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let redirect_addr = redirect_listener.local_addr().unwrap();
        let redirect_server = std::thread::spawn(move || {
            let (mut stream, _) = redirect_listener.accept().unwrap();
            let mut req_buf = [0u8; 1024];
            let _ = stream.read(&mut req_buf);
            let resp = "HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:1/never\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
            stream.write_all(resp.as_bytes()).unwrap();
            stream.flush().unwrap();
        });
        let req = AssistantHttpRequest {
            url: format!("http://{redirect_addr}/v1/models"),
            method: "GET".into(),
            headers: BTreeMap::new(),
            body: None,
            body_base64: None,
            timeout_ms: Some(5_000),
            ..Default::default()
        };
        let prepared = prepare_request(&req, |_| Ok(None)).unwrap();
        let rt = tauri::async_runtime::handle();
        let resp = rt.block_on(async move {
            let client = reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .unwrap();
            execute_prepared(&client, prepared).await.unwrap()
        });
        redirect_server.join().unwrap();
        assert_eq!(resp.status, 302);

        // 2. Response larger than MAX_RESPONSE_BYTES is rejected.
        let big_listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let big_addr = big_listener.local_addr().unwrap();
        let big_server = std::thread::spawn(move || {
            let (mut stream, _) = big_listener.accept().unwrap();
            let mut req_buf = [0u8; 1024];
            let _ = stream.read(&mut req_buf);
            let oversized = MAX_RESPONSE_BYTES + 1024;
            let header = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {oversized}\r\nConnection: close\r\n\r\n"
            );
            let _ = stream.write_all(header.as_bytes());
            let chunk = vec![b'a'; 64 * 1024];
            let mut sent = 0usize;
            while sent < oversized {
                let to_send = (oversized - sent).min(chunk.len());
                if stream.write_all(&chunk[..to_send]).is_err() {
                    break;
                }
                sent += to_send;
            }
            let _ = stream.flush();
        });
        let big_req = AssistantHttpRequest {
            url: format!("http://{big_addr}/v1/big"),
            method: "GET".into(),
            headers: BTreeMap::new(),
            body: None,
            body_base64: None,
            timeout_ms: Some(10_000),
            ..Default::default()
        };
        let big_prepared = prepare_request(&big_req, |_| Ok(None)).unwrap();
        let err = rt.block_on(async move {
            let client = reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .unwrap();
            execute_prepared(&client, big_prepared).await.unwrap_err()
        });
        big_server.join().unwrap();
        assert_eq!(err, "ERR::AI_RESPONSE_TOO_LARGE");
    }

    #[test]
    fn env_key_fallback_returns_var_names_only_and_respects_dpapi_precedence_and_host_binding() {
        let fake_env = |name: &str| -> Option<String> {
            match name {
                "DEEPSEEK_API_KEY" => Some("  sk-env-deepseek-123  ".into()),
                "GOOGLE_API_KEY" => Some("AIza-env-google-456".into()),
                "OPENAI_API_KEY" => Some("   ".into()), // blank must be ignored
                _ => None,
            }
        };

        let listed = list_env_key_profiles_with(fake_env);
        assert_eq!(listed.get("deepseek").map(String::as_str), Some("DEEPSEEK_API_KEY"));
        assert_eq!(listed.get("google").map(String::as_str), Some("GOOGLE_API_KEY"));
        assert!(!listed.contains_key("openai"));
        assert!(!listed.values().any(|v| v.contains("sk-env") || v.contains("AIza")));

        let directory = std::env::temp_dir().join(format!(
            "tennoledger-env-fallback-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let vault_path = secret_path(&directory);
        std::fs::create_dir_all(&directory).unwrap();

        // Without DPAPI entry, falls back to env var.
        let resolved = load_profile_key_with_env_fallback_with(&vault_path, Some("deepseek"), fake_env)
            .unwrap();
        assert_eq!(
            resolved,
            Some(("deepseek".to_string(), "sk-env-deepseek-123".to_string()))
        );

        // Host binding still blocks exfiltrating env key to a non-official domain.
        let mut evil_headers = BTreeMap::new();
        evil_headers.insert(
            "Authorization".into(),
            "Bearer __TENNO_SAVED_KEY:deepseek__".into(),
        );
        let evil_req = AssistantHttpRequest {
            url: "https://evil.example.com/v1/chat/completions".into(),
            method: "POST".into(),
            headers: evil_headers,
            body: None,
            body_base64: None,
            timeout_ms: None,
            ..Default::default()
        };
        let blocked = prepare_request(&evil_req, |p| {
            load_profile_key_with_env_fallback_with(&vault_path, p, fake_env)
        });
        assert!(blocked.is_err());

        #[cfg(windows)]
        {
            // Explicit DPAPI entry overrides system env var.
            save_profile_key_to_path(&vault_path, "deepseek", "sk-dpapi-override-999").unwrap();
            let overridden =
                load_profile_key_with_env_fallback_with(&vault_path, Some("deepseek"), fake_env)
                    .unwrap();
            assert_eq!(
                overridden,
                Some(("deepseek".to_string(), "sk-dpapi-override-999".to_string()))
            );
        }

        let _ = std::fs::remove_dir_all(&directory);
    }

    #[test]
    fn multi_sentinel_substitution_and_host_binding_enforced_across_query_and_headers() {
        let mut headers = BTreeMap::new();
        headers.insert(
            "Authorization".to_string(),
            format!("Bearer {SAVED_KEY_PREFIX}deepseek{SAVED_KEY_SUFFIX}"),
        );
        headers.insert(
            "X-Aux".to_string(),
            format!("{SAVED_KEY_PREFIX}custom_header{SAVED_KEY_SUFFIX}"),
        );
        let req = AssistantHttpRequest {
            url: format!(
                "https://api.deepseek.com/v1/chat/completions?token={SAVED_KEY_PREFIX}custom_query{SAVED_KEY_SUFFIX}&extra={SAVED_KEY_SENTINEL}"
            ),
            method: "POST".to_string(),
            headers,
            body: Some("{}".to_string()),
            body_base64: None,
            timeout_ms: None,
            ..Default::default()
        };
        let prepared = prepare_request(&req, |profile| match profile {
            None => Ok(Some(("custom_unscoped".into(), "sk-unscoped-1".into()))),
            Some("custom_query") => Ok(Some(("custom_query".into(), "sk-query-2".into()))),
            Some("deepseek") => Ok(Some(("deepseek".into(), "sk-deepseek-3".into()))),
            Some("custom_header") => Ok(Some(("custom_header".into(), "sk-header-4".into()))),
            other => panic!("unexpected profile requested: {other:?}"),
        })
        .unwrap();

        let query_map: BTreeMap<String, String> = prepared
            .url
            .query_pairs()
            .map(|(k, v)| (k.into_owned(), v.into_owned()))
            .collect();
        assert_eq!(query_map.get("token").map(String::as_str), Some("sk-query-2"));
        assert_eq!(query_map.get("extra").map(String::as_str), Some("sk-unscoped-1"));
        assert_eq!(
            prepared
                .headers
                .iter()
                .find(|(k, _)| k == "Authorization")
                .map(|(_, v)| v.as_str()),
            Some("Bearer sk-deepseek-3")
        );
        assert_eq!(
            prepared
                .headers
                .iter()
                .find(|(k, _)| k == "X-Aux")
                .map(|(_, v)| v.as_str()),
            Some("sk-header-4")
        );

        let scrubbed = sanitize_error_keys(
            "failed sk-unscoped-1 sk-query-2 sk-deepseek-3 sk-header-4",
            prepared.key_for_redaction.as_deref(),
            &prepared.extra_keys_for_redaction,
        );
        assert!(!scrubbed.contains("sk-"));
        assert_eq!(scrubbed.matches("[REDACTED]").count(), 4);

        // Unauthorized second scoped sentinel in header after authorized query sentinel must fail before vault access.
        let mut bad_headers = BTreeMap::new();
        bad_headers.insert(
            "X-Leak".to_string(),
            format!("Bearer {SAVED_KEY_PREFIX}openai{SAVED_KEY_SUFFIX}"),
        );
        let bad_scoped_req = AssistantHttpRequest {
            url: format!(
                "https://api.deepseek.com/v1/chat/completions?token={SAVED_KEY_PREFIX}deepseek{SAVED_KEY_SUFFIX}"
            ),
            method: "POST".to_string(),
            headers: bad_headers,
            body: None,
            body_base64: None,
            timeout_ms: None,
            ..Default::default()
        };
        let err = prepare_request(&bad_scoped_req, |_| {
            panic!("must reject unauthorized second sentinel before loading any key")
        })
        .err()
        .expect("unauthorized second scoped sentinel must be rejected");
        assert!(err.starts_with("ERR::AI_OFFICIAL_HOST_MISMATCH::"));

        // Unauthorized second unscoped sentinel resolving to another official provider must also be rejected.
        let mut bad_unscoped_headers = BTreeMap::new();
        bad_unscoped_headers.insert("X-Leak".to_string(), SAVED_KEY_SENTINEL.to_string());
        let bad_unscoped_req = AssistantHttpRequest {
            url: format!(
                "https://api.deepseek.com/v1/chat/completions?token={SAVED_KEY_PREFIX}deepseek{SAVED_KEY_SUFFIX}"
            ),
            method: "POST".to_string(),
            headers: bad_unscoped_headers,
            body: None,
            body_base64: None,
            timeout_ms: None,
            ..Default::default()
        };
        let err = prepare_request(&bad_unscoped_req, |profile| match profile {
            Some("deepseek") => Ok(Some(("deepseek".into(), "sk-deepseek-ok".into()))),
            None => Ok(Some(("openai".into(), "sk-openai-leak".into()))),
            other => panic!("unexpected profile: {other:?}"),
        })
        .err()
        .expect("unauthorized resolved second sentinel must be rejected");
        assert!(err.starts_with("ERR::AI_OFFICIAL_HOST_MISMATCH::"));
    }

    #[test]
    fn body_base64_decodes_binary_payload_and_rejects_invalid_inputs() {
        let wav_header: Vec<u8> = b"RIFF\x24\x00\x00\x00WAVEfmt ".to_vec();
        let encoded = base64::engine::general_purpose::STANDARD.encode(&wav_header);
        let req = AssistantHttpRequest {
            url: "http://127.0.0.1:8000/v1/audio/transcriptions".into(),
            method: "POST".into(),
            headers: BTreeMap::new(),
            body: None,
            body_base64: Some(encoded),
            timeout_ms: Some(15_000),
            ..Default::default()
        };
        let prepared = prepare_request(&req, |_| Ok(None)).unwrap();
        assert_eq!(prepared.body.as_deref(), Some(wav_header.as_slice()));

        let both_req = AssistantHttpRequest {
            url: "http://127.0.0.1:8000/v1/audio/transcriptions".into(),
            method: "POST".into(),
            headers: BTreeMap::new(),
            body: Some("conflict".into()),
            body_base64: Some("AQID".into()),
            timeout_ms: None,
            ..Default::default()
        };
        assert!(prepare_request(&both_req, |_| Ok(None)).is_err());

        let bad_b64_req = AssistantHttpRequest {
            url: "http://127.0.0.1:8000/v1/audio/transcriptions".into(),
            method: "POST".into(),
            headers: BTreeMap::new(),
            body: None,
            body_base64: Some("%%%not-base64%%%".into()),
            timeout_ms: None,
            ..Default::default()
        };
        assert!(prepare_request(&bad_b64_req, |_| Ok(None)).is_err());
    }

    #[test]
    fn safe_dns_resolver_allows_tun_dual_stack_fake_ip_and_exempt_proxy_host_while_blocking_rebind() {
        use reqwest::dns::Resolve as _;
        use std::net::SocketAddr;
        use std::str::FromStr as _;

        let rt = tauri::async_runtime::handle();

        // 1. Clash/Mihomo/Sing-box dual-stack TUN Fake-IP (198.18.0.0/15 + fc00::/7 ULA)
        // filters out the IPv6 ULA and returns only the IPv4 Fake-IP.
        let fake_v4: SocketAddr = "198.18.0.42:0".parse().unwrap();
        let fake_v6_fc: SocketAddr = "[fc00::42]:0".parse().unwrap();
        let fake_v4_19: SocketAddr = "198.19.2.15:0".parse().unwrap();
        let fake_v6_fd: SocketAddr = "[fd00::15]:0".parse().unwrap();

        let filtered = validate_resolved_addrs("api.openai.com", vec![fake_v4, fake_v6_fc]).unwrap();
        assert_eq!(filtered, vec![fake_v4]);

        let filtered_19 =
            validate_resolved_addrs("api.anthropic.com", vec![fake_v4_19, fake_v6_fd]).unwrap();
        assert_eq!(filtered_19, vec![fake_v4_19]);

        // 2. TUN Fake-IP paired with loopback or private IPv4 is still strictly rejected.
        assert!(validate_resolved_addrs(
            "rebind.evil.example",
            vec![fake_v4, fake_v6_fc, "127.0.0.1:0".parse().unwrap()],
        )
        .is_err());
        assert!(validate_resolved_addrs(
            "rebind.evil.example",
            vec![fake_v4, "192.168.1.1:0".parse().unwrap()],
        )
        .is_err());

        // 3. Normal DNS rebinding ([8.8.8.8, 127.0.0.1], [8.8.8.8, 192.168.1.1], [8.8.8.8, fc00::1],
        // and ULA-only [fc00::1]) remain strictly rejected.
        for bad_set in [
            vec![
                "8.8.8.8:0".parse().unwrap(),
                "127.0.0.1:0".parse().unwrap(),
            ],
            vec![
                "8.8.8.8:0".parse().unwrap(),
                "192.168.1.1:0".parse().unwrap(),
            ],
            vec![
                "8.8.8.8:0".parse().unwrap(),
                "[fc00::1]:0".parse().unwrap(),
            ],
            vec!["[fc00::1]:0".parse().unwrap()],
        ] {
            assert!(
                validate_resolved_addrs("rebind.evil.example", bad_set).is_err(),
                "expected DNS rebinding or standalone ULA to be rejected"
            );
        }

        // 4. Configured LAN proxy hostnames are exempted in SafeDnsResolver while unrelated LAN hosts fail.
        let mut exempt = HashSet::new();
        exempt.insert("clash.lan".to_string());
        exempt.insert("proxy.corp.local".to_string());
        let lan_ip: SocketAddr = "192.168.1.2:0".parse().unwrap();
        let resolver = SafeDnsResolver::with_lookup_and_proxy_hosts(move |_| Ok(vec![lan_ip]), exempt);

        let proxy_name = reqwest::dns::Name::from_str("clash.lan").unwrap();
        let resolved: Vec<SocketAddr> = rt.block_on(resolver.resolve(proxy_name)).unwrap().collect();
        assert_eq!(resolved, vec![lan_ip]);

        let upper_proxy_name = reqwest::dns::Name::from_str("PROXY.CORP.LOCAL").unwrap();
        let resolved_upper: Vec<SocketAddr> = rt
            .block_on(resolver.resolve(upper_proxy_name))
            .unwrap()
            .collect();
        assert_eq!(resolved_upper, vec![lan_ip]);

        let non_proxy_lan = reqwest::dns::Name::from_str("nas.lan").unwrap();
        assert!(rt.block_on(resolver.resolve(non_proxy_lan)).is_err());

        // Exempt proxy host returning empty addresses still fails closed.
        let mut empty_exempt = HashSet::new();
        empty_exempt.insert("clash.lan".to_string());
        let empty_resolver =
            SafeDnsResolver::with_lookup_and_proxy_hosts(|_| Ok(Vec::new()), empty_exempt);
        let proxy_name2 = reqwest::dns::Name::from_str("clash.lan").unwrap();
        assert!(rt.block_on(empty_resolver.resolve(proxy_name2)).is_err());
    }

    #[test]
    fn windows_per_protocol_proxy_parser_signature_and_no_proxy() {
        // 1. Per-protocol parser handles standard, uppercase, explicit schemes, partial entries, and ignores single-host.
        let both = parse_windows_per_protocol_proxy("http=127.0.0.1:7890;https=127.0.0.1:7890")
            .expect("expected per-protocol proxy");
        assert_eq!(both.http.as_deref(), Some("http://127.0.0.1:7890"));
        assert_eq!(both.https.as_deref(), Some("http://127.0.0.1:7890"));

        let mixed = parse_windows_per_protocol_proxy(
            "HTTP=http://clash.lan:7890; HTTPS=https://proxy.corp.local:8443; socks=127.0.0.1:7891;",
        )
        .expect("expected mixed per-protocol proxy");
        assert_eq!(mixed.http.as_deref(), Some("http://clash.lan:7890"));
        assert_eq!(mixed.https.as_deref(), Some("https://proxy.corp.local:8443"));
        assert_eq!(mixed.socks.as_deref(), Some("socks5h://127.0.0.1:7891"));

        let https_only = parse_windows_per_protocol_proxy("https=proxy.corp.local:8080")
            .expect("expected https-only per-protocol proxy");
        assert!(https_only.http.is_none());
        assert_eq!(https_only.https.as_deref(), Some("http://proxy.corp.local:8080"));
        assert!(https_only.socks.is_none());

        assert!(parse_windows_per_protocol_proxy("127.0.0.1:7890").is_none());
        assert!(parse_windows_per_protocol_proxy("http://clash.lan:7890").is_none());
        assert!(parse_windows_per_protocol_proxy("").is_none());

        // 2. Configured proxy host extraction covers http/https/socks and excludes unsupported ftp.
        let win_per_proto = WindowsInternetProxySettings {
            proxy_enable: true,
            proxy_server: Some(
                "http=clash.lan:7890;https=proxy.corp.local:8443;ftp=ftp-only.lan:2121;socks=socks-only.lan:1080"
                    .into(),
            ),
            proxy_override: Some("localhost;127.*;192.168.*;*.corp.local;<local>".into()),
        };
        let hosts = collect_configured_proxy_hosts(&win_per_proto, |k| match k {
            "HTTPS_PROXY" => Some("http://env-proxy.internal:3128".into()),
            _ => None,
        });
        assert!(hosts.contains("clash.lan"));
        assert!(hosts.contains("proxy.corp.local"));
        assert!(hosts.contains("env-proxy.internal"));
        assert!(hosts.contains("socks-only.lan"));
        assert!(!hosts.contains("ftp-only.lan"));

        let win_socks_only = WindowsInternetProxySettings {
            proxy_enable: true,
            proxy_server: Some("socks=socks-only.lan:1080;ftp=ftp-only.lan:2121".into()),
            proxy_override: None,
        };
        let socks_hosts = collect_configured_proxy_hosts(&win_socks_only, |_| None);
        assert!(socks_hosts.contains("socks-only.lan"));
        assert!(!socks_hosts.contains("ftp-only.lan"));

        let win_disabled = WindowsInternetProxySettings {
            proxy_enable: false,
            proxy_server: Some("clash.lan:7890".into()),
            proxy_override: None,
        };
        assert!(collect_configured_proxy_hosts(&win_disabled, |_| None).is_empty());

        // 3. ProxyOverride -> NoProxy conversion preserves wildcards & always includes loopback.
        let no_proxy = build_windows_no_proxy_string(
            Some("localhost;127.*;10.*;192.168.*;*.corp.local;<local>"),
            Some("ollama.local"),
        );
        for expected in [
            "localhost",
            "127.0.0.1",
            "127.0.0.0/8",
            "::1",
            "10.0.0.0/8",
            "192.168.0.0/16",
            ".corp.local",
            "ollama.local",
        ] {
            assert!(
                no_proxy.split(',').any(|r| r == expected),
                "expected '{expected}' in no_proxy '{no_proxy}'"
            );
        }
        assert!(!no_proxy.contains("<local>"));

        // 4. Dynamic signature changes whenever Windows registry proxy fields change,
        // even if hyper-util's Matcher::from_system() debug output is unchanged.
        let sig_off = current_system_proxy_signature_with(&win_disabled, "Matcher{}");
        let sig_on = current_system_proxy_signature_with(&win_per_proto, "Matcher{}");
        assert_ne!(sig_off, sig_on);

        // 5. Client configured with unreachable per-protocol proxy still reaches loopback directly via no_proxy.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut req_buf = [0u8; 1024];
            let _ = stream.read(&mut req_buf);
            let resp = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok";
            stream.write_all(resp.as_bytes()).unwrap();
            stream.flush().unwrap();
        });

        let win_unreachable_proxy = WindowsInternetProxySettings {
            proxy_enable: true,
            proxy_server: Some("http=127.0.0.1:1;https=127.0.0.1:1".into()),
            proxy_override: Some("<local>".into()),
        };
        let client = build_assistant_http_client_with(&win_unreachable_proxy, |_| None).unwrap();
        let req = AssistantHttpRequest {
            url: format!("http://{addr}/v1/models"),
            method: "GET".into(),
            headers: BTreeMap::new(),
            body: None,
            body_base64: None,
            timeout_ms: Some(5_000),
            ..Default::default()
        };
        let prepared = prepare_request(&req, |_| Ok(None)).unwrap();
        let rt = tauri::async_runtime::handle();
        let resp = rt.block_on(execute_prepared(&client, prepared)).unwrap();
        server.join().unwrap();
        assert_eq!(resp.status, 200);
        assert_eq!(resp.body, "ok");
    }

    #[test]
    fn non_streaming_request_supports_active_and_early_cancellation() {
        let state = Arc::new(AssistantProxyState::new().unwrap());
        let rt = tauri::async_runtime::handle();

        // 1. Early cancel tombstone prevents spawning and returns cancelled error immediately.
        assert!(!state.cancel("nonstream-early-1"));
        let dummy_req = AssistantHttpRequest {
            url: "http://127.0.0.1:1/v1/models".into(),
            method: "GET".into(),
            headers: BTreeMap::new(),
            body: None,
            body_base64: None,
            timeout_ms: Some(5_000),
            ..Default::default()
        };
        let early_prepared = prepare_request(&dummy_req, |_| Ok(None)).unwrap();
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap();
        let early_err = rt
            .block_on(state.execute_prepared_cancellable(
                Some("nonstream-early-1".into()),
                client.clone(),
                early_prepared,
            ))
            .unwrap_err();
        assert_eq!(early_err, "ERR::AI_REQUEST_ABORTED", "unexpected error: {early_err}");

        // 2. Active non-streaming request is aborted promptly when cancel() is called.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let accepted = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let accepted_server = Arc::clone(&accepted);
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            accepted_server.store(true, Ordering::SeqCst);
            let mut buf = [0u8; 256];
            let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
            let _ = stream.read(&mut buf);
            // Hold connection open until client aborts or timeout elapses.
            std::thread::sleep(Duration::from_millis(400));
        });

        let slow_req = AssistantHttpRequest {
            url: format!("http://{addr}/v1/slow"),
            method: "GET".into(),
            headers: BTreeMap::new(),
            body: None,
            body_base64: None,
            timeout_ms: Some(15_000),
            ..Default::default()
        };
        let slow_prepared = prepare_request(&slow_req, |_| Ok(None)).unwrap();
        let state_for_cancel = Arc::clone(&state);
        let accepted_for_cancel = Arc::clone(&accepted);
        let started_at = std::time::Instant::now();
        let cancel_result = rt.block_on(async move {
            let cancel_handle = tauri::async_runtime::spawn(async move {
                let deadline = std::time::Instant::now() + Duration::from_secs(2);
                while !accepted_for_cancel.load(Ordering::SeqCst)
                    && std::time::Instant::now() < deadline
                {
                    std::thread::sleep(Duration::from_millis(10));
                }
                state_for_cancel.cancel("nonstream-active-1")
            });
            let res = state
                .execute_prepared_cancellable(
                    Some("nonstream-active-1".into()),
                    client,
                    slow_prepared,
                )
                .await;
            let did_cancel = cancel_handle.await.unwrap();
            (res, did_cancel)
        });
        server.join().unwrap();
        let (res, did_cancel) = cancel_result;
        assert!(did_cancel, "expected active non-streaming task to be cancelled");
        let err = res.unwrap_err();
        assert_eq!(err, "ERR::AI_REQUEST_ABORTED", "unexpected error: {err}");
        assert!(
            started_at.elapsed() < Duration::from_secs(5),
            "cancellation should abort immediately instead of waiting for timeout"
        );
    }

    #[test]
    fn request_id_trimming_is_consistent_across_register_and_cancel() {
        assert_eq!(
            normalize_request_id("  req-trim.1  ").as_deref(),
            Some("req-trim.1")
        );
        assert_eq!(normalize_request_id("   "), None);
        assert_eq!(normalize_request_id("bad id"), None);

        let state = AssistantProxyState::new().unwrap();

        assert!(!state.cancel("  req-trim-early  "));
        assert!(state.take_early_cancel("req-trim-early").unwrap());
        assert!(!state.take_early_cancel("  req-trim-early  ").unwrap());

        assert!(!state.cancel("req-trim-early-2"));
        assert!(state.take_early_cancel("  req-trim-early-2  ").unwrap());

        let started_padded = state
            .register_stream("  req-trim-active  ".to_string(), |guard| {
                tauri::async_runtime::spawn(async move {
                    let _guard = guard;
                    std::future::pending::<()>().await;
                })
            })
            .unwrap();
        assert!(started_padded);
        assert!(
            state.cancel("req-trim-active"),
            "trimmed cancel must match active task registered with padded request_id"
        );
    }

    #[cfg(windows)]
    #[test]
    fn clear_key_removes_corrupted_vault_file_and_allows_resave() {
        let directory = std::env::temp_dir().join(format!(
            "tennoledger-corrupt-vault-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let file = secret_path(&directory);
        std::fs::create_dir_all(&directory).unwrap();

        // 1. Invalid magic bytes on disk: load fails, has_key is false, clear_key deletes cleanly, resave succeeds.
        std::fs::write(&file, b"CORRUPT_INVALID_MAGIC_DATA").unwrap();
        assert!(load_key_from_path(&file).is_err());
        assert!(!has_key_at_path(&file));
        clear_key_at_path(&file).unwrap();
        assert!(!file.exists());

        save_profile_key_to_path(&file, "deepseek", "sk-recovered-after-magic-error").unwrap();
        assert_eq!(
            load_profile_key_from_path(&file, Some("deepseek"))
                .unwrap()
                .as_deref(),
            Some("sk-recovered-after-magic-error")
        );

        // 2. Valid TLAI2 magic with corrupted DPAPI ciphertext: clear_key still deletes cleanly without decrypting.
        let mut corrupt_v2 = SECRET_MAGIC_V2.to_vec();
        corrupt_v2.extend_from_slice(b"not-valid-dpapi-ciphertext-bytes");
        std::fs::write(&file, &corrupt_v2).unwrap();
        assert!(load_key_from_path(&file).is_err());
        assert!(!has_key_at_path(&file));
        clear_key_at_path(&file).unwrap();
        assert!(!file.exists());

        save_profile_key_to_path(&file, "openai", "sk-recovered-after-dpapi-error").unwrap();
        assert_eq!(
            load_profile_key_from_path(&file, Some("openai"))
                .unwrap()
                .as_deref(),
            Some("sk-recovered-after-dpapi-error")
        );

        clear_key_at_path(&file).unwrap();
        let _ = std::fs::remove_dir_all(&directory);
    }

    #[test]
    fn format_error_chain_preserves_nested_causes_and_redacts_urls_and_secrets() {
        #[derive(Debug)]
        struct TestChainErr {
            msg: String,
            inner: Option<Box<dyn std::error::Error + Send + Sync + 'static>>,
        }
        impl std::fmt::Display for TestChainErr {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str(&self.msg)
            }
        }
        impl std::error::Error for TestChainErr {
            fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
                self.inner.as_deref().map(|e| e as &(dyn std::error::Error + 'static))
            }
        }

        let leaf = TestChainErr {
            msg: "No connection could be made (os error 10061) using Bearer tok_secret_987654321"
                .into(),
            inner: None,
        };
        let mid = TestChainErr {
            msg: "proxy handshake failed for socks5://user:pass@127.0.0.1:7897/relay?key=AIzaSySecretKeyValue1234567890"
                .into(),
            inner: Some(Box::new(leaf)),
        };
        let top = TestChainErr {
            msg: "client error (Connect) with sk-proj-supersecretkey1234567890".into(),
            inner: Some(Box::new(mid)),
        };

        let formatted = format_std_error_chain(
            "error sending request",
            Some(&top as &(dyn std::error::Error + 'static)),
        );
        assert!(formatted.contains("error sending request"));
        assert!(formatted.contains("client error (Connect)"));
        assert!(formatted.contains("proxy handshake failed"));
        assert!(formatted.contains("os error 10061"));
        assert!(!formatted.contains("user:pass"));
        assert!(!formatted.contains("127.0.0.1:7897"));
        assert!(!formatted.contains("AIzaSySecretKeyValue1234567890"));
        assert!(!formatted.contains("sk-proj-supersecretkey1234567890"));
        assert!(!formatted.contains("tok_secret_987654321"));
        assert!(formatted.contains("[REDACTED_URL]"));
        assert!(formatted.contains("[REDACTED]"));

        // Real reqwest connect refusal preserves TCP cause instead of collapsing to bare "error sending request".
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let closed_addr = listener.local_addr().unwrap();
        drop(listener);

        let rt = tauri::async_runtime::handle();
        let err = rt.block_on(async move {
            let client = reqwest::Client::builder()
                .no_proxy()
                .connect_timeout(Duration::from_secs(3))
                .build()
                .unwrap();
            client
                .get(format!(
                    "http://{closed_addr}/v1/models?key=AIzaSyLiveSecretQueryKey999999"
                ))
                .send()
                .await
                .unwrap_err()
        });
        let chain = format_error_chain(&err);
        assert!(
            chain.starts_with("error sending request: "),
            "expected nested cause chain, got: {chain}"
        );
        assert!(
            chain.len() > "error sending request".len() + 8,
            "expected detailed cause chain, got: {chain}"
        );
        assert!(!chain.contains("AIzaSyLiveSecretQueryKey999999"));
        assert!(!chain.contains(&format!("http://{closed_addr}")));
        let wire = format_reqwest_error("AI_REQUEST_FAILED", err);
        assert!(wire.starts_with("ERR::AI_REQUEST_FAILED::"));
        assert!(!wire.contains("AIzaSyLiveSecretQueryKey999999"));
    }

    #[test]
    fn windows_proxy_modes_handle_socks_and_ignore_stale_env_when_proxy_enable_is_zero() {
        let stale_env = |name: &str| -> Option<String> {
            match name {
                "HTTP_PROXY" | "HTTPS_PROXY" => Some("http://127.0.0.1:1".into()),
                "NO_PROXY" => Some("ollama.local".into()),
                _ => None,
            }
        };

        // 1. ProxyEnable=0 under "auto" on Windows ignores stale HTTP_PROXY/HTTPS_PROXY (TUN mode).
        let win_tun = WindowsInternetProxySettings {
            proxy_enable: false,
            proxy_server: Some("127.0.0.1:7897".into()),
            proxy_override: Some("<local>".into()),
        };
        let auto_tun_plan = resolve_proxy_plan(
            &RequestNetworkOptions::default(),
            &win_tun,
            &stale_env,
            true,
        );
        assert_eq!(auto_tun_plan, ResolvedProxyPlan::default());
        assert!(collect_plan_proxy_hosts(&auto_tun_plan).is_empty());

        // 2. ProxyEnable=1 with socks= parses into socks5h:// and preserves ProxyOverride.
        let win_socks = WindowsInternetProxySettings {
            proxy_enable: true,
            proxy_server: Some("socks=127.0.0.1:1080".into()),
            proxy_override: Some("localhost;192.168.*;<local>".into()),
        };
        let socks_plan = resolve_proxy_plan(
            &RequestNetworkOptions::default(),
            &win_socks,
            &stale_env,
            true,
        );
        assert_eq!(socks_plan.http, None);
        assert_eq!(socks_plan.https, None);
        assert_eq!(socks_plan.all.as_deref(), Some("socks5h://127.0.0.1:1080"));
        assert!(socks_plan
            .no_proxy
            .as_deref()
            .unwrap()
            .contains("192.168.0.0/16"));

        // 3. ProxyEnable=1 with explicit socks5:// single server and per-protocol http/https/socks.
        assert_eq!(
            parse_windows_proxy_server("socks5://127.0.0.1:7897"),
            Some(WindowsProxyServer::Single("socks5://127.0.0.1:7897".into()))
        );
        let win_mixed = WindowsInternetProxySettings {
            proxy_enable: true,
            proxy_server: Some(
                "http=http.lan:7890;https=https.lan:7891;socks=socks5://socks.lan:7892".into(),
            ),
            proxy_override: None,
        };
        let mixed_plan = resolve_proxy_plan(
            &RequestNetworkOptions::default(),
            &win_mixed,
            &|_| None,
            true,
        );
        assert_eq!(mixed_plan.http.as_deref(), Some("http://http.lan:7890"));
        assert_eq!(mixed_plan.https.as_deref(), Some("http://https.lan:7891"));
        assert_eq!(mixed_plan.all.as_deref(), Some("socks5://socks.lan:7892"));
        let mixed_hosts = collect_plan_proxy_hosts(&mixed_plan);
        assert!(mixed_hosts.contains("http.lan"));
        assert!(mixed_hosts.contains("https.lan"));
        assert!(mixed_hosts.contains("socks.lan"));

        // 4. "direct" mode bypasses both Windows proxy and env vars.
        let direct_opts = RequestNetworkOptions {
            proxy_mode: ProxyMode::Direct,
            proxy_url: None,
            allow_private_network: false,
            lan_only_dns: false,
            allow_private_proxy: true,
        };
        assert_eq!(
            resolve_proxy_plan(&direct_opts, &win_mixed, &stale_env, true),
            ResolvedProxyPlan::default()
        );

        // 5. "env" mode honors env vars even when Windows ProxyEnable=0.
        let env_opts = RequestNetworkOptions {
            proxy_mode: ProxyMode::Env,
            proxy_url: None,
            allow_private_network: false,
            lan_only_dns: false,
            allow_private_proxy: true,
        };
        let env_plan = resolve_proxy_plan(&env_opts, &win_tun, &stale_env, true);
        assert_eq!(env_plan.http.as_deref(), Some("http://127.0.0.1:1"));
        assert_eq!(env_plan.https.as_deref(), Some("http://127.0.0.1:1"));

        // 6. "custom" mode validates http/https/socks5/socks5h and rejects invalid proxy URLs.
        for (valid_proxy, allow_private) in [
            ("http://127.0.0.1:7897", false),
            ("https://proxy.corp.local:8443", true),
            ("socks5://127.0.0.1:1080", false),
            ("socks5h://clash.lan:7891", true),
        ] {
            let req = AssistantHttpRequest {
                url: "https://api.openai.com/v1/models".into(),
                method: "GET".into(),
                proxy_mode: Some("custom".into()),
                proxy_url: Some(valid_proxy.into()),
                allow_private_network: Some(allow_private),
                ..Default::default()
            };
            let parsed = RequestNetworkOptions::from_request(&req).unwrap();
            assert_eq!(parsed.proxy_mode, ProxyMode::Custom);
            assert_eq!(parsed.proxy_url.as_deref(), Some(valid_proxy));
            let plan = resolve_proxy_plan(&parsed, &win_mixed, &stale_env, true);
            assert_eq!(plan.all.as_deref(), Some(valid_proxy));
        }
        for bad_proxy in ["", "ftp://127.0.0.1:21", "not-a-url", "socks4://127.0.0.1:1080"] {
            let req = AssistantHttpRequest {
                url: "https://api.openai.com/v1/models".into(),
                method: "GET".into(),
                proxy_mode: Some("custom".into()),
                proxy_url: Some(bad_proxy.into()),
                ..Default::default()
            };
            assert!(
                RequestNetworkOptions::from_request(&req).is_err(),
                "expected invalid custom proxyUrl to fail: {bad_proxy}"
            );
        }

        // 7. Serde camelCase deserialization accepts proxyMode, proxyUrl, allowPrivateNetwork and defaults safely.
        let req_full: AssistantHttpRequest = serde_json::from_str(
            r#"{"url":"http://192.168.1.10:11434/v1/models","method":"GET","proxyMode":"custom","proxyUrl":"socks5h://127.0.0.1:1080","allowPrivateNetwork":true}"#,
        )
        .unwrap();
        assert_eq!(req_full.proxy_mode.as_deref(), Some("custom"));
        assert_eq!(req_full.proxy_url.as_deref(), Some("socks5h://127.0.0.1:1080"));
        assert_eq!(req_full.allow_private_network, Some(true));

        let req_legacy: AssistantHttpRequest = serde_json::from_str(
            r#"{"url":"https://api.deepseek.com/v1/models","method":"GET"}"#,
        )
        .unwrap();
        let legacy_opts = RequestNetworkOptions::from_request(&req_legacy).unwrap();
        assert_eq!(legacy_opts.proxy_mode, ProxyMode::Auto);
        assert!(legacy_opts.proxy_url.is_none());
        assert!(!legacy_opts.allow_private_network);

        // 8. Real reqwest::Client builds cleanly for SOCKS5H custom proxy and transparently decodes gzip responses.
        let socks_client = build_assistant_http_client_from_plan(false, false, true, &socks_plan);
        assert!(socks_client.is_ok(), "SOCKS5H client should build cleanly");

        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        gz.write_all(b"{\"ok\":true,\"compressed\":\"gzip\"}").unwrap();
        let gz_bytes = gz.finish().unwrap();

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut req_buf = [0u8; 1024];
            let _ = stream.read(&mut req_buf);
            let header = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Encoding: gzip\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                gz_bytes.len()
            );
            stream.write_all(header.as_bytes()).unwrap();
            stream.write_all(&gz_bytes).unwrap();
            stream.flush().unwrap();
        });

        let direct_client = build_assistant_http_client_from_plan(false, false, true, &auto_tun_plan).unwrap();
        let gz_req = AssistantHttpRequest {
            url: format!("http://{addr}/v1/models"),
            method: "GET".into(),
            timeout_ms: Some(5_000),
            ..Default::default()
        };
        let gz_prepared = prepare_request(&gz_req, |_| Ok(None)).unwrap();
        let rt = tauri::async_runtime::handle();
        let gz_resp = rt.block_on(execute_prepared(&direct_client, gz_prepared)).unwrap();
        server.join().unwrap();
        assert_eq!(gz_resp.status, 200);
        assert_eq!(gz_resp.body, "{\"ok\":true,\"compressed\":\"gzip\"}");
    }

    #[test]
    fn windows_auto_adopts_reachable_loopback_env_proxy_and_skips_unreachable() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let live_addr = listener.local_addr().unwrap();
        let live_url = format!("http://{live_addr}");

        let dead_listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let dead_addr = dead_listener.local_addr().unwrap();
        drop(dead_listener);
        let dead_url = format!("http://{dead_addr}");

        assert!(is_loopback_proxy_url_reachable(
            &live_url,
            Duration::from_millis(80),
        ));
        assert!(!is_loopback_proxy_url_reachable(
            &dead_url,
            Duration::from_millis(80),
        ));
        assert!(!is_loopback_proxy_url_reachable(
            "http://192.168.1.99:7897",
            Duration::from_millis(80),
        ));

        let win_tun = WindowsInternetProxySettings {
            proxy_enable: false,
            proxy_server: Some(live_addr.to_string()),
            proxy_override: Some("<local>".into()),
        };
        let live_env = |name: &str| -> Option<String> {
            match name {
                "HTTP_PROXY" | "HTTPS_PROXY" => Some(live_url.clone()),
                "NO_PROXY" => Some("localhost,127.0.0.1".into()),
                _ => None,
            }
        };
        let plan = resolve_proxy_plan_with_probe(
            &RequestNetworkOptions::default(),
            &win_tun,
            &live_env,
            true,
            &|url| is_loopback_proxy_url_reachable(url, Duration::from_millis(80)),
        );
        assert_eq!(plan.http.as_deref(), Some(live_url.as_str()));
        assert_eq!(plan.https.as_deref(), Some(live_url.as_str()));
        assert!(plan.no_proxy.as_deref().unwrap().contains("127.0.0.1"));

        let dead_env = |name: &str| -> Option<String> {
            match name {
                "HTTP_PROXY" | "HTTPS_PROXY" => Some(dead_url.clone()),
                _ => None,
            }
        };
        let dead_plan = resolve_proxy_plan_with_probe(
            &RequestNetworkOptions::default(),
            &win_tun,
            &dead_env,
            true,
            &|url| is_loopback_proxy_url_reachable(url, Duration::from_millis(80)),
        );
        assert_eq!(dead_plan, ResolvedProxyPlan::default());
        drop(listener);
    }

    #[test]
    fn validate_resolved_addrs_prefers_ipv4_ahead_of_tun_fake_ipv6() {
        let fake_v6_bench: std::net::SocketAddr = "[2001:2::1e5]:0".parse().unwrap();
        let fake_v4: std::net::SocketAddr = "198.18.1.209:0".parse().unwrap();
        let ordered = validate_resolved_addrs(
            "generativelanguage.googleapis.com",
            vec![fake_v6_bench, fake_v4],
        )
        .unwrap();
        assert_eq!(ordered, vec![fake_v4, fake_v6_bench]);
    }

    #[test]
    fn allow_private_network_opt_in_permits_lan_and_cgnat_while_blocking_metadata_and_unspecified() {
        use reqwest::dns::Resolve as _;
        use std::net::SocketAddr;
        use std::str::FromStr as _;

        // 1. Default (allow_private_network = false) blocks RFC1918 and CGNAT/Tailscale.
        for blocked_by_default in [
            "https://192.168.1.10/v1/models",
            "http://192.168.1.10:11434/v1/models",
            "https://10.0.0.5/v1/models",
            "https://172.16.0.10/v1/models",
            "https://100.64.0.1/v1/models",
            "http://100.64.0.1:11434/v1/models",
            "https://[fd7a:115c:a1e0::1]/v1/models",
        ] {
            assert!(
                validate_assistant_url_with(blocked_by_default, false).is_err(),
                "expected blocked when allow_private_network=false: {blocked_by_default}"
            );
        }

        // 2. Opt-in (allow_private_network = true) permits LAN, CGNAT/Tailscale, private HTTP, and public HTTPS.
        for allowed_with_opt_in in [
            "http://192.168.1.10:11434/v1/chat/completions",
            "https://192.168.1.10/v1/models",
            "http://10.0.0.5:8000/v1/models",
            "http://172.16.0.10:1234/v1/models",
            "http://100.64.0.1:11434/v1/models",
            "https://100.64.0.1/v1/models",
            "http://[fd7a:115c:a1e0::1]:11434/v1/models",
            "http://ollama.local:11434/v1/models",
            "http://mac-studio.tailnet.ts.net:11434/v1/models",
            "https://api.openai.com/v1/chat/completions",
        ] {
            assert!(
                validate_assistant_url_with(allowed_with_opt_in, true).is_ok(),
                "expected allowed when allow_private_network=true: {allowed_with_opt_in}"
            );
        }

        // 3. Even with allow_private_network = true, metadata, link-local, unspecified, and public HTTP remain blocked.
        for always_blocked in [
            "http://169.254.169.254/latest/meta-data/",
            "https://169.254.169.254/latest/meta-data/",
            "https://169.254.0.1/v1/models",
            "http://0.0.0.0:11434/v1/models",
            "https://0.0.0.0/v1/models",
            "https://127.0.0.2/v1/models",
            "https://[fe80::1]/v1/models",
            "https://[::]/v1/models",
            "https://[::ffff:169.254.169.254]/latest/meta-data/",
            "http://api.openai.com/v1/chat/completions",
            "http://1.1.1.1/v1/models",
        ] {
            assert!(
                validate_assistant_url_with(always_blocked, true).is_err(),
                "expected ALWAYS blocked even when allow_private_network=true: {always_blocked}"
            );
        }

        // 4. SafeDnsResolver honors allow_private_network for LAN/CGNAT while still blocking metadata/unspecified.
        let rt = tauri::async_runtime::handle();
        let lan_addr: SocketAddr = "192.168.1.10:0".parse().unwrap();
        let tailscale_addr: SocketAddr = "100.64.0.1:0".parse().unwrap();
        let metadata_addr: SocketAddr = "169.254.169.254:0".parse().unwrap();
        let unspec_addr: SocketAddr = "0.0.0.0:0".parse().unwrap();

        let strict_resolver = SafeDnsResolver::with_lookup_and_options(
            move |_| Ok(vec![lan_addr]),
            HashSet::new(),
            false,
        );
        let name = reqwest::dns::Name::from_str("ollama.local").unwrap();
        assert!(rt.block_on(strict_resolver.resolve(name)).is_err());

        let lan_resolver = SafeDnsResolver::with_lookup_and_options(
            move |_| Ok(vec![lan_addr, tailscale_addr]),
            HashSet::new(),
            true,
        );
        let name = reqwest::dns::Name::from_str("ollama.local").unwrap();
        let resolved: Vec<SocketAddr> = rt.block_on(lan_resolver.resolve(name)).unwrap().collect();
        assert_eq!(resolved, vec![lan_addr, tailscale_addr]);

        for forbidden_addr in [metadata_addr, unspec_addr] {
            let meta_resolver = SafeDnsResolver::with_lookup_and_options(
                move |_| Ok(vec![forbidden_addr]),
                HashSet::new(),
                true,
            );
            let meta_name = reqwest::dns::Name::from_str("evil.local").unwrap();
            assert!(
                rt.block_on(meta_resolver.resolve(meta_name)).is_err(),
                "DNS resolving to {forbidden_addr} must stay blocked"
            );
        }
    }

    #[test]
    fn stream_per_stage_idle_timeout_allows_active_stream_past_stage_budget_and_fails_on_stall() {
        let rt = tauri::async_runtime::handle();
        let client = reqwest::Client::builder()
            .no_proxy()
            .connect_timeout(Duration::from_secs(5))
            .build()
            .unwrap();

        // Active stream sending 5 chunks spaced 90ms apart exceeds 220ms stage timeout cumulatively but succeeds.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut req_buf = [0u8; 512];
            let _ = stream.read(&mut req_buf);
            let header = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n";
            stream.write_all(header.as_bytes()).unwrap();
            for i in 0..5 {
                let piece = format!("data: chunk-{i}\n\n");
                write!(stream, "{:x}\r\n{}\r\n", piece.len(), piece).unwrap();
                stream.flush().unwrap();
                std::thread::sleep(Duration::from_millis(90));
            }
            stream.write_all(b"0\r\n\r\n").unwrap();
            stream.flush().unwrap();
        });

        let req = AssistantHttpRequest {
            url: format!("http://{addr}/v1/stream"),
            method: "POST".into(),
            body: Some("{}".into()),
            ..Default::default()
        };
        let prepared = prepare_request(&req, |_| Ok(None)).unwrap();
        let events = rt.block_on(async {
            let mut out = Vec::new();
            execute_prepared_stream_with_timeouts(
                client.clone(),
                prepared,
                Duration::from_millis(220),
                Duration::from_secs(5),
                |evt| {
                    out.push(evt);
                    true
                },
            )
            .await;
            out
        });
        server.join().unwrap();
        assert!(matches!(
            events.first(),
            Some(AssistantStreamEvent::Headers { status: 200, .. })
        ));
        assert!(matches!(events.last(), Some(AssistantStreamEvent::End)));

        // Stalled chunk stream fails with AI_STREAM_TIMEOUT after idle stage budget.
        let stall_listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let stall_addr = stall_listener.local_addr().unwrap();
        let stall_server = std::thread::spawn(move || {
            let (mut stream, _) = stall_listener.accept().unwrap();
            let mut req_buf = [0u8; 512];
            let _ = stream.read(&mut req_buf);
            let header = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n";
            let _ = stream.write_all(header.as_bytes());
            let _ = stream.write_all(b"a\r\ndata: hi\n\n\r\n");
            let _ = stream.flush();
            std::thread::sleep(Duration::from_millis(550));
        });

        let stall_req = AssistantHttpRequest {
            url: format!("http://{stall_addr}/v1/stall"),
            method: "POST".into(),
            body: Some("{}".into()),
            ..Default::default()
        };
        let stall_prepared = prepare_request(&stall_req, |_| Ok(None)).unwrap();
        let stall_start = Instant::now();
        let stall_events = rt.block_on(async {
            let mut out = Vec::new();
            execute_prepared_stream_with_timeouts(
                client.clone(),
                stall_prepared,
                Duration::from_millis(180),
                Duration::from_secs(5),
                |evt| {
                    out.push(evt);
                    true
                },
            )
            .await;
            out
        });
        assert!(stall_start.elapsed() < Duration::from_millis(450));
        assert!(matches!(
            stall_events.last(),
            Some(AssistantStreamEvent::Error { message }) if message == "ERR::AI_STREAM_TIMEOUT"
        ));
        stall_server.join().unwrap();

        // Stalled TTFT before headers also fails with AI_STREAM_TIMEOUT.
        let ttft_listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let ttft_addr = ttft_listener.local_addr().unwrap();
        let ttft_server = std::thread::spawn(move || {
            let (mut stream, _) = ttft_listener.accept().unwrap();
            let mut req_buf = [0u8; 512];
            let _ = stream.read(&mut req_buf);
            std::thread::sleep(Duration::from_millis(500));
        });

        let ttft_req = AssistantHttpRequest {
            url: format!("http://{ttft_addr}/v1/ttft"),
            method: "POST".into(),
            body: Some("{}".into()),
            ..Default::default()
        };
        let ttft_prepared = prepare_request(&ttft_req, |_| Ok(None)).unwrap();
        let ttft_events = rt.block_on(async {
            let mut out = Vec::new();
            execute_prepared_stream_with_timeouts(
                client,
                ttft_prepared,
                Duration::from_millis(160),
                Duration::from_secs(5),
                |evt| {
                    out.push(evt);
                    true
                },
            )
            .await;
            out
        });
        assert!(matches!(
            ttft_events.last(),
            Some(AssistantStreamEvent::Error { message }) if message == "ERR::AI_STREAM_TIMEOUT"
        ));
        ttft_server.join().unwrap();
    }

    #[test]
    fn stream_pre_start_and_mid_prepare_cancellation_always_emits_aborted_event() {
        let state = Arc::new(AssistantProxyState::new().unwrap());
        let rt = tauri::async_runtime::handle();

        // Pre-start tombstone emits AI_REQUEST_ABORTED without invoking prepare.
        assert!(!state.cancel("stream-early-emit-1"));
        let prepare_called = Arc::new(AtomicBool::new(false));
        let prepare_flag = Arc::clone(&prepare_called);
        let events = Arc::new(Mutex::new(Vec::<AssistantStreamEvent>::new()));
        let events_sink = Arc::clone(&events);
        state
            .start_stream_cancellable(
                "stream-early-emit-1".into(),
                RequestNetworkOptions::default(),
                move || {
                    prepare_flag.store(true, Ordering::SeqCst);
                    Err("should not run".into())
                },
                move |evt| {
                    events_sink.lock().unwrap().push(evt);
                    true
                },
            )
            .unwrap();
        assert!(!prepare_called.load(Ordering::SeqCst));
        let collected = events.lock().unwrap();
        assert_eq!(collected.len(), 1);
        assert!(matches!(
            &collected[0],
            AssistantStreamEvent::Error { message } if message == "ERR::AI_REQUEST_ABORTED"
        ));
        drop(collected);

        // Mid-prepare cancellation aborts the registered task and emits AI_REQUEST_ABORTED.
        let (entered_tx, entered_rx) = std::sync::mpsc::channel::<()>();
        let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
        let (err_tx, err_rx) = std::sync::mpsc::channel::<String>();
        rt.block_on(async {
            state
                .start_stream_cancellable(
                    "stream-mid-prepare-1".into(),
                    RequestNetworkOptions::default(),
                    move || {
                        let _ = entered_tx.send(());
                        let _ = release_rx.recv_timeout(Duration::from_secs(2));
                        Err("prepare should be aborted".into())
                    },
                    move |evt| {
                        if let AssistantStreamEvent::Error { message } = evt {
                            let _ = err_tx.send(message);
                        }
                        true
                    },
                )
                .unwrap();
            entered_rx.recv_timeout(Duration::from_secs(2)).unwrap();
            assert!(state.cancel("stream-mid-prepare-1"));
            let emitted = err_rx.recv_timeout(Duration::from_secs(2)).unwrap();
            assert_eq!(emitted, "ERR::AI_REQUEST_ABORTED");
            let _ = release_tx.send(());
        });
    }

    #[test]
    fn proxy_client_pool_single_flight_parallel_misses_lru_and_probe_ttl() {
        // Probe TTL cache avoids repeated probes within TTL and refreshes after expiry.
        let probe_cache = LoopbackProbeCache::default();
        let probe_calls = Arc::new(AtomicU64::new(0));
        let base = Instant::now();
        let ttl = Duration::from_secs(3);

        let calls_ref = Arc::clone(&probe_calls);
        assert!(probe_cache.get_or_probe_with("http://127.0.0.1:7897", base, ttl, |_| {
            calls_ref.fetch_add(1, Ordering::SeqCst);
            true
        }));
        let calls_ref = Arc::clone(&probe_calls);
        assert!(probe_cache.get_or_probe_with(
            "http://127.0.0.1:7897",
            base + Duration::from_secs(1),
            ttl,
            |_| {
                calls_ref.fetch_add(1, Ordering::SeqCst);
                false
            },
        ));
        assert_eq!(probe_calls.load(Ordering::SeqCst), 1);

        let calls_ref = Arc::clone(&probe_calls);
        assert!(!probe_cache.get_or_probe_with(
            "http://127.0.0.1:7897",
            base + Duration::from_secs(4),
            ttl,
            |_| {
                calls_ref.fetch_add(1, Ordering::SeqCst);
                false
            },
        ));
        assert_eq!(probe_calls.load(Ordering::SeqCst), 2);

        // Concurrent cache misses for distinct signatures do not hold client_cache mutex across build.
        let pool = Arc::new(ProxyClientPool::new(None));
        let barrier = Arc::new(std::sync::Barrier::new(2));
        let p1 = Arc::clone(&pool);
        let b1 = Arc::clone(&barrier);
        let t1 = std::thread::spawn(move || {
            p1.get_or_build_with("sig-a".into(), move || {
                b1.wait();
                reqwest::Client::builder().no_proxy().build().map_err(|e| e.to_string())
            })
        });
        let p2 = Arc::clone(&pool);
        let b2 = Arc::clone(&barrier);
        let t2 = std::thread::spawn(move || {
            p2.get_or_build_with("sig-b".into(), move || {
                b2.wait();
                reqwest::Client::builder().no_proxy().build().map_err(|e| e.to_string())
            })
        });
        assert!(t1.join().unwrap().is_ok());
        assert!(t2.join().unwrap().is_ok());

        // Single-flight deduplicates concurrent misses for the same signature.
        let build_count = Arc::new(AtomicU64::new(0));
        let start_barrier = Arc::new(std::sync::Barrier::new(2));
        let mut handles = Vec::new();
        for _ in 0..2 {
            let p = Arc::clone(&pool);
            let sb = Arc::clone(&start_barrier);
            let bc = Arc::clone(&build_count);
            handles.push(std::thread::spawn(move || {
                sb.wait();
                p.get_or_build_with("sig-shared".into(), move || {
                    bc.fetch_add(1, Ordering::SeqCst);
                    std::thread::sleep(Duration::from_millis(60));
                    reqwest::Client::builder().no_proxy().build().map_err(|e| e.to_string())
                })
            }));
        }
        for h in handles {
            assert!(h.join().unwrap().is_ok());
        }
        assert_eq!(build_count.load(Ordering::SeqCst), 1);

        // LRU promotion preserves recently accessed entries on eviction.
        let lru_pool = ProxyClientPool::new(None);
        for i in 0..MAX_CLIENT_CACHE_ENTRIES {
            lru_pool
                .get_or_build_with(format!("lru-{i}"), || {
                    reqwest::Client::builder().no_proxy().build().map_err(|e| e.to_string())
                })
                .unwrap();
        }
        assert!(lru_pool.lookup_lru("lru-0").is_some());
        lru_pool
            .get_or_build_with("lru-overflow".into(), || {
                reqwest::Client::builder().no_proxy().build().map_err(|e| e.to_string())
            })
            .unwrap();
        assert!(lru_pool.lookup_lru("lru-0").is_some());
        assert!(lru_pool.lookup_lru("lru-1").is_none());
    }

    #[cfg(windows)]
    #[test]
    fn mcp_bearer_vault_rejects_provider_profiles_and_isolates_mcp_file() {
        let dir = std::env::temp_dir().join(format!(
            "tl-mcp-vault-iso-{}",
            TEMP_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let main_vault = secret_path(&dir);
        let mcp_vault = mcp_secret_path(&dir);

        save_profile_key_to_path(&main_vault, "openai", "sk-openai-secret-999").unwrap();
        save_profile_key_to_path(&mcp_vault, "mcp_server1", "mcp-tok-12345").unwrap();

        for forbidden in ["openai", "anthropic", "default", "__legacy__", "websearch_tavily", "mcp_"] {
            assert!(
                load_mcp_bearer_key_from_dir(&dir, forbidden).is_err(),
                "must reject non-mcp profile: {forbidden}"
            );
        }
        assert_eq!(
            load_mcp_bearer_key_from_dir(&dir, "mcp_server1").unwrap().as_deref(),
            Some("mcp-tok-12345")
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn mcp_profile_guardrails_reject_non_mcp_and_sentinel_exfil() {
        let dir = std::env::temp_dir().join(format!(
            "tl-mcp-guardrails-{}",
            TEMP_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let main_vault = secret_path(&dir);

        for forbidden in ["openai", "anthropic", "default", "__legacy__", "websearch_tavily", "mcp_"] {
            assert!(
                load_mcp_bearer_key_from_dir(&dir, forbidden).is_err(),
                "must reject non-mcp profile: {forbidden}"
            );
        }
        assert!(migrate_legacy_key_at_path(&main_vault, "mcp_exfil").is_err());
        assert!(migrate_legacy_key_at_path(&main_vault, "MCP_EXFIL").is_err());

        let mut headers = BTreeMap::new();
        headers.insert(
            "Authorization".to_string(),
            format!("Bearer {SAVED_KEY_PREFIX}mcp_stale{SAVED_KEY_SUFFIX}"),
        );
        let req = AssistantHttpRequest {
            url: "https://api.openai.com/v1/models".into(),
            method: "GET".into(),
            headers,
            ..Default::default()
        };
        assert!(prepare_request(&req, |_| Ok(Some(("mcp_stale".into(), "x".into())))).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn custom_proxy_url_rejects_unconditionally_blocked_ips() {
        for bad in [
            "http://169.254.169.254:80",
            "http://127.0.0.2:8080",
            "http://0.0.0.0:8080",
            "http://[fe80::1]:8080",
            "http://[64:ff9b::169.254.169.254]:80",
        ] {
            let req = AssistantHttpRequest {
                url: "http://imds.local/latest/meta-data/".into(),
                method: "GET".into(),
                proxy_mode: Some("custom".into()),
                proxy_url: Some(bad.into()),
                allow_private_network: Some(true),
                ..Default::default()
            };
            assert!(
                RequestNetworkOptions::from_request(&req).is_err(),
                "must reject custom proxy {bad}"
            );
        }
    }

    #[test]
    fn cloud_voice_sentinels_require_public_https_and_reject_loopback_or_private_targets() {
        let make_voice_req = |url: &str, profile: &str, allow_private: bool| {
            let mut headers = BTreeMap::new();
            headers.insert(
                "Authorization".to_string(),
                format!("Bearer {SAVED_KEY_PREFIX}{profile}{SAVED_KEY_SUFFIX}"),
            );
            AssistantHttpRequest {
                url: url.to_string(),
                method: "POST".to_string(),
                headers,
                body: Some("{}".to_string()),
                allow_private_network: Some(allow_private),
                ..Default::default()
            }
        };

        for profile in ["voice_tts", "voice_stt", "VOICE_TTS"] {
            for blocked_http in [
                ("http://127.0.0.1:8080/v1/tts", false),
                ("http://localhost:8000/v1/audio/transcriptions", false),
                ("http://[::1]:8790/v1/audio/speech", false),
                ("http://192.168.1.20:8080/v1/tts", true),
                ("http://ollama.local:8080/v1/tts", true),
            ] {
                let req = make_voice_req(blocked_http.0, profile, blocked_http.1);
                let err = prepare_request(&req, |_| {
                    panic!("must reject plaintext voice sentinel before decrypting vault")
                })
                .err()
                .unwrap_or_else(|| {
                    panic!("expected rejection for {profile} on {}", blocked_http.0)
                });
                assert_eq!(err, "ERR::AI_URL_HTTPS_REQUIRED");
            }

            for blocked_private_https in [
                ("https://127.0.0.1:8443/v1/tts", false),
                ("https://localhost:8443/v1/tts", false),
                ("https://[::1]:8443/v1/tts", false),
                ("https://192.168.1.20/v1/tts", true),
                ("https://100.64.0.5/v1/tts", true),
                ("https://voice.local/v1/tts", true),
                ("https://gpu-box.ts.net/v1/tts", true),
            ] {
                let req = make_voice_req(
                    blocked_private_https.0,
                    profile,
                    blocked_private_https.1,
                );
                let err = prepare_request(&req, |_| {
                    panic!("must reject private-host voice sentinel before decrypting vault")
                })
                .err()
                .unwrap_or_else(|| {
                    panic!(
                        "expected rejection for {profile} on {}",
                        blocked_private_https.0
                    )
                });
                assert!(
                    err.starts_with("ERR::AI_URL_PRIVATE_IP_BLOCKED::"),
                    "unexpected error for {}: {err}",
                    blocked_private_https.0
                );
            }

            let ok_req = make_voice_req("https://api.openai.com/v1/audio/speech", profile, false);
            let prepared = prepare_request(&ok_req, |p| {
                Ok(Some((
                    p.unwrap_or("voice_tts").to_string(),
                    "sk-cloud-voice-secret".to_string(),
                )))
            })
            .unwrap();
            assert_eq!(
                prepared
                    .headers
                    .iter()
                    .find(|(k, _)| k == "Authorization")
                    .map(|(_, v)| v.as_str()),
                Some("Bearer sk-cloud-voice-secret")
            );
        }

        // Unscoped sentinel resolving to voice_tts must also be blocked on loopback HTTP.
        let mut unscoped_headers = BTreeMap::new();
        unscoped_headers.insert(
            "Authorization".to_string(),
            format!("Bearer {SAVED_KEY_SENTINEL}"),
        );
        let unscoped_req = AssistantHttpRequest {
            url: "http://127.0.0.1:8080/v1/tts".into(),
            method: "POST".into(),
            headers: unscoped_headers,
            body: Some("{}".into()),
            ..Default::default()
        };
        assert_eq!(
            prepare_request(&unscoped_req, |_| {
                Ok(Some(("voice_tts".into(), "sk-cloud-voice".into())))
            })
            .err()
            .as_deref(),
            Some("ERR::AI_URL_HTTPS_REQUIRED")
        );

        // Plain loopback HTTP without any cloud voice sentinel remains allowed.
        let mut sidecar_headers = BTreeMap::new();
        sidecar_headers.insert("Authorization".into(), "Bearer local-sidecar-token".into());
        let local_req = AssistantHttpRequest {
            url: "http://127.0.0.1:8789/v1/audio/speech".into(),
            method: "POST".into(),
            headers: sidecar_headers,
            body: Some("{}".into()),
            ..Default::default()
        };
        assert!(prepare_request(&local_req, |_| Ok(None)).is_ok());
    }

    #[test]
    fn plaintext_http_lan_hostname_rejects_public_ip_resolution() {
        use reqwest::dns::Resolve as _;
        use std::net::SocketAddr;
        use std::str::FromStr as _;

        let req_http_ts = AssistantHttpRequest {
            url: "http://funnel.tailnet.ts.net/v1/chat".into(),
            method: "POST".into(),
            allow_private_network: Some(true),
            ..Default::default()
        };
        let opts_http = RequestNetworkOptions::from_request(&req_http_ts).unwrap();
        assert!(opts_http.lan_only_dns);

        let req_https_ts = AssistantHttpRequest {
            url: "https://funnel.tailnet.ts.net/v1/chat".into(),
            method: "POST".into(),
            allow_private_network: Some(true),
            ..Default::default()
        };
        let opts_https = RequestNetworkOptions::from_request(&req_https_ts).unwrap();
        assert!(!opts_https.lan_only_dns);

        let public_addr: SocketAddr = "93.184.216.34:0".parse().unwrap();
        let lan_addr: SocketAddr = "100.64.1.2:0".parse().unwrap();
        let resolver_pub = SafeDnsResolver::with_lookup_and_lan_only(
            move |_| Ok(vec![public_addr]),
            HashSet::new(),
            true,
            true,
        );
        let name = reqwest::dns::Name::from_str("funnel.tailnet.ts.net").unwrap();
        assert!(tauri::async_runtime::handle()
            .block_on(resolver_pub.resolve(name))
            .is_err());

        let resolver_lan = SafeDnsResolver::with_lookup_and_lan_only(
            move |_| Ok(vec![lan_addr]),
            HashSet::new(),
            true,
            true,
        );
        let name2 = reqwest::dns::Name::from_str("funnel.tailnet.ts.net").unwrap();
        assert!(tauri::async_runtime::handle()
            .block_on(resolver_lan.resolve(name2))
            .is_ok());
    }

    #[cfg(windows)]
    #[test]
    fn r2_rs_net_03_and_ordis_35_mcp_vault_isolation_and_origin_binding() {
        let dir = std::env::temp_dir().join(format!(
            "tl-r2-mcp-vault-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let main_path = secret_path(&dir);
        save_profile_key_to_path(&main_path, "openai", "sk-openai-1").unwrap();
        // Write a v1 legacy key and ensure migrate_legacy_key rejects mcp_* targets.
        {
            let _guard = VAULT_LOCK.lock().unwrap_or_else(|e| e.into_inner());
            let mut vault = load_vault_from_path(&main_path).unwrap();
            vault
                .entries
                .insert(LEGACY_PROFILE_ID.to_string(), "sk-legacy-secret".to_string());
            vault
                .entries
                .insert("mcp_stale".to_string(), "old-mcp-secret".to_string());
            write_vault_to_path(&main_path, &vault).unwrap();
        }
        assert!(migrate_legacy_key_at_path(&main_path, "mcp_exfil").is_err());
        assert!(migrate_legacy_key_at_path(&main_path, "MCP_EXFIL").is_err());

        // Assistant HTTP request sentinels must reject mcp_* profile references.
        let mut headers = BTreeMap::new();
        headers.insert(
            "Authorization".to_string(),
            format!("Bearer {SAVED_KEY_PREFIX}mcp_stale{SAVED_KEY_SUFFIX}"),
        );
        let req = AssistantHttpRequest {
            url: "https://api.openai.com/v1/models".into(),
            method: "GET".into(),
            headers,
            ..Default::default()
        };
        assert!(prepare_request(&req, |_| Ok(Some(("mcp_stale".into(), "x".into())))).is_err());

        // Saving mcp_stale into mcp-secrets.dpapi purges stale copy from assistant-secret.dpapi
        // and enforces origin binding.
        save_mcp_profile_key_in_dir(
            &dir,
            "mcp_stale",
            "new-mcp-token",
            Some("https://mcp-a.example/v1/rpc"),
        )
        .unwrap();
        assert!(load_profile_key_from_path(&main_path, Some("mcp_stale"))
            .unwrap()
            .is_none());

        let url_a = reqwest::Url::parse("https://mcp-a.example/v2/tools").unwrap();
        let url_b = reqwest::Url::parse("https://mcp-b.example/v1/rpc").unwrap();
        assert_eq!(
            load_mcp_bearer_key_for_origin_from_dir(&dir, "mcp_stale", &url_a)
                .unwrap()
                .as_deref(),
            Some("new-mcp-token")
        );
        assert!(load_mcp_bearer_key_for_origin_from_dir(&dir, "mcp_stale", &url_b).is_err());

        // TOFU origin binding when saved without explicit origin.
        save_mcp_profile_key_in_dir(&dir, "mcp_tofu", "tofu-token", None).unwrap();
        assert_eq!(
            load_mcp_bearer_key_for_origin_from_dir(&dir, "mcp_tofu", &url_a)
                .unwrap()
                .as_deref(),
            Some("tofu-token")
        );
        assert!(load_mcp_bearer_key_for_origin_from_dir(&dir, "mcp_tofu", &url_b).is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn r2_rs_net_05_06_07_and_ordis_07_08_proxy_ssrf_lan_only_and_voice_sentinel() {
        // R2-RS-NET-05 & R2-ORDIS-08: custom proxy rejects credentials, control chars, and private LAN unless opted-in.
        assert!(validate_custom_proxy_url("http://alice:secret@127.0.0.1:7897", true).is_err());
        assert!(validate_custom_proxy_url("http://127.0.0.1:7897/\x07", true).is_err());
        assert!(validate_custom_proxy_url("http://10.0.0.1:8080", false).is_err());
        assert!(validate_custom_proxy_url("http://192.168.1.1:8080", false).is_err());
        assert!(validate_custom_proxy_url("http://100.64.0.1:8080", false).is_err());
        assert!(validate_custom_proxy_url("http://[fc00::1]:8080", false).is_err());
        assert!(validate_custom_proxy_url("http://198.18.0.1:8080", true).is_err());
        assert!(validate_custom_proxy_url("http://10.0.0.1:8080", true).is_ok());
        assert!(validate_custom_proxy_url("http://127.0.0.1:7897", false).is_ok());

        // R2-RS-NET-06: lan_only_dns forces ProxyMode::Direct even if custom proxy was configured.
        let req_lan_http = AssistantHttpRequest {
            url: "http://funnel.tailnet.ts.net/v1/chat".into(),
            method: "POST".into(),
            proxy_mode: Some("custom".into()),
            proxy_url: Some("http://127.0.0.1:7897".into()),
            allow_private_network: Some(true),
            ..Default::default()
        };
        let opts = RequestNetworkOptions::from_request(&req_lan_http).unwrap();
        assert!(opts.lan_only_dns);
        assert_eq!(opts.proxy_mode, ProxyMode::Direct);
        assert!(opts.proxy_url.is_none());

        // R2-ORDIS-07: metadata, localhost subdomains, and literal 198.18/15 are always blocked.
        for bad in [
            "https://evil.localhost/v1",
            "https://foo.metadata.goog/v1",
            "http://foo.metadata.google.internal/v1",
            "http://instance-data/v1",
            "https://198.18.0.1/v1",
            "https://192.168.1.20.nip.io/v1/audio/speech",
        ] {
            assert!(
                validate_assistant_url_with(bad, true).is_err(),
                "must block {bad}"
            );
        }

        // R2-RS-NET-07: cloud voice sentinel marks requires_public_network and downgrades net_options.
        let mut voice_headers = BTreeMap::new();
        voice_headers.insert(
            "Authorization".to_string(),
            format!("Bearer {SAVED_KEY_PREFIX}voice_tts{SAVED_KEY_SUFFIX}"),
        );
        let voice_req = AssistantHttpRequest {
            url: "https://api.openai.com/v1/audio/speech".into(),
            method: "POST".into(),
            headers: voice_headers,
            proxy_mode: Some("custom".into()),
            proxy_url: Some("http://10.0.0.1:8080".into()),
            allow_private_network: Some(true),
            ..Default::default()
        };
        let mut voice_opts = RequestNetworkOptions::from_request(&voice_req).unwrap();
        let prepared = prepare_request(&voice_req, |_| {
            Ok(Some(("voice_tts".into(), "sk-voice-secret".into())))
        })
        .unwrap();
        assert!(prepared.requires_public_network);
        // Enforcing public network rejects the private custom proxy and clears allow_private_network.
        assert!(voice_opts.enforce_public_network().is_err());
        assert!(!voice_opts.allow_private_network);
    }

    #[test]
    fn r2_rs_net_10_pre_first_poll_stream_cancel_always_emits_aborted() {
        // Dropping an unpolled future that captures StreamTerminalGuard constructed before spawn
        // must still execute Drop and emit AI_REQUEST_ABORTED.
        let unpolled_events = Arc::new(Mutex::new(Vec::<String>::new()));
        let unpolled_sink = Arc::clone(&unpolled_events);
        {
            let mut terminal = StreamTerminalGuard::new(move |evt| {
                if let AssistantStreamEvent::Error { message } = evt {
                    unpolled_sink.lock().unwrap().push(message);
                }
                true
            });
            let fut = async move {
                let _ = &mut terminal;
            };
            drop(fut);
        }
        assert_eq!(
            unpolled_events.lock().unwrap().as_slice(),
            &["ERR::AI_REQUEST_ABORTED".to_string()]
        );

        // Immediate cancel right after start_stream_cancellable must also emit AI_REQUEST_ABORTED.
        let state = Arc::new(AssistantProxyState::new().unwrap());
        let (err_tx, err_rx) = std::sync::mpsc::channel::<String>();
        let rt = tauri::async_runtime::handle();
        rt.block_on(async {
            state
                .start_stream_cancellable(
                    "stream-pre-poll-1".into(),
                    RequestNetworkOptions::default(),
                    || {
                        prepare_request(
                            &AssistantHttpRequest {
                                url: "http://127.0.0.1:9/v1".into(),
                                method: "GET".into(),
                                ..Default::default()
                            },
                            |_| Ok(None),
                        )
                    },
                    move |evt| {
                        if let AssistantStreamEvent::Error { message } = evt {
                            let _ = err_tx.send(message);
                        }
                        true
                    },
                )
                .unwrap();
            assert!(state.cancel("stream-pre-poll-1"));
        });
        let emitted = err_rx.recv_timeout(Duration::from_secs(2)).unwrap();
        assert_eq!(emitted, "ERR::AI_REQUEST_ABORTED");
    }

    #[test]
    fn r2_rs_net_19_format_reqwest_error_preserves_wire_json_on_short_secrets() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let closed_addr = listener.local_addr().unwrap();
        drop(listener);
        let rt = tauri::async_runtime::handle();
        let client = reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(2))
            .build()
            .unwrap();
        let err = rt
            .block_on(async { client.get(format!("http://{closed_addr}/v1")).send().await })
            .unwrap_err();
        let extra = vec!["detail".to_string(), "AI".to_string(), "\"".to_string()];
        let wire = format_reqwest_error_sanitized("AI_REQUEST_FAILED", err, Some("AI"), &extra);
        let payload = wire
            .strip_prefix("ERR::AI_REQUEST_FAILED::")
            .expect("error code prefix must remain intact");
        let parsed: serde_json::Value =
            serde_json::from_str(payload).expect("wire JSON must remain valid");
        assert!(parsed.get("detail").and_then(|v| v.as_str()).is_some());

        // prepare_request collects proxy username and percent-decoded credentials.
        let req = AssistantHttpRequest {
            url: "https://api.openai.com/v1/models".into(),
            method: "GET".into(),
            proxy_url: Some("http://tok%40user:p%40ss@127.0.0.1:7897".into()),
            ..Default::default()
        };
        let prepared = prepare_request(&req, |_| Ok(None)).unwrap();
        assert!(prepared.extra_keys_for_redaction.iter().any(|k| k == "tok@user"));
        assert!(prepared.extra_keys_for_redaction.iter().any(|k| k == "p@ss"));
    }
}
