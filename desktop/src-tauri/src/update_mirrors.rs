//! Release mirror allowlist and concurrent network reachability checks (GitHub + GitLab).
use serde::{Deserialize, Serialize};
use std::{
    error::Error,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

const GITHUB_RELEASES_BASE: &str = "https://github.com/SevenThRe/TennoLedger-Releases/releases/";
const GITLAB_RELEASES_BASE: &str =
    "https://gitlab.com/SevenThRe/TennoLedger-Releases/-/releases/";
const GITLAB_GENERIC_PACKAGE_BASE: &str =
    "https://gitlab.com/api/v4/projects/SevenThRe%2FTennoLedger-Releases/packages/generic/tennoledger/";
const PROBE_CACHE_TTL: Duration = Duration::from_secs(120);
pub(crate) const DEFAULT_PROBE_TIMEOUT: Duration = Duration::from_secs(8);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MirrorId {
    Github,
    Gitlab,
}

impl MirrorId {
    pub const ALL: [MirrorId; 2] = [MirrorId::Github, MirrorId::Gitlab];

    pub fn as_str(self) -> &'static str {
        match self {
            MirrorId::Github => "github",
            MirrorId::Gitlab => "gitlab",
        }
    }

    pub fn alternate(self) -> Self {
        match self {
            MirrorId::Github => MirrorId::Gitlab,
            MirrorId::Gitlab => MirrorId::Github,
        }
    }

    pub fn manifest_url(self) -> String {
        match self {
            MirrorId::Github => format!("{GITHUB_RELEASES_BASE}latest/download/incremental.json"),
            MirrorId::Gitlab => {
                format!("{GITLAB_RELEASES_BASE}permalink/latest/downloads/incremental.json")
            }
        }
    }

    pub fn signature_url(self) -> String {
        match self {
            MirrorId::Github => {
                format!("{GITHUB_RELEASES_BASE}latest/download/incremental.json.sig")
            }
            MirrorId::Gitlab => {
                format!("{GITLAB_RELEASES_BASE}permalink/latest/downloads/incremental.json.sig")
            }
        }
    }

    pub fn archive_url(self, version: &str) -> String {
        match self {
            MirrorId::Github => {
                format!("{GITHUB_RELEASES_BASE}download/v{version}/incremental.bin")
            }
            MirrorId::Gitlab => {
                format!("{GITLAB_GENERIC_PACKAGE_BASE}{version}/incremental.bin")
            }
        }
    }

    pub fn release_page_url(self) -> &'static str {
        match self {
            MirrorId::Github => "https://github.com/SevenThRe/TennoLedger-Releases/releases/latest",
            MirrorId::Gitlab => "https://gitlab.com/SevenThRe/TennoLedger-Releases/-/releases",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RouteTransport {
    Proxy,
    Direct,
}

impl RouteTransport {
    pub fn as_str(self) -> &'static str {
        match self {
            RouteTransport::Proxy => "proxy",
            RouteTransport::Direct => "direct",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateRoute {
    pub mirror: MirrorId,
    pub transport: RouteTransport,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MirrorProbe {
    pub id: MirrorId,
    pub reachable: bool,
    pub latency_ms: Option<u64>,
    pub status: Option<u16>,
    pub error_kind: Option<&'static str>,
    pub release_url: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transport: Option<RouteTransport>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkCheckReport {
    pub checked_at: String,
    pub recommended: Option<MirrorId>,
    pub mirrors: Vec<MirrorProbe>,
}

type ProbeCacheEntry = (Instant, bool, NetworkCheckReport);

fn cache() -> &'static Mutex<Option<ProbeCacheEntry>> {
    static CACHE: OnceLock<Mutex<Option<ProbeCacheEntry>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

fn read_probe_cache(
    slot: &Mutex<Option<ProbeCacheEntry>>,
    has_system_proxy: bool,
    ttl: Duration,
) -> Option<NetworkCheckReport> {
    let guard = slot.lock().ok()?;
    let (at, cached_has_proxy, report) = guard.as_ref()?;
    if *cached_has_proxy == has_system_proxy
        && report.recommended.is_some()
        && at.elapsed() < ttl
    {
        return Some(report.clone());
    }
    None
}

fn store_probe_cache(
    slot: &Mutex<Option<ProbeCacheEntry>>,
    has_system_proxy: bool,
    report: &NetworkCheckReport,
) {
    if let Ok(mut guard) = slot.lock() {
        if report.recommended.is_some() {
            *guard = Some((Instant::now(), has_system_proxy, report.clone()));
        } else {
            *guard = None;
        }
    }
}

fn classify_transport_error(error: &reqwest::Error) -> &'static str {
    if error.is_timeout() {
        return "timeout";
    }
    let mut source = error.source();
    let mut depth = 0usize;
    while let Some(err) = source {
        if depth == 8 {
            break;
        }
        let text = err.to_string().to_ascii_lowercase();
        if text.contains("tls")
            || text.contains("certificate")
            || text.contains("invalidcontenttype")
            || text.contains("invalid peer")
            || text.contains("corrupt message")
            || text.contains("handshake")
        {
            return "tls";
        }
        source = err.source();
        depth += 1;
    }
    if error.is_redirect() {
        "redirect"
    } else if error.is_connect() {
        "connect"
    } else if error.is_body() {
        "body"
    } else {
        "transport_unknown"
    }
}

fn should_probe_direct_fallback(proxy_probe: &MirrorProbe) -> bool {
    !proxy_probe.reachable
        && (proxy_probe.error_kind != Some("http") || proxy_probe.status != Some(404))
}

fn probe_endpoint_with_transport(
    client: &reqwest::blocking::Client,
    id: MirrorId,
    url: &str,
    transport: RouteTransport,
) -> MirrorProbe {
    let started = Instant::now();
    let send_head = client.head(url).send();
    let response = match send_head {
        Ok(resp) if resp.status() == reqwest::StatusCode::METHOD_NOT_ALLOWED => client
            .get(url)
            .header(reqwest::header::RANGE, "bytes=0-0")
            .send(),
        other => other,
    };
    let elapsed_ms = started.elapsed().as_millis().min(u64::MAX as u128) as u64;
    match response {
        Ok(resp) => {
            let code = resp.status().as_u16();
            let reachable = resp.status().is_success();
            MirrorProbe {
                id,
                reachable,
                latency_ms: Some(elapsed_ms),
                status: Some(code),
                error_kind: if reachable { None } else { Some("http") },
                release_url: id.release_page_url(),
                transport: Some(transport),
            }
        }
        Err(err) => MirrorProbe {
            id,
            reachable: false,
            latency_ms: Some(elapsed_ms),
            status: err.status().map(|s| s.as_u16()),
            error_kind: Some(classify_transport_error(&err)),
            release_url: id.release_page_url(),
            transport: Some(transport),
        },
    }
}

fn probe_mirrors_with_clients(
    sys_client: &reqwest::blocking::Client,
    direct_client: Option<&reqwest::blocking::Client>,
    has_system_proxy: bool,
    endpoints: &[(MirrorId, String)],
) -> NetworkCheckReport {
    let primary_transport = if has_system_proxy {
        RouteTransport::Proxy
    } else {
        RouteTransport::Direct
    };
    let probes = std::thread::scope(|scope| {
        let handles: Vec<_> = endpoints
            .iter()
            .map(|(id, url)| {
                let id = *id;
                let url = url.as_str();
                scope.spawn(move || {
                    let first = probe_endpoint_with_transport(sys_client, id, url, primary_transport);
                    if has_system_proxy && should_probe_direct_fallback(&first) {
                        if let Some(direct) = direct_client {
                            let direct_probe = probe_endpoint_with_transport(
                                direct,
                                id,
                                url,
                                RouteTransport::Direct,
                            );
                            if direct_probe.reachable {
                                return direct_probe;
                            }
                            return MirrorProbe {
                                transport: None,
                                ..first
                            };
                        }
                    }
                    first
                })
            })
            .collect();
        handles
            .into_iter()
            .filter_map(|handle| handle.join().ok())
            .collect::<Vec<_>>()
    });

    NetworkCheckReport {
        checked_at: chrono::Utc::now().to_rfc3339(),
        recommended: select_recommended(&probes),
        mirrors: probes,
    }
}

pub fn rank_mirrors(probes: &[MirrorProbe]) -> Vec<MirrorId> {
    let mut ranked: Vec<&MirrorProbe> = probes.iter().collect();
    // Prefer GitHub when healthy; promote GitLab when GitHub is degraded (>= 600 ms)
    // and GitLab is faster by at least 300 ms.
    let gh_ms = probes
        .iter()
        .find(|p| p.id == MirrorId::Github && p.reachable)
        .and_then(|p| p.latency_ms);
    let gl_ms = probes
        .iter()
        .find(|p| p.id == MirrorId::Gitlab && p.reachable)
        .and_then(|p| p.latency_ms);
    let prefer_gitlab_for_speed = matches!(
        (gh_ms, gl_ms),
        (Some(gh), Some(gl)) if gh >= 600 && gl.saturating_add(300) <= gh
    );

    ranked.sort_by_key(|probe| {
        (
            !probe.reachable,
            match probe.id {
                MirrorId::Github => if prefer_gitlab_for_speed { 1u8 } else { 0u8 },
                MirrorId::Gitlab => if prefer_gitlab_for_speed { 0u8 } else { 1u8 },
            },
        )
    });
    let mut ordered: Vec<MirrorId> = ranked.into_iter().map(|p| p.id).collect();
    for id in MirrorId::ALL {
        if !ordered.contains(&id) {
            ordered.push(id);
        }
    }
    ordered
}

pub fn select_recommended(probes: &[MirrorProbe]) -> Option<MirrorId> {
    rank_mirrors(probes)
        .into_iter()
        .find(|id| probes.iter().any(|p| p.id == *id && p.reachable))
}

fn push_unique_route(routes: &mut Vec<UpdateRoute>, route: UpdateRoute) {
    if !routes.contains(&route) {
        routes.push(route);
    }
}

pub fn rank_routes(probes: &[MirrorProbe], has_system_proxy: bool) -> Vec<UpdateRoute> {
    let ranked_mirrors = rank_mirrors(probes);
    let default_transport = if has_system_proxy {
        RouteTransport::Proxy
    } else {
        RouteTransport::Direct
    };
    let mut routes = Vec::with_capacity(if has_system_proxy { 4 } else { 2 });

    for &mirror in &ranked_mirrors {
        if let Some(probe) = probes.iter().find(|p| p.id == mirror && p.reachable) {
            push_unique_route(
                &mut routes,
                UpdateRoute {
                    mirror,
                    transport: probe.transport.unwrap_or(default_transport),
                },
            );
        }
    }

    if has_system_proxy {
        let direct_primary = routes
            .first()
            .is_some_and(|r| r.transport == RouteTransport::Direct);
        if direct_primary {
            push_unique_route(
                &mut routes,
                UpdateRoute {
                    mirror: MirrorId::Gitlab,
                    transport: RouteTransport::Direct,
                },
            );
            push_unique_route(
                &mut routes,
                UpdateRoute {
                    mirror: MirrorId::Github,
                    transport: RouteTransport::Direct,
                },
            );
            for &mirror in &ranked_mirrors {
                push_unique_route(
                    &mut routes,
                    UpdateRoute {
                        mirror,
                        transport: RouteTransport::Proxy,
                    },
                );
            }
        } else {
            for &mirror in &ranked_mirrors {
                push_unique_route(
                    &mut routes,
                    UpdateRoute {
                        mirror,
                        transport: RouteTransport::Proxy,
                    },
                );
            }
            push_unique_route(
                &mut routes,
                UpdateRoute {
                    mirror: MirrorId::Gitlab,
                    transport: RouteTransport::Direct,
                },
            );
            push_unique_route(
                &mut routes,
                UpdateRoute {
                    mirror: MirrorId::Github,
                    transport: RouteTransport::Direct,
                },
            );
        }
    } else {
        for &mirror in &ranked_mirrors {
            push_unique_route(
                &mut routes,
                UpdateRoute {
                    mirror,
                    transport: RouteTransport::Direct,
                },
            );
        }
    }

    routes
}

pub fn build_archive_routes(active: UpdateRoute, has_system_proxy: bool) -> Vec<UpdateRoute> {
    if !has_system_proxy {
        return vec![
            UpdateRoute {
                mirror: active.mirror,
                transport: RouteTransport::Direct,
            },
            UpdateRoute {
                mirror: active.mirror.alternate(),
                transport: RouteTransport::Direct,
            },
        ];
    }
    let mut routes = Vec::with_capacity(4);
    push_unique_route(&mut routes, active);
    push_unique_route(
        &mut routes,
        UpdateRoute {
            mirror: active.mirror.alternate(),
            transport: active.transport,
        },
    );
    match active.transport {
        RouteTransport::Proxy => {
            push_unique_route(
                &mut routes,
                UpdateRoute {
                    mirror: MirrorId::Gitlab,
                    transport: RouteTransport::Direct,
                },
            );
            push_unique_route(
                &mut routes,
                UpdateRoute {
                    mirror: MirrorId::Github,
                    transport: RouteTransport::Direct,
                },
            );
        }
        RouteTransport::Direct => {
            push_unique_route(
                &mut routes,
                UpdateRoute {
                    mirror: active.mirror,
                    transport: RouteTransport::Proxy,
                },
            );
            push_unique_route(
                &mut routes,
                UpdateRoute {
                    mirror: active.mirror.alternate(),
                    transport: RouteTransport::Proxy,
                },
            );
        }
    }
    routes
}

fn probe_all_with_timeout_and_flag(
    timeout: Duration,
) -> Result<(NetworkCheckReport, bool), String> {
    let (sys_client, has_system_proxy) =
        crate::assistant_proxy::build_system_blocking_client_with_proxy_flag(|b| {
            b.connect_timeout(timeout).timeout(timeout)
        })
        .map_err(|e| crate::i18n_error::with_detail("MIRROR_CLIENT_INIT_FAILED", e))?;

    let direct_client = if has_system_proxy {
        Some(
            crate::assistant_proxy::build_direct_blocking_client(|b| {
                b.connect_timeout(timeout).timeout(timeout)
            })
            .map_err(|e| crate::i18n_error::with_detail("MIRROR_CLIENT_INIT_FAILED", e))?,
        )
    } else {
        None
    };

    let endpoints: Vec<(MirrorId, String)> = MirrorId::ALL
        .into_iter()
        .map(|id| (id, id.manifest_url()))
        .collect();
    let report = probe_mirrors_with_clients(
        &sys_client,
        direct_client.as_ref(),
        has_system_proxy,
        &endpoints,
    );
    store_probe_cache(cache(), has_system_proxy, &report);
    Ok((report, has_system_proxy))
}

pub fn probe_all() -> Result<NetworkCheckReport, String> {
    probe_all_with_timeout(DEFAULT_PROBE_TIMEOUT)
}

pub fn probe_all_with_timeout(timeout: Duration) -> Result<NetworkCheckReport, String> {
    probe_all_with_timeout_and_flag(timeout).map(|(report, _)| report)
}

#[allow(dead_code)]
pub fn ordered_mirrors() -> Vec<MirrorId> {
    let has_system_proxy = crate::assistant_proxy::system_proxy_plan_is_active();
    if let Some(report) = read_probe_cache(cache(), has_system_proxy, PROBE_CACHE_TTL) {
        return rank_mirrors(&report.mirrors);
    }
    match probe_all_with_timeout(DEFAULT_PROBE_TIMEOUT) {
        Ok(report) => rank_mirrors(&report.mirrors),
        Err(_) => MirrorId::ALL.to_vec(),
    }
}

pub fn ordered_routes() -> Vec<UpdateRoute> {
    let has_system_proxy = crate::assistant_proxy::system_proxy_plan_is_active();
    if let Some(report) = read_probe_cache(cache(), has_system_proxy, PROBE_CACHE_TTL) {
        return rank_routes(&report.mirrors, has_system_proxy);
    }
    match probe_all_with_timeout_and_flag(DEFAULT_PROBE_TIMEOUT) {
        Ok((report, has_proxy)) => rank_routes(&report.mirrors, has_proxy),
        Err(_) => rank_routes(&[], has_system_proxy),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
    };

    #[test]
    fn default_probe_timeout_is_eight_seconds_and_failed_probes_are_never_cached() {
        assert_eq!(DEFAULT_PROBE_TIMEOUT, Duration::from_secs(8));

        let slot: Mutex<Option<ProbeCacheEntry>> = Mutex::new(None);
        let unreachable_report = NetworkCheckReport {
            checked_at: "2026-12-09T00:00:00Z".into(),
            recommended: None,
            mirrors: vec![
                MirrorProbe {
                    id: MirrorId::Github,
                    reachable: false,
                    latency_ms: Some(8000),
                    status: None,
                    error_kind: Some("timeout"),
                    release_url: MirrorId::Github.release_page_url(),
                    transport: None,
                },
                MirrorProbe {
                    id: MirrorId::Gitlab,
                    reachable: false,
                    latency_ms: Some(8000),
                    status: None,
                    error_kind: Some("timeout"),
                    release_url: MirrorId::Gitlab.release_page_url(),
                    transport: None,
                },
            ],
        };
        store_probe_cache(&slot, true, &unreachable_report);
        assert!(read_probe_cache(&slot, true, PROBE_CACHE_TTL).is_none());

        let reachable_report = NetworkCheckReport {
            checked_at: "2026-12-09T00:00:01Z".into(),
            recommended: Some(MirrorId::Gitlab),
            mirrors: vec![MirrorProbe {
                id: MirrorId::Gitlab,
                reachable: true,
                latency_ms: Some(4600),
                status: Some(200),
                error_kind: None,
                release_url: MirrorId::Gitlab.release_page_url(),
                transport: Some(RouteTransport::Direct),
            }],
        };
        store_probe_cache(&slot, true, &reachable_report);
        assert_eq!(
            read_probe_cache(&slot, true, PROBE_CACHE_TTL)
                .and_then(|r| r.recommended),
            Some(MirrorId::Gitlab)
        );
        // Proxy topology change invalidates cache.
        assert!(read_probe_cache(&slot, false, PROBE_CACHE_TTL).is_none());
        // Subsequent all-unreachable probe clears stale positive cache.
        store_probe_cache(&slot, true, &unreachable_report);
        assert!(read_probe_cache(&slot, true, PROBE_CACHE_TTL).is_none());
    }

    #[test]
    fn rank_defaults_to_github_and_promotes_gitlab_when_github_unreachable_or_degraded() {
        let github_down = vec![
            MirrorProbe {
                id: MirrorId::Github,
                reachable: false,
                latency_ms: Some(120),
                status: None,
                error_kind: Some("connect"),
                release_url: MirrorId::Github.release_page_url(),
                transport: Some(RouteTransport::Direct),
            },
            MirrorProbe {
                id: MirrorId::Gitlab,
                reachable: true,
                latency_ms: Some(340),
                status: Some(200),
                error_kind: None,
                release_url: MirrorId::Gitlab.release_page_url(),
                transport: Some(RouteTransport::Direct),
            },
        ];
        assert_eq!(
            rank_mirrors(&github_down),
            vec![MirrorId::Gitlab, MirrorId::Github]
        );
        assert_eq!(select_recommended(&github_down), Some(MirrorId::Gitlab));

        let both_ok_gitlab_slightly_faster = vec![
            MirrorProbe {
                id: MirrorId::Github,
                reachable: true,
                latency_ms: Some(260),
                status: Some(200),
                error_kind: None,
                release_url: MirrorId::Github.release_page_url(),
                transport: Some(RouteTransport::Proxy),
            },
            MirrorProbe {
                id: MirrorId::Gitlab,
                reachable: true,
                latency_ms: Some(110),
                status: Some(200),
                error_kind: None,
                release_url: MirrorId::Gitlab.release_page_url(),
                transport: Some(RouteTransport::Proxy),
            },
        ];
        assert_eq!(
            rank_mirrors(&both_ok_gitlab_slightly_faster),
            vec![MirrorId::Github, MirrorId::Gitlab]
        );
        assert_eq!(
            select_recommended(&both_ok_gitlab_slightly_faster),
            Some(MirrorId::Github)
        );

        let github_degraded = vec![
            MirrorProbe {
                id: MirrorId::Github,
                reachable: true,
                latency_ms: Some(650),
                status: Some(200),
                error_kind: None,
                release_url: MirrorId::Github.release_page_url(),
                transport: Some(RouteTransport::Proxy),
            },
            MirrorProbe {
                id: MirrorId::Gitlab,
                reachable: true,
                latency_ms: Some(320),
                status: Some(200),
                error_kind: None,
                release_url: MirrorId::Gitlab.release_page_url(),
                transport: Some(RouteTransport::Proxy),
            },
        ];
        assert_eq!(
            rank_mirrors(&github_degraded),
            vec![MirrorId::Gitlab, MirrorId::Github]
        );
        assert_eq!(select_recommended(&github_degraded), Some(MirrorId::Gitlab));

        let none_ok = vec![
            MirrorProbe {
                id: MirrorId::Github,
                reachable: false,
                latency_ms: Some(8000),
                status: None,
                error_kind: Some("timeout"),
                release_url: MirrorId::Github.release_page_url(),
                transport: None,
            },
            MirrorProbe {
                id: MirrorId::Gitlab,
                reachable: false,
                latency_ms: Some(50),
                status: Some(503),
                error_kind: Some("http"),
                release_url: MirrorId::Gitlab.release_page_url(),
                transport: None,
            },
        ];
        assert_eq!(
            rank_mirrors(&none_ok),
            vec![MirrorId::Github, MirrorId::Gitlab]
        );
        assert_eq!(select_recommended(&none_ok), None);
    }

    #[test]
    fn rank_routes_includes_direct_fallback_prioritizing_gitlab_direct() {
        let proxy_ok = vec![
            MirrorProbe {
                id: MirrorId::Github,
                reachable: true,
                latency_ms: Some(200),
                status: Some(200),
                error_kind: None,
                release_url: MirrorId::Github.release_page_url(),
                transport: Some(RouteTransport::Proxy),
            },
            MirrorProbe {
                id: MirrorId::Gitlab,
                reachable: true,
                latency_ms: Some(250),
                status: Some(200),
                error_kind: None,
                release_url: MirrorId::Gitlab.release_page_url(),
                transport: Some(RouteTransport::Proxy),
            },
        ];
        assert_eq!(
            rank_routes(&proxy_ok, true),
            vec![
                UpdateRoute {
                    mirror: MirrorId::Github,
                    transport: RouteTransport::Proxy,
                },
                UpdateRoute {
                    mirror: MirrorId::Gitlab,
                    transport: RouteTransport::Proxy,
                },
                UpdateRoute {
                    mirror: MirrorId::Gitlab,
                    transport: RouteTransport::Direct,
                },
                UpdateRoute {
                    mirror: MirrorId::Github,
                    transport: RouteTransport::Direct,
                },
            ]
        );

        let gitlab_won_via_direct = vec![
            MirrorProbe {
                id: MirrorId::Github,
                reachable: false,
                latency_ms: Some(3000),
                status: None,
                error_kind: Some("tls"),
                release_url: MirrorId::Github.release_page_url(),
                transport: None,
            },
            MirrorProbe {
                id: MirrorId::Gitlab,
                reachable: true,
                latency_ms: Some(4500),
                status: Some(200),
                error_kind: None,
                release_url: MirrorId::Gitlab.release_page_url(),
                transport: Some(RouteTransport::Direct),
            },
        ];
        assert_eq!(
            rank_routes(&gitlab_won_via_direct, true),
            vec![
                UpdateRoute {
                    mirror: MirrorId::Gitlab,
                    transport: RouteTransport::Direct,
                },
                UpdateRoute {
                    mirror: MirrorId::Github,
                    transport: RouteTransport::Direct,
                },
                UpdateRoute {
                    mirror: MirrorId::Gitlab,
                    transport: RouteTransport::Proxy,
                },
                UpdateRoute {
                    mirror: MirrorId::Github,
                    transport: RouteTransport::Proxy,
                },
            ]
        );

        assert_eq!(
            rank_routes(&gitlab_won_via_direct, false),
            vec![
                UpdateRoute {
                    mirror: MirrorId::Gitlab,
                    transport: RouteTransport::Direct,
                },
                UpdateRoute {
                    mirror: MirrorId::Github,
                    transport: RouteTransport::Direct,
                },
            ]
        );
    }

    #[test]
    fn probe_falls_back_from_failing_proxy_to_direct_client() {
        // Dead proxy port simulates broken local proxy; direct client reaches real listener.
        let dead_proxy = TcpListener::bind("127.0.0.1:0").unwrap();
        let dead_proxy_addr = dead_proxy.local_addr().unwrap();
        drop(dead_proxy);

        let origin = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin_addr = origin.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut s, _) = origin.accept().unwrap();
            let mut buf = [0u8; 1024];
            let _ = s.read(&mut buf);
            write!(
                s,
                "HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            )
            .unwrap();
        });

        let broken_proxy_client = reqwest::blocking::Client::builder()
            .proxy(reqwest::Proxy::all(format!("http://{dead_proxy_addr}")).unwrap())
            .connect_timeout(Duration::from_secs(2))
            .timeout(Duration::from_secs(2))
            .build()
            .unwrap();
        let direct_client = reqwest::blocking::Client::builder()
            .no_proxy()
            .connect_timeout(Duration::from_secs(2))
            .timeout(Duration::from_secs(2))
            .build()
            .unwrap();

        let report = probe_mirrors_with_clients(
            &broken_proxy_client,
            Some(&direct_client),
            true,
            &[(MirrorId::Gitlab, format!("http://{origin_addr}/manifest"))],
        );
        server.join().unwrap();

        assert_eq!(report.recommended, Some(MirrorId::Gitlab));
        assert_eq!(report.mirrors.len(), 1);
        assert!(report.mirrors[0].reachable);
        assert_eq!(report.mirrors[0].transport, Some(RouteTransport::Direct));
    }

    #[test]
    fn mirror_urls_are_https_and_well_formed() {
        for id in MirrorId::ALL {
            for url in [
                id.manifest_url(),
                id.signature_url(),
                id.archive_url("0.1.15"),
                id.release_page_url().to_string(),
            ] {
                let parsed = reqwest::Url::parse(&url).unwrap();
                assert_eq!(parsed.scheme(), "https");
                assert!(parsed.username().is_empty());
                assert!(parsed.password().is_none());
            }
        }
    }

    #[test]
    fn probe_handles_200_405_fallback_and_http_errors() {
        for (head_status, expect_reachable, expect_kind) in [
            (200, true, None),
            (405, true, None),
            (404, false, Some("http")),
            (503, false, Some("http")),
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let addr = listener.local_addr().unwrap();
            let server = std::thread::spawn(move || {
                let (mut s1, _) = listener.accept().unwrap();
                let mut buf = [0u8; 1024];
                let _ = s1.read(&mut buf);
                write!(
                    s1,
                    "HTTP/1.1 {head_status} Test\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                )
                .unwrap();
                if head_status == 405 {
                    let (mut s2, _) = listener.accept().unwrap();
                    let _ = s2.read(&mut buf);
                    write!(
                        s2,
                        "HTTP/1.1 206 Partial Content\r\nContent-Length: 1\r\nContent-Range: bytes 0-0/1\r\nConnection: close\r\n\r\nx"
                    )
                    .unwrap();
                }
            });
            let client = reqwest::blocking::Client::builder()
                .no_proxy()
                .timeout(Duration::from_secs(2))
                .build()
                .unwrap();
            let probe = probe_endpoint_with_transport(
                &client,
                MirrorId::Gitlab,
                &format!("http://{addr}/manifest"),
                RouteTransport::Direct,
            );
            assert_eq!(probe.reachable, expect_reachable);
            assert_eq!(probe.error_kind, expect_kind);
            assert_eq!(probe.transport, Some(RouteTransport::Direct));
            server.join().unwrap();
        }
    }

    #[test]
    fn should_probe_direct_fallback_retries_proxy_blocks_but_not_404() {
        let probe = |reachable: bool, error_kind: Option<&'static str>, status: Option<u16>| MirrorProbe {
            id: MirrorId::Github,
            reachable,
            latency_ms: Some(10),
            status,
            error_kind,
            release_url: MirrorId::Github.release_page_url(),
            transport: Some(RouteTransport::Proxy),
        };
        assert!(!should_probe_direct_fallback(&probe(true, None, Some(200))));
        assert!(!should_probe_direct_fallback(&probe(false, Some("http"), Some(404))));
        for status in [403, 407, 408, 429, 500, 502, 503] {
            assert!(
                should_probe_direct_fallback(&probe(false, Some("http"), Some(status))),
                "status {status} should fall back to Direct"
            );
        }
        for kind in ["connect", "timeout", "tls"] {
            assert!(should_probe_direct_fallback(&probe(false, Some(kind), None)));
        }
    }
}
