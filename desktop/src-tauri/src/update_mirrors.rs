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
const DEFAULT_PROBE_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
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

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MirrorProbe {
    pub id: MirrorId,
    pub reachable: bool,
    pub latency_ms: Option<u64>,
    pub status: Option<u16>,
    pub error_kind: Option<&'static str>,
    pub release_url: &'static str,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkCheckReport {
    pub checked_at: String,
    pub recommended: Option<MirrorId>,
    pub mirrors: Vec<MirrorProbe>,
}

fn cache() -> &'static Mutex<Option<(Instant, NetworkCheckReport)>> {
    static CACHE: OnceLock<Mutex<Option<(Instant, NetworkCheckReport)>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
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

fn probe_endpoint(client: &reqwest::blocking::Client, id: MirrorId, url: &str) -> MirrorProbe {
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
            }
        }
        Err(err) => MirrorProbe {
            id,
            reachable: false,
            latency_ms: Some(elapsed_ms),
            status: err.status().map(|s| s.as_u16()),
            error_kind: Some(classify_transport_error(&err)),
            release_url: id.release_page_url(),
        },
    }
}

pub fn rank_mirrors(probes: &[MirrorProbe]) -> Vec<MirrorId> {
    let mut ranked: Vec<&MirrorProbe> = probes.iter().collect();
    // Prefer GitHub when healthy/comparable; automatically promote GitLab when GitHub is
    // degraded (>= 800 ms) and GitLab is meaningfully faster (by >= 500 ms).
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
        (Some(gh), Some(gl)) if gh >= 800 && gl.saturating_add(500) < gh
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

pub fn probe_all() -> Result<NetworkCheckReport, String> {
    probe_all_with_timeout(DEFAULT_PROBE_TIMEOUT)
}

pub fn probe_all_with_timeout(timeout: Duration) -> Result<NetworkCheckReport, String> {
    let client = reqwest::blocking::Client::builder()
        .connect_timeout(timeout)
        .timeout(timeout)
        .build()
        .map_err(|e| crate::i18n_error::with_detail("MIRROR_CLIENT_INIT_FAILED", e))?;

    let probes = std::thread::scope(|scope| {
        let handles: Vec<_> = MirrorId::ALL
            .into_iter()
            .map(|id| {
                let c = client.clone();
                scope.spawn(move || probe_endpoint(&c, id, &id.manifest_url()))
            })
            .collect();
        handles
            .into_iter()
            .filter_map(|handle| handle.join().ok())
            .collect::<Vec<_>>()
    });

    let report = NetworkCheckReport {
        checked_at: chrono::Utc::now().to_rfc3339(),
        recommended: select_recommended(&probes),
        mirrors: probes,
    };
    if let Ok(mut guard) = cache().lock() {
        *guard = Some((Instant::now(), report.clone()));
    }
    Ok(report)
}

pub fn ordered_mirrors() -> Vec<MirrorId> {
    if let Ok(guard) = cache().lock() {
        if let Some((at, report)) = guard.as_ref() {
            if at.elapsed() < PROBE_CACHE_TTL {
                return rank_mirrors(&report.mirrors);
            }
        }
    }
    match probe_all_with_timeout(Duration::from_secs(4)) {
        Ok(report) => rank_mirrors(&report.mirrors),
        Err(_) => MirrorId::ALL.to_vec(),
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
    fn rank_defaults_to_github_and_falls_back_to_gitlab_when_github_unreachable() {
        let github_down = vec![
            MirrorProbe {
                id: MirrorId::Github,
                reachable: false,
                latency_ms: Some(120),
                status: None,
                error_kind: Some("connect"),
                release_url: MirrorId::Github.release_page_url(),
            },
            MirrorProbe {
                id: MirrorId::Gitlab,
                reachable: true,
                latency_ms: Some(340),
                status: Some(200),
                error_kind: None,
                release_url: MirrorId::Gitlab.release_page_url(),
            },
        ];
        assert_eq!(rank_mirrors(&github_down), vec![MirrorId::Gitlab, MirrorId::Github]);
        assert_eq!(select_recommended(&github_down), Some(MirrorId::Gitlab));

        let both_ok_gitlab_faster = vec![
            MirrorProbe {
                id: MirrorId::Github,
                reachable: true,
                latency_ms: Some(260),
                status: Some(200),
                error_kind: None,
                release_url: MirrorId::Github.release_page_url(),
            },
            MirrorProbe {
                id: MirrorId::Gitlab,
                reachable: true,
                latency_ms: Some(110),
                status: Some(200),
                error_kind: None,
                release_url: MirrorId::Gitlab.release_page_url(),
            },
        ];
        assert_eq!(
            rank_mirrors(&both_ok_gitlab_faster),
            vec![MirrorId::Github, MirrorId::Gitlab]
        );
        assert_eq!(select_recommended(&both_ok_gitlab_faster), Some(MirrorId::Github));

        let github_severely_slow = vec![
            MirrorProbe {
                id: MirrorId::Github,
                reachable: true,
                latency_ms: Some(1850),
                status: Some(200),
                error_kind: None,
                release_url: MirrorId::Github.release_page_url(),
            },
            MirrorProbe {
                id: MirrorId::Gitlab,
                reachable: true,
                latency_ms: Some(180),
                status: Some(200),
                error_kind: None,
                release_url: MirrorId::Gitlab.release_page_url(),
            },
        ];
        assert_eq!(
            rank_mirrors(&github_severely_slow),
            vec![MirrorId::Gitlab, MirrorId::Github]
        );
        assert_eq!(select_recommended(&github_severely_slow), Some(MirrorId::Gitlab));

        let none_ok = vec![
            MirrorProbe {
                id: MirrorId::Github,
                reachable: false,
                latency_ms: Some(4000),
                status: None,
                error_kind: Some("timeout"),
                release_url: MirrorId::Github.release_page_url(),
            },
            MirrorProbe {
                id: MirrorId::Gitlab,
                reachable: false,
                latency_ms: Some(50),
                status: Some(503),
                error_kind: Some("http"),
                release_url: MirrorId::Gitlab.release_page_url(),
            },
        ];
        assert_eq!(rank_mirrors(&none_ok), vec![MirrorId::Github, MirrorId::Gitlab]);
        assert_eq!(select_recommended(&none_ok), None);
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
            let probe = probe_endpoint(&client, MirrorId::Gitlab, &format!("http://{addr}/manifest"));
            assert_eq!(probe.reachable, expect_reachable);
            assert_eq!(probe.error_kind, expect_kind);
            server.join().unwrap();
        }
    }
}
