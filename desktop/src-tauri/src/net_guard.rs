use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};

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
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            o[0] == 198 && (o[1] == 18 || o[1] == 19)
        }
        IpAddr::V6(_) => false,
    }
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

pub fn is_allowed_proxy_ip(ip: IpAddr) -> bool {
    if is_exact_loopback_proxy_ip(ip) {
        return true;
    }
    !is_unconditionally_blocked_ip(ip)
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
        assert!(is_allowed_proxy_ip("127.0.0.1".parse().unwrap()));
        assert!(is_allowed_proxy_ip("::1".parse().unwrap()));
        assert!(!is_allowed_proxy_ip("127.0.0.2".parse().unwrap()));
        assert!(!is_allowed_proxy_ip("169.254.169.254".parse().unwrap()));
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
