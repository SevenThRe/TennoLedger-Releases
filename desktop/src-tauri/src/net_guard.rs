use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, ToSocketAddrs};

pub fn is_unconditionally_blocked_ipv4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    ip.is_loopback()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_multicast()
        || ip.is_broadcast()
        || o[0] == 0
        || (o[0] == 192 && o[1] == 0 && (o[2] == 0 || o[2] == 2))
        || (o[0] == 192 && o[1] == 88 && o[2] == 99)
        || (o[0] == 198 && o[1] == 51 && o[2] == 100)
        || (o[0] == 203 && o[1] == 0 && o[2] == 113)
        || o[0] >= 240
}

pub fn is_opt_in_private_ipv4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    ip.is_private() || (o[0] == 100 && (64..=127).contains(&o[1]))
}

pub fn is_disallowed_remote_ipv4(ip: Ipv4Addr, allow_private_network: bool) -> bool {
    if is_unconditionally_blocked_ipv4(ip) {
        return true;
    }
    !allow_private_network && is_opt_in_private_ipv4(ip)
}

pub fn is_tun_fake_ipv4(ip: IpAddr) -> bool {
    let v4 = match ip {
        IpAddr::V4(v4) => v4,
        IpAddr::V6(v6) => match v6.to_ipv4_mapped().or_else(|| v6.to_ipv4()) {
            Some(v4) => v4,
            None => return false,
        },
    };
    let o = v4.octets();
    o[0] == 198 && (o[1] == 18 || o[1] == 19)
}

pub fn is_ipv6_ula(ip: IpAddr) -> bool {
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

pub fn is_unconditionally_blocked_ipv6(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped().or_else(|| ip.to_ipv4()) {
        return is_unconditionally_blocked_ipv4(v4);
    }
    let s = ip.segments();
    let is_siit = s[0] == 0 && s[1] == 0 && s[2] == 0 && s[3] == 0 && s[4] == 0xffff && s[5] == 0;
    let is_nat64 = s[0] == 0x0064 && s[1] == 0xff9b && (s[2] == 0 || s[2] == 1);
    let is_6to4 = s[0] == 0x2002;
    let is_teredo = s[0] == 0x2001 && s[1] == 0x0000;
    let is_discard = s[0] == 0x0100 && s[1] == 0 && s[2] == 0 && s[3] == 0;
    let is_doc = s[0] == 0x2001 && s[1] == 0x0db8;
    let is_link_local = (s[0] & 0xffc0) == 0xfe80;
    let is_site_local = (s[0] & 0xffc0) == 0xfec0;

    ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        || is_siit
        || is_nat64
        || is_6to4
        || is_teredo
        || is_discard
        || is_doc
        || is_link_local
        || is_site_local
}

pub fn is_opt_in_private_ipv6(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped().or_else(|| ip.to_ipv4()) {
        return is_opt_in_private_ipv4(v4);
    }
    (ip.segments()[0] & 0xfe00) == 0xfc00
}

pub fn is_disallowed_remote_ipv6(ip: Ipv6Addr, allow_private_network: bool) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped().or_else(|| ip.to_ipv4()) {
        return is_disallowed_remote_ipv4(v4, allow_private_network);
    }
    if is_unconditionally_blocked_ipv6(ip) {
        return true;
    }
    !allow_private_network && is_opt_in_private_ipv6(ip)
}

pub fn is_unconditionally_blocked_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_unconditionally_blocked_ipv4(v4),
        IpAddr::V6(v6) => is_unconditionally_blocked_ipv6(v6),
    }
}

pub fn is_opt_in_private_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_opt_in_private_ipv4(v4),
        IpAddr::V6(v6) => is_opt_in_private_ipv6(v6),
    }
}

pub fn is_disallowed_remote_ip(ip: IpAddr, allow_private_network: bool) -> bool {
    match ip {
        IpAddr::V4(v4) => is_disallowed_remote_ipv4(v4, allow_private_network),
        IpAddr::V6(v6) => is_disallowed_remote_ipv6(v6, allow_private_network),
    }
}

pub fn is_exact_loopback_proxy_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4 == Ipv4Addr::LOCALHOST,
        IpAddr::V6(v6) => v6 == Ipv6Addr::LOCALHOST,
    }
}

pub fn is_allowed_proxy_ip(ip: IpAddr, allow_private_network: bool) -> bool {
    if is_exact_loopback_proxy_ip(ip) {
        return true;
    }
    if is_unconditionally_blocked_ip(ip) || is_tun_fake_ipv4(ip) {
        return false;
    }
    allow_private_network || !is_opt_in_private_ip(ip)
}

fn normalize_host(host: &str) -> String {
    host.trim()
        .trim_matches(['[', ']'])
        .trim_end_matches('.')
        .to_ascii_lowercase()
}

fn matches_domain_or_sub(normalized: &str, domain: &str) -> bool {
    normalized == domain
        || (normalized.len() > domain.len()
            && normalized.ends_with(domain)
            && normalized.as_bytes()[normalized.len() - domain.len() - 1] == b'.')
}

pub fn is_always_blocked_hostname(host: &str) -> bool {
    let normalized = normalize_host(host);
    if normalized.is_empty() {
        return false;
    }
    matches_domain_or_sub(&normalized, "metadata.goog")
        || matches_domain_or_sub(&normalized, "metadata.google.internal")
        || matches_domain_or_sub(&normalized, "instance-data")
        || normalized.ends_with(".localhost")
        || normalized == "localhost.localdomain"
        || normalized.ends_with(".localdomain")
        || normalized == "ip6-localhost"
        || normalized == "ip6-loopback"
}

pub fn is_wildcard_ip_rebind_hostname(host: &str) -> bool {
    let normalized = normalize_host(host);
    if normalized.is_empty() {
        return false;
    }
    matches_domain_or_sub(&normalized, "nip.io")
        || matches_domain_or_sub(&normalized, "sslip.io")
        || matches_domain_or_sub(&normalized, "xip.io")
        || matches_domain_or_sub(&normalized, "localtest.me")
        || matches_domain_or_sub(&normalized, "lvh.me")
        || matches_domain_or_sub(&normalized, "vcap.me")
}

pub fn is_private_lan_hostname(host: &str) -> bool {
    let normalized = normalize_host(host);
    if normalized.is_empty() || normalized == "localhost" {
        return false;
    }
    if normalized.parse::<IpAddr>().is_ok() {
        return false;
    }
    !normalized.contains('.')
        || normalized.ends_with(".local")
        || normalized.ends_with(".lan")
        || normalized.ends_with(".internal")
        || normalized.ends_with(".home.arpa")
        || normalized.ends_with(".ts.net")
}

pub fn preflight_check_proxied_target_with<F>(
    host: &str,
    port: u16,
    allow_private_network: bool,
    lookup: F,
) -> Result<(), String>
where
    F: FnOnce(&str, u16) -> std::io::Result<Vec<SocketAddr>>,
{
    let normalized = normalize_host(host);
    if normalized.is_empty() {
        return Err("missing host".to_string());
    }
    if is_always_blocked_hostname(&normalized) || is_wildcard_ip_rebind_hostname(&normalized) {
        return Err(normalized);
    }
    if normalized == "localhost" {
        return Ok(());
    }
    if let Ok(ip) = normalized.parse::<IpAddr>() {
        if is_exact_loopback_proxy_ip(ip) {
            return Ok(());
        }
        if is_disallowed_remote_ip(ip, allow_private_network) || is_tun_fake_ipv4(ip) {
            return Err(ip.to_string());
        }
        return Ok(());
    }
    if !allow_private_network && is_private_lan_hostname(&normalized) {
        return Err(normalized);
    }
    match lookup(&normalized, port) {
        Ok(addrs) if !addrs.is_empty() => {
            let filtered = filter_tun_dual_stack_addrs(addrs);
            if filtered.is_empty() {
                return Err(normalized);
            }
            for addr in filtered {
                if is_disallowed_remote_ip(addr.ip(), allow_private_network) {
                    return Err(addr.ip().to_string());
                }
            }
            Ok(())
        }
        _ => Err(normalized),
    }
}

pub fn preflight_check_proxied_target(
    host: &str,
    port: u16,
    allow_private_network: bool,
) -> Result<(), String> {
    preflight_check_proxied_target_with(host, port, allow_private_network, |h, p| {
        (h, p).to_socket_addrs().map(|iter| iter.collect())
    })
}

pub fn filter_tun_dual_stack_addrs(addrs: Vec<SocketAddr>) -> Vec<SocketAddr> {
    let has_tun_fake_v4 = addrs.iter().any(|addr| is_tun_fake_ipv4(addr.ip()));
    let mut filtered: Vec<SocketAddr> = if has_tun_fake_v4 {
        addrs
            .into_iter()
            .filter(|addr| !is_ipv6_ula(addr.ip()))
            .collect()
    } else {
        addrs
    };
    filtered.sort_by_key(|addr| addr.is_ipv6());
    filtered
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_ipv6_tunnel_and_translation_ssrf_vectors() {
        for raw in [
            "64:ff9b::169.254.169.254",
            "64:ff9b:1::10.0.0.1",
            "::ffff:0:127.0.0.1",
            "2002:7f00:0001::1",
            "2001:0000:4136:e378:8000:63bf:3fff:fdd2",
            "fec0::1",
            "fe80::1",
            "::ffff:127.0.0.2",
            "169.254.169.254",
            "127.0.0.2",
            "0.0.0.0",
        ] {
            let ip: IpAddr = raw.parse().unwrap();
            assert!(is_unconditionally_blocked_ip(ip), "must block {raw}");
            assert!(is_disallowed_remote_ip(ip, true), "must block even with allow_private_network: {raw}");
        }
        assert!(!is_disallowed_remote_ip("1.1.1.1".parse().unwrap(), false));
        assert!(!is_disallowed_remote_ip("2606:4700:4700::1111".parse().unwrap(), false));
        assert!(is_allowed_proxy_ip("127.0.0.1".parse().unwrap(), false));
        assert!(is_allowed_proxy_ip("::1".parse().unwrap(), false));
        assert!(is_allowed_proxy_ip("1.1.1.1".parse().unwrap(), false));
        assert!(!is_allowed_proxy_ip("127.0.0.2".parse().unwrap(), false));
        assert!(!is_allowed_proxy_ip("169.254.169.254".parse().unwrap(), true));
        assert!(!is_allowed_proxy_ip("198.18.0.1".parse().unwrap(), true));
        for mapped_tun in ["::ffff:198.18.0.1", "::ffff:198.19.255.254", "::198.18.0.1"] {
            let ip: IpAddr = mapped_tun.parse().unwrap();
            assert!(is_tun_fake_ipv4(ip), "must detect mapped TUN fake IP {mapped_tun}");
            assert!(
                !is_allowed_proxy_ip(ip, true),
                "must block mapped TUN fake proxy {mapped_tun}"
            );
            assert!(
                preflight_check_proxied_target_with(mapped_tun, 443, true, |_, _| Ok(vec![]))
                    .is_err(),
                "must block mapped TUN fake target {mapped_tun}"
            );
        }
        for private_raw in [
            "10.0.0.1",
            "172.16.0.1",
            "192.168.1.1",
            "100.64.0.1",
            "fc00::1",
            "fd12:3456:789a::1",
            "::ffff:10.0.0.1",
        ] {
            let ip: IpAddr = private_raw.parse().unwrap();
            assert!(!is_allowed_proxy_ip(ip, false), "must block private proxy {private_raw} when opt-in false");
            assert!(is_allowed_proxy_ip(ip, true), "must allow private proxy {private_raw} when opt-in true");
        }
    }

    #[test]
    fn blocks_metadata_and_wildcard_rebind_hostnames() {
        for blocked in [
            "metadata.goog",
            "foo.metadata.goog",
            "metadata.google.internal",
            "foo.metadata.google.internal",
            "instance-data",
            "evil.localhost",
            "localhost.localdomain",
            "169.254.169.254.nip.io",
            "127.0.0.1.sslip.io",
            "192.168.1.20.xip.io",
        ] {
            assert!(
                preflight_check_proxied_target_with(blocked, 443, true, |_, _| Ok(vec![])).is_err(),
                "must block {blocked}"
            );
        }
        assert!(
            preflight_check_proxied_target_with("api.openai.com", 443, false, |_, _| {
                Ok(vec![SocketAddr::new("198.18.0.25".parse().unwrap(), 443)])
            })
            .is_ok()
        );
        assert!(
            preflight_check_proxied_target_with("evil.example.com", 443, false, |_, _| {
                Ok(vec![SocketAddr::new("169.254.169.254".parse().unwrap(), 443)])
            })
            .is_err()
        );
        assert!(
            preflight_check_proxied_target_with("unresolved.example.com", 443, false, |_, _| {
                Ok(vec![])
            })
            .is_err()
        );
        assert!(
            preflight_check_proxied_target_with("dnsfail.example.com", 443, false, |_, _| {
                Err(std::io::Error::other("dns lookup failed"))
            })
            .is_err()
        );
    }

    #[test]
    fn filters_clash_tun_dual_stack_ula_when_fake_ipv4_present() {
        let addrs = vec![
            SocketAddr::new("fc00::1".parse().unwrap(), 443),
            SocketAddr::new("198.18.0.25".parse().unwrap(), 443),
        ];
        let filtered = filter_tun_dual_stack_addrs(addrs);
        assert_eq!(filtered.len(), 1);
        assert_eq!(filtered[0].ip().to_string(), "198.18.0.25");
    }
}
