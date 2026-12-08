//! Same environment/Windows proxy selection as reqwest; never bypass a failed configured proxy.
use hyper_util::client::proxy::matcher::{Intercept, Matcher};
use std::{
    io::{Read, Write},
    net::{Ipv4Addr, Ipv6Addr, TcpStream, ToSocketAddrs},
    time::Duration,
};
use tungstenite::client::IntoClientRequest;

const HOST: &str = "ws.warframe.market";

pub fn request() -> Result<tungstenite::http::Request<()>, String> {
    let mut request = "wss://ws.warframe.market/socket"
        .into_client_request()
        .map_err(|_| crate::i18n_error::code("PRESENCE_TLS_INIT_FAILED"))?;
    request
        .headers_mut()
        .insert("Sec-WebSocket-Protocol", "wfm".parse().unwrap());
    request.headers_mut().insert(
        "User-Agent",
        concat!("TennoLedger/", env!("CARGO_PKG_VERSION"))
            .parse()
            .unwrap(),
    );
    Ok(request)
}

fn tcp(host: &str, port: u16) -> Result<TcpStream, String> {
    let clean_host = host.trim_start_matches('[').trim_end_matches(']');
    let addresses = (clean_host, port)
        .to_socket_addrs()
        .map_err(|_| crate::i18n_error::code("PRESENCE_DNS_FAILED"))?;
    for address in addresses.take(4) {
        if let Ok(stream) = TcpStream::connect_timeout(&address, Duration::from_secs(8)) {
            stream
                .set_read_timeout(Some(Duration::from_secs(10)))
                .map_err(|_| crate::i18n_error::code("PRESENCE_CONNECT_INIT_FAILED"))?;
            stream
                .set_write_timeout(Some(Duration::from_secs(8)))
                .map_err(|_| crate::i18n_error::code("PRESENCE_CONNECT_INIT_FAILED"))?;
            return Ok(stream);
        }
    }
    Err(crate::i18n_error::code("PRESENCE_CONNECT_TIMEOUT"))
}

fn tunnel(stream: &mut TcpStream, auth: Option<&str>) -> Result<(), String> {
    let mut request = format!("CONNECT {HOST}:443 HTTP/1.1\r\nHost: {HOST}:443\r\n");
    if let Some(auth) = auth {
        if auth.contains(['\r', '\n']) {
            return Err(crate::i18n_error::code("PRESENCE_PROXY_AUTH_INVALID"));
        }
        request.push_str(&format!("Proxy-Authorization: {auth}\r\n"));
    }
    request.push_str("\r\n");
    stream
        .write_all(request.as_bytes())
        .map_err(|_| crate::i18n_error::code("PRESENCE_PROXY_TUNNEL_SEND_FAILED"))?;
    let mut response = Vec::new();
    let mut byte = [0u8; 1];
    while response.len() < 16384 && !response.ends_with(b"\r\n\r\n") {
        if stream
            .read(&mut byte)
            .map_err(|_| crate::i18n_error::code("PRESENCE_PROXY_TUNNEL_TIMEOUT"))?
            == 0
        {
            return Err(crate::i18n_error::code("PRESENCE_PROXY_TUNNEL_CLOSED"));
        }
        response.push(byte[0]);
    }
    if !response.ends_with(b"\r\n\r\n") {
        return Err(crate::i18n_error::code("PRESENCE_PROXY_HEADER_TOO_LARGE"));
    }
    let response = String::from_utf8_lossy(&response);
    let mut status = response.lines().next().unwrap_or("").split_whitespace();
    if !matches!(status.next(), Some("HTTP/1.0" | "HTTP/1.1")) {
        return Err(crate::i18n_error::code("PRESENCE_PROXY_RESPONSE_INVALID"));
    }
    match status.next().and_then(|s| s.parse::<u16>().ok()) {
        Some(200) => Ok(()),
        Some(407) => Err(crate::i18n_error::code("PRESENCE_PROXY_AUTH_REQUIRED")),
        Some(code) => Err(crate::i18n_error::with_params("PRESENCE_PROXY_HTTP_REJECTED", serde_json::json!({"status": code}))),
        None => Err(crate::i18n_error::code("PRESENCE_PROXY_RESPONSE_INVALID")),
    }
}

/// RFC 1928 SOCKS5 CONNECT handshake with optional RFC 1929 username/password auth.
fn socks5_tunnel(
    stream: &mut TcpStream,
    target_host: &str,
    target_port: u16,
    auth: Option<(&str, &str)>,
) -> Result<(), String> {
    // 1. Method negotiation.
    if let Some((user, pass)) = auth {
        if user.len() > 255 || pass.len() > 255 {
            return Err(crate::i18n_error::code("PRESENCE_SOCKS5_CRED_TOO_LONG"));
        }
        stream
            .write_all(&[0x05, 0x02, 0x00, 0x02])
            .map_err(|_| crate::i18n_error::code("PRESENCE_SOCKS5_HANDSHAKE_FAILED"))?;
    } else {
        stream
            .write_all(&[0x05, 0x01, 0x00])
            .map_err(|_| crate::i18n_error::code("PRESENCE_SOCKS5_HANDSHAKE_FAILED"))?;
    }

    let mut method_reply = [0u8; 2];
    stream
        .read_exact(&mut method_reply)
        .map_err(|_| crate::i18n_error::code("PRESENCE_SOCKS5_HANDSHAKE_FAILED"))?;
    if method_reply[0] != 0x05 {
        return Err(crate::i18n_error::code("PRESENCE_SOCKS5_HANDSHAKE_FAILED"));
    }
    match method_reply[1] {
        0x00 => {}
        0x02 => {
            let Some((user, pass)) = auth else {
                return Err(crate::i18n_error::code("PRESENCE_SOCKS5_AUTH_REQUIRED"));
            };
            let mut auth_req = Vec::with_capacity(3 + user.len() + pass.len());
            auth_req.push(0x01);
            auth_req.push(user.len() as u8);
            auth_req.extend_from_slice(user.as_bytes());
            auth_req.push(pass.len() as u8);
            auth_req.extend_from_slice(pass.as_bytes());
            stream
                .write_all(&auth_req)
                .map_err(|_| crate::i18n_error::code("PRESENCE_SOCKS5_AUTH_FAILED"))?;
            let mut auth_reply = [0u8; 2];
            stream
                .read_exact(&mut auth_reply)
                .map_err(|_| crate::i18n_error::code("PRESENCE_SOCKS5_AUTH_FAILED"))?;
            if auth_reply[0] != 0x01 || auth_reply[1] != 0x00 {
                return Err(crate::i18n_error::code("PRESENCE_SOCKS5_AUTH_FAILED"));
            }
        }
        0xFF => return Err(crate::i18n_error::code("PRESENCE_SOCKS5_AUTH_REJECTED")),
        _ => return Err(crate::i18n_error::code("PRESENCE_SOCKS5_AUTH_REJECTED")),
    }

    // 2. CONNECT request (always uses ATYP=DOMAIN for hostnames so socks5/socks5h resolve remotely).
    let mut connect_req = Vec::with_capacity(7 + target_host.len());
    connect_req.extend_from_slice(&[0x05, 0x01, 0x00]);
    if let Ok(v4) = target_host.parse::<Ipv4Addr>() {
        connect_req.push(0x01);
        connect_req.extend_from_slice(&v4.octets());
    } else if let Ok(v6) = target_host.parse::<Ipv6Addr>() {
        connect_req.push(0x04);
        connect_req.extend_from_slice(&v6.octets());
    } else {
        let host_bytes = target_host.as_bytes();
        if host_bytes.is_empty() || host_bytes.len() > 255 {
            return Err(crate::i18n_error::code("PRESENCE_SOCKS5_HOST_INVALID"));
        }
        connect_req.push(0x03);
        connect_req.push(host_bytes.len() as u8);
        connect_req.extend_from_slice(host_bytes);
    }
    connect_req.extend_from_slice(&target_port.to_be_bytes());
    stream
        .write_all(&connect_req)
        .map_err(|_| crate::i18n_error::code("PRESENCE_PROXY_TUNNEL_SEND_FAILED"))?;

    // 3. CONNECT reply + drain exact BND.ADDR + BND.PORT bytes.
    let mut header = [0u8; 4];
    stream
        .read_exact(&mut header)
        .map_err(|_| crate::i18n_error::code("PRESENCE_PROXY_TUNNEL_TIMEOUT"))?;
    if header[0] != 0x05 {
        return Err(crate::i18n_error::code("PRESENCE_SOCKS5_RESPONSE_INVALID"));
    }
    if header[1] != 0x00 {
        let code = format!("0x{:02x}", header[1]);
        return Err(crate::i18n_error::with_params("PRESENCE_SOCKS5_TUNNEL_REJECTED", serde_json::json!({"code": code})));
    }
    match header[3] {
        0x01 => {
            let mut rest = [0u8; 6];
            stream
                .read_exact(&mut rest)
                .map_err(|_| crate::i18n_error::code("PRESENCE_SOCKS5_RESPONSE_INVALID"))?;
        }
        0x04 => {
            let mut rest = [0u8; 18];
            stream
                .read_exact(&mut rest)
                .map_err(|_| crate::i18n_error::code("PRESENCE_SOCKS5_RESPONSE_INVALID"))?;
        }
        0x03 => {
            let mut len = [0u8; 1];
            stream
                .read_exact(&mut len)
                .map_err(|_| crate::i18n_error::code("PRESENCE_SOCKS5_RESPONSE_INVALID"))?;
            let mut rest = vec![0u8; len[0] as usize + 2];
            stream
                .read_exact(&mut rest)
                .map_err(|_| crate::i18n_error::code("PRESENCE_SOCKS5_RESPONSE_INVALID"))?;
        }
        _ => return Err(crate::i18n_error::code("PRESENCE_SOCKS5_RESPONSE_INVALID")),
    }
    Ok(())
}

fn matcher_from_proxy_plan(plan: &crate::assistant_proxy::ResolvedProxyPlan) -> Matcher {
    let mut builder = Matcher::builder();
    if let Some(ref http) = plan.http {
        builder = builder.http(http.as_str());
    }
    if let Some(ref https) = plan.https {
        builder = builder.https(https.as_str());
    }
    if let Some(ref all) = plan.all {
        builder = builder.all(all.as_str());
    }
    if let Some(ref no) = plan.no_proxy {
        builder = builder.no(no.as_str());
    }
    builder.build()
}

pub fn open() -> Result<TcpStream, String> {
    let destination = "https://ws.warframe.market/socket"
        .parse()
        .map_err(|_| crate::i18n_error::code("PRESENCE_URL_INVALID"))?;
    let (_, plan) = crate::assistant_proxy::resolve_system_auto_proxy_plan();
    open_with_proxy(matcher_from_proxy_plan(&plan).intercept(&destination))
}

fn open_with_proxy(proxy: Option<Intercept>) -> Result<TcpStream, String> {
    if let Some(proxy) = proxy {
        let scheme = proxy.uri().scheme_str().unwrap_or("");
        let host = proxy.uri().host().ok_or_else(|| crate::i18n_error::code("PRESENCE_PROXY_ADDR_INVALID"))?;
        match scheme {
            "http" => {
                let port = proxy.uri().port_u16().unwrap_or(80);
                let mut stream = tcp(host, port)?;
                tunnel(&mut stream, proxy.basic_auth().and_then(|h| h.to_str().ok()))?;
                Ok(stream)
            }
            "socks5" | "socks5h" => {
                let port = proxy.uri().port_u16().unwrap_or(1080);
                let mut stream = tcp(host, port)?;
                socks5_tunnel(&mut stream, HOST, 443, proxy.raw_auth())?;
                Ok(stream)
            }
            _ => Err(crate::i18n_error::code("PRESENCE_PROXY_SCHEME_UNSUPPORTED")),
        }
    } else {
        tcp(HOST, 443)
    }
}

pub fn handshake_error(
    error: &tungstenite::HandshakeError<
        tungstenite::ClientHandshake<tungstenite::stream::MaybeTlsStream<TcpStream>>,
    >,
) -> String {
    use tungstenite::{Error, HandshakeError};
    match error {
        HandshakeError::Failure(Error::Http(response)) => {
            let status = response.status().as_u16();
            if response
                .headers()
                .get("cf-mitigated")
                .and_then(|h| h.to_str().ok())
                == Some("challenge")
            {
                crate::i18n_error::code("PRESENCE_HANDSHAKE_CF_CHALLENGE")
            } else {
                crate::i18n_error::with_params("PRESENCE_HANDSHAKE_HTTP_REJECTED", serde_json::json!({"status": status}))
            }
        }
        HandshakeError::Failure(Error::Tls(_)) => crate::i18n_error::code("PRESENCE_HANDSHAKE_TLS_FAILED"),
        HandshakeError::Failure(Error::Io(e))
            if matches!(
                e.kind(),
                std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
            ) =>
        {
            crate::i18n_error::code("PRESENCE_HANDSHAKE_TIMEOUT")
        }
        HandshakeError::Failure(Error::Io(_)) => crate::i18n_error::code("PRESENCE_HANDSHAKE_IO_FAILED"),
        _ => crate::i18n_error::code("PRESENCE_HANDSHAKE_FAILED"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn handshake_identifies_product_without_credentials() {
        let r = request().unwrap();
        assert_eq!(r.headers()["Sec-WebSocket-Protocol"], "wfm");
        assert_eq!(
            r.headers()["User-Agent"],
            concat!("TennoLedger/", env!("CARGO_PKG_VERSION"))
        );
        assert!(!r.headers().contains_key("Authorization"));
        assert!(!r.headers().contains_key("Cookie"));
    }

    #[test]
    fn connect_keeps_following_bytes_and_auth_out_of_application_stream() {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut data = Vec::new();
            let mut b = [0];
            while !data.ends_with(b"\r\n\r\n") {
                s.read_exact(&mut b).unwrap();
                data.push(b[0]);
            }
            let request = String::from_utf8(data).unwrap();
            assert!(request.starts_with("CONNECT ws.warframe.market:443 HTTP/1.1\r\n"));
            assert!(request.contains("Proxy-Authorization: Basic fixture\r\n"));
            s.write_all(b"HTTP/1.1 200 Connection established\r\n\r\nnext")
                .unwrap();
        });
        let mut s = tcp("127.0.0.1", address.port()).unwrap();
        tunnel(&mut s, Some("Basic fixture")).unwrap();
        let mut tail = [0; 4];
        s.read_exact(&mut tail).unwrap();
        assert_eq!(&tail, b"next");
        server.join().unwrap();
    }

    #[test]
    fn honors_no_proxy_and_https_selection() {
        let matcher = Matcher::builder()
            .https("http://127.0.0.1:1234")
            .no("localhost")
            .build();
        assert!(matcher
            .intercept(&"https://localhost/".parse().unwrap())
            .is_none());
        assert_eq!(
            matcher
                .intercept(&"https://ws.warframe.market/socket".parse().unwrap())
                .unwrap()
                .uri()
                .port_u16(),
            Some(1234)
        );
    }

    #[test]
    fn errors_do_not_expose_response_bodies() {
        let response = tungstenite::http::Response::builder()
            .status(403)
            .header("cf-mitigated", "challenge")
            .body(Some(b"secret body".to_vec()))
            .unwrap();
        let error = tungstenite::HandshakeError::Failure(tungstenite::Error::Http(Box::new(response)));
        let message = handshake_error(&error);
        assert_eq!(message, "ERR::PRESENCE_HANDSHAKE_CF_CHALLENGE");
        assert!(!message.contains("secret"));
    }

    #[test]
    fn socks5_no_auth_connect_preserves_trailing_stream_bytes() {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut greeting = [0u8; 3];
            s.read_exact(&mut greeting).unwrap();
            assert_eq!(greeting, [0x05, 0x01, 0x00]);
            s.write_all(&[0x05, 0x00]).unwrap();

            let mut head = [0u8; 5];
            s.read_exact(&mut head).unwrap();
            assert_eq!(&head[..4], &[0x05, 0x01, 0x00, 0x03]);
            let mut host_port = vec![0u8; head[4] as usize + 2];
            s.read_exact(&mut host_port).unwrap();
            assert_eq!(&host_port[..head[4] as usize], HOST.as_bytes());
            assert_eq!(&host_port[head[4] as usize..], &443u16.to_be_bytes());

            // Reply with IPv4 BND.ADDR (127.0.0.1:443) followed immediately by app bytes.
            s.write_all(&[0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0x01, 0xbb])
                .unwrap();
            s.write_all(b"tls-start").unwrap();
        });

        let proxy_url = format!("socks5://127.0.0.1:{}", address.port());
        let matcher = Matcher::builder().all(proxy_url).build();
        let intercept = matcher.intercept(&"https://ws.warframe.market/socket".parse().unwrap());
        let mut s = open_with_proxy(intercept).unwrap();
        let mut tail = [0u8; 9];
        s.read_exact(&mut tail).unwrap();
        assert_eq!(&tail, b"tls-start");
        server.join().unwrap();
    }

    #[test]
    fn socks5h_username_password_auth_connect_and_domain_reply() {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut greeting = [0u8; 4];
            s.read_exact(&mut greeting).unwrap();
            assert_eq!(greeting, [0x05, 0x02, 0x00, 0x02]);
            // Select username/password auth (0x02).
            s.write_all(&[0x05, 0x02]).unwrap();

            let mut auth_head = [0u8; 2];
            s.read_exact(&mut auth_head).unwrap();
            assert_eq!(auth_head[0], 0x01);
            let mut user = vec![0u8; auth_head[1] as usize];
            s.read_exact(&mut user).unwrap();
            let mut plen = [0u8; 1];
            s.read_exact(&mut plen).unwrap();
            let mut pass = vec![0u8; plen[0] as usize];
            s.read_exact(&mut pass).unwrap();
            assert_eq!(user, b"tenno");
            assert_eq!(pass, b"secret-pw");
            s.write_all(&[0x01, 0x00]).unwrap();

            let mut req_head = [0u8; 5];
            s.read_exact(&mut req_head).unwrap();
            assert_eq!(&req_head[..4], &[0x05, 0x01, 0x00, 0x03]);
            let mut host_port = vec![0u8; req_head[4] as usize + 2];
            s.read_exact(&mut host_port).unwrap();
            assert_eq!(&host_port[..req_head[4] as usize], HOST.as_bytes());
            assert_eq!(&host_port[req_head[4] as usize..], &443u16.to_be_bytes());

            // Reply with DOMAIN BND.ADDR followed by app bytes.
            let mut reply = vec![0x05, 0x00, 0x00, 0x03, 5];
            reply.extend_from_slice(b"proxy");
            reply.extend_from_slice(&1080u16.to_be_bytes());
            reply.extend_from_slice(b"ok!");
            s.write_all(&reply).unwrap();
        });

        let proxy_url = format!("socks5h://tenno:secret-pw@127.0.0.1:{}", address.port());
        let matcher = Matcher::builder().all(proxy_url).build();
        let intercept = matcher.intercept(&"https://ws.warframe.market/socket".parse().unwrap());
        let mut s = open_with_proxy(intercept).unwrap();
        let mut tail = [0u8; 3];
        s.read_exact(&mut tail).unwrap();
        assert_eq!(&tail, b"ok!");
        server.join().unwrap();
    }

    #[test]
    fn socks5_rejects_bad_auth_and_connect_errors_cleanly() {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            // Connection 1: auth failure.
            let (mut s, _) = listener.accept().unwrap();
            let mut greeting = [0u8; 4];
            s.read_exact(&mut greeting).unwrap();
            s.write_all(&[0x05, 0x02]).unwrap();
            let mut auth_req = [0u8; 5];
            s.read_exact(&mut auth_req).unwrap();
            s.write_all(&[0x01, 0x01]).unwrap();

            // Connection 2: CONNECT refused (0x05).
            let (mut s2, _) = listener.accept().unwrap();
            let mut g2 = [0u8; 3];
            s2.read_exact(&mut g2).unwrap();
            s2.write_all(&[0x05, 0x00]).unwrap();
            let mut r2 = vec![0u8; 7 + HOST.len()];
            s2.read_exact(&mut r2).unwrap();
            s2.write_all(&[0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0])
                .unwrap();
        });

        let mut s1 = tcp("127.0.0.1", address.port()).unwrap();
        let err1 = socks5_tunnel(&mut s1, HOST, 443, Some(("u", "p"))).unwrap_err();
        assert_eq!(err1, "ERR::PRESENCE_SOCKS5_AUTH_FAILED");

        let mut s2 = tcp("127.0.0.1", address.port()).unwrap();
        let err2 = socks5_tunnel(&mut s2, HOST, 443, None).unwrap_err();
        assert!(err2.contains("0x05"));

        server.join().unwrap();
    }

    #[test]
    fn matcher_from_proxy_plan_intercepts_windows_per_protocol_proxy() {
        let win = crate::assistant_proxy::WindowsInternetProxySettings {
            proxy_enable: true,
            proxy_server: Some("http=127.0.0.1:7890;https=127.0.0.1:7890".into()),
            proxy_override: None,
        };
        let plan = crate::assistant_proxy::resolve_system_auto_proxy_plan_with(
            &win,
            &|_| None,
            true,
            &|_| true,
        );
        let matcher = matcher_from_proxy_plan(&plan);
        let uri = "https://ws.warframe.market/socket".parse().unwrap();
        let intercept = matcher.intercept(&uri).expect("should intercept per-protocol proxy");
        assert_eq!(intercept.uri().to_string(), "http://127.0.0.1:7890/");
    }
}
