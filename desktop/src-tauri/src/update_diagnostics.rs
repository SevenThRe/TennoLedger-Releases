//! Diagnostics contain only allowlisted categories, never raw error text or URLs.
use crate::update_mirrors::{MirrorId, RouteTransport};
use serde::Serialize;
use std::{error::Error, time::Instant};

const MAX_CAUSES: usize = 8;
const MAX_ATTEMPTS: usize = 8;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RouteAttempt {
    pub mirror: MirrorId,
    pub transport: RouteTransport,
    pub kind: &'static str,
    pub elapsed_ms: Option<u64>,
    pub status: Option<u16>,
}

#[derive(Clone, Debug)]
pub struct ClassifiedFailure {
    pub stage: &'static str,
    pub kind: &'static str,
    pub elapsed_ms: u64,
    pub status: Option<u16>,
    pub causes: Vec<&'static str>,
    pub mirror: Option<MirrorId>,
    pub transport: Option<RouteTransport>,
}

impl ClassifiedFailure {
    pub fn to_attempt(&self) -> Option<RouteAttempt> {
        Some(RouteAttempt {
            mirror: self.mirror?,
            transport: self.transport?,
            kind: self.kind,
            elapsed_ms: Some(self.elapsed_ms),
            status: self.status,
        })
    }

    pub fn to_diagnostic_json(&self, attempts: &[RouteAttempt]) -> String {
        let mut map = serde_json::Map::new();
        map.insert("type".into(), serde_json::json!("update-diagnostic"));
        map.insert("schema".into(), serde_json::json!(1));
        map.insert("stage".into(), serde_json::json!(self.stage));
        map.insert("kind".into(), serde_json::json!(self.kind));
        map.insert("elapsedMs".into(), serde_json::json!(self.elapsed_ms));
        map.insert("status".into(), serde_json::json!(self.status));
        map.insert("causes".into(), serde_json::json!(self.causes));
        if let Some(mirror) = self.mirror {
            map.insert("mirror".into(), serde_json::json!(mirror));
        }
        if let Some(transport) = self.transport {
            map.insert("transport".into(), serde_json::json!(transport));
        }
        if !attempts.is_empty() {
            let capped: Vec<&RouteAttempt> = attempts.iter().take(MAX_ATTEMPTS).collect();
            map.insert("attempts".into(), serde_json::json!(capped));
        }
        serde_json::Value::Object(map).to_string()
    }
}

fn cause_kind(error: &(dyn Error + 'static)) -> &'static str {
    let text = error.to_string().to_ascii_lowercase();
    if text.contains("tls")
        || text.contains("certificate")
        || text.contains("invalidcontenttype")
        || text.contains("invalid peer")
        || text.contains("corrupt message")
        || text.contains("handshake")
    {
        "tls"
    } else if let Some(io) = error.downcast_ref::<std::io::Error>() {
        match io.kind() {
            std::io::ErrorKind::TimedOut => "timeout",
            std::io::ErrorKind::ConnectionRefused => "connection_refused",
            std::io::ErrorKind::ConnectionReset => "connection_reset",
            _ => "io",
        }
    } else {
        "unknown"
    }
}

pub fn classify_failure(
    stage: &'static str,
    kind: &'static str,
    start: Instant,
    status: Option<u16>,
    causes: Vec<&'static str>,
    mirror: Option<MirrorId>,
    transport: Option<RouteTransport>,
) -> ClassifiedFailure {
    ClassifiedFailure {
        stage,
        kind,
        elapsed_ms: start.elapsed().as_millis().min(u64::MAX as u128) as u64,
        status,
        causes: causes.into_iter().take(MAX_CAUSES).collect(),
        mirror,
        transport,
    }
}

pub fn classify_transport(
    stage: &'static str,
    error: &reqwest::Error,
    start: Instant,
    mirror: Option<MirrorId>,
    transport: Option<RouteTransport>,
) -> ClassifiedFailure {
    let mut causes = vec![];
    let mut source = error.source();
    while let Some(e) = source {
        if causes.len() == MAX_CAUSES {
            break;
        }
        causes.push(cause_kind(e));
        source = e.source();
    }
    let kind = if error.is_timeout() {
        "timeout"
    } else if causes.contains(&"tls") {
        "tls"
    } else if error.is_redirect() {
        "redirect"
    } else if error.is_connect() {
        "connect"
    } else if error.is_body() {
        "body"
    } else {
        "transport_unknown"
    };
    classify_failure(
        stage,
        kind,
        start,
        error.status().map(|s| s.as_u16()),
        causes,
        mirror,
        transport,
    )
}

pub fn classify_io(
    stage: &'static str,
    error: &std::io::Error,
    start: Instant,
    mirror: Option<MirrorId>,
    transport: Option<RouteTransport>,
) -> ClassifiedFailure {
    let mut causes = vec![cause_kind(error)];
    let mut source = error.source();
    while let Some(e) = source {
        if causes.len() == MAX_CAUSES {
            break;
        }
        causes.push(cause_kind(e));
        source = e.source();
    }
    classify_failure(stage, "body", start, None, causes, mirror, transport)
}

pub fn failure(
    stage: &'static str,
    kind: &'static str,
    start: Instant,
    status: Option<u16>,
    causes: Vec<&'static str>,
) -> String {
    classify_failure(stage, kind, start, status, causes, None, None).to_diagnostic_json(&[])
}

pub fn transport(stage: &'static str, error: &reqwest::Error, start: Instant) -> String {
    classify_transport(stage, error, start, None, None).to_diagnostic_json(&[])
}

pub fn io(stage: &'static str, error: &std::io::Error, start: Instant) -> String {
    classify_io(stage, error, start, None, None).to_diagnostic_json(&[])
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::Write, net::TcpListener, time::Duration};

    #[test]
    fn controlled_timeout_and_refused_connection() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (_stream, _) = listener.accept().unwrap();
            std::thread::sleep(Duration::from_millis(250));
        });
        let http = reqwest::blocking::Client::builder()
            .no_proxy()
            .timeout(Duration::from_millis(60))
            .build()
            .unwrap();
        let start = Instant::now();
        let error = http
            .get(format!("http://{address}/?token=secret"))
            .send()
            .unwrap_err();
        let value = transport("manifest", &error, start);
        assert!(value.contains("timeout"));
        assert!(!value.contains("secret"));
        server.join().unwrap();

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        drop(listener);
        let http = reqwest::blocking::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let start = Instant::now();
        let error = http.get(format!("http://{address}")).send().unwrap_err();
        let diagnostic = transport("signature", &error, start);
        assert!(diagnostic.contains("connect"), "{diagnostic}");
    }

    #[test]
    fn controlled_tls_protocol_failure() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n")
                .unwrap();
            std::thread::sleep(Duration::from_millis(60));
        });
        let error = reqwest::blocking::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(2))
            .build()
            .unwrap()
            .get(format!("https://{address}/?secret=hidden"))
            .send()
            .unwrap_err();
        let diagnostic = transport("archive", &error, Instant::now());
        assert!(diagnostic.contains("\"tls\""), "{diagnostic}");
        assert!(!diagnostic.contains("hidden"));
        server.join().unwrap();
    }

    #[test]
    fn nested_sources_never_export_credentials_or_untrusted_text() {
        let nested = std::io::Error::other(std::io::Error::other(
            "TLS certificate https://user:password@evil.invalid/a?token=secret Authorization: Bearer private\n\"stage\":\"forged\"",
        ));
        let result = io("archive", &nested, Instant::now());
        for secret in [
            "password",
            "evil.invalid",
            "secret",
            "Authorization",
            "private",
            "forged",
        ] {
            assert!(!result.contains(secret));
        }
        assert!(result.contains("tls"));
        assert_eq!(cause_kind(&std::io::Error::other("unknown remote error")), "io");
    }

    #[test]
    fn route_attempts_are_strictly_allowlisted_and_capped() {
        let nested = std::io::Error::other(
            "TLS handshake https://proxyuser:proxypass@evil.invalid/secret?token=abc",
        );
        let f1 = classify_io(
            "archive",
            &nested,
            Instant::now(),
            Some(MirrorId::Github),
            Some(RouteTransport::Proxy),
        );
        let mut attempts = vec![f1.to_attempt().unwrap()];
        for i in 0..12 {
            attempts.push(RouteAttempt {
                mirror: if i % 2 == 0 {
                    MirrorId::Gitlab
                } else {
                    MirrorId::Github
                },
                transport: if i % 2 == 0 {
                    RouteTransport::Direct
                } else {
                    RouteTransport::Proxy
                },
                kind: "timeout",
                elapsed_ms: Some(1000 + i),
                status: None,
            });
        }
        let json = f1.to_diagnostic_json(&attempts);
        for forbidden in ["proxyuser", "proxypass", "evil.invalid", "secret", "token"] {
            assert!(!json.contains(forbidden), "{json}");
        }
        let parsed: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed["mirror"], "github");
        assert_eq!(parsed["transport"], "proxy");
        assert_eq!(parsed["attempts"].as_array().unwrap().len(), 8);
        assert_eq!(parsed["attempts"][0]["mirror"], "github");
        assert_eq!(parsed["attempts"][0]["transport"], "proxy");
        assert_eq!(parsed["attempts"][1]["mirror"], "gitlab");
        assert_eq!(parsed["attempts"][1]["transport"], "direct");
    }
}
