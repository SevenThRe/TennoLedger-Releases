use std::sync::OnceLock;

pub fn redact_secrets_in_text(raw: &str) -> String {
    static RE_URL_USERINFO: OnceLock<regex::Regex> = OnceLock::new();
    static RE_QUERY_SECRET: OnceLock<regex::Regex> = OnceLock::new();
    static RE_QUOTED_HEADER: OnceLock<regex::Regex> = OnceLock::new();
    static RE_DIGEST_AUTH: OnceLock<regex::Regex> = OnceLock::new();
    static RE_COOKIE_HEADER: OnceLock<regex::Regex> = OnceLock::new();
    static RE_AUTH_HEADER_MULTI: OnceLock<regex::Regex> = OnceLock::new();
    static RE_AUTH_SCHEME: OnceLock<regex::Regex> = OnceLock::new();
    static RE_HEADER_SECRET: OnceLock<regex::Regex> = OnceLock::new();
    static RE_API_KEY: OnceLock<regex::Regex> = OnceLock::new();

    let re_userinfo = RE_URL_USERINFO.get_or_init(|| {
        regex::Regex::new(r#"(?i)\b((?:https?|socks5h?|socks4a?|wss?)://)[^/\s"'<>]+@"#)
            .expect("valid userinfo regex")
    });
    let re_query = RE_QUERY_SECRET.get_or_init(|| {
        regex::Regex::new(r#"(?i)([?&](?:key|api[_-]?key|apikey|token|api[_-]?token|auth[_-]?token|access[_-]?token|refresh[_-]?token|id[_-]?token|auth|secret|client[_-]?secret|password|sig|signature|x-amz-signature|x-amz-credential|x-amz-security-token|jwt)=)[^&\s"'<>)\]\[]+"#)
            .expect("valid query secret regex")
    });
    let re_quoted_header = RE_QUOTED_HEADER.get_or_init(|| {
        regex::Regex::new(r#"(?i)(["']?\b(?:authorization|proxy[-_]?authorization|x-api-key|api[-_]?key|x-goog-api-key|x-auth-token|access[-_]?token|(?:api|auth|refresh|id)[-_]?token|token|client[-_]?secret|secret|password|jwt|mcp-session-id|cookie|set-cookie|private[-_]?key)\b["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*')"#)
            .expect("valid quoted header regex")
    });
    let re_digest_auth = RE_DIGEST_AUTH.get_or_init(|| {
        regex::Regex::new(r#"(?i)\b((?:proxy-)?authorization\s*[:=]\s*digest\s+)[^\r\n<>)\]\[]+"#)
            .expect("valid digest auth regex")
    });
    let re_cookie_header = RE_COOKIE_HEADER.get_or_init(|| {
        regex::Regex::new(r#"(?i)\b(set-cookie|cookie)\s*[:=]\s*[^\r\n<>)\]\[]+"#)
            .expect("valid cookie header regex")
    });
    let re_auth_header = RE_AUTH_HEADER_MULTI.get_or_init(|| {
        regex::Regex::new(r#"(?i)\b(authorization|proxy-authorization)\s*[:=]\s*[^\r\n,;'"<>)\]\[]+"#)
            .expect("valid authorization header regex")
    });
    let re_auth_scheme = RE_AUTH_SCHEME.get_or_init(|| {
        regex::Regex::new(r#"(?i)\b(Bearer|Basic|Token|ApiKey|JWT)\s+[A-Za-z0-9._~+/=-]{6,}"#)
            .expect("valid auth scheme regex")
    });
    let re_header = RE_HEADER_SECRET.get_or_init(|| {
        regex::Regex::new(r#"(?i)\b(x-api-key|api-key|api_key|x-goog-api-key|x-auth-token|access-token|access_token|(?:api|auth|refresh|id)[-_]?token|token|client[-_]?secret|secret|password|jwt|mcp-session-id)\s*[:=]\s*[^\s,;'"<>)\]\[]+"#)
            .expect("valid header secret regex")
    });
    let re_key = RE_API_KEY.get_or_init(|| {
        regex::Regex::new(r#"\b(?:sk-(?:ant-|proj-|svcacct-)?[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{16,}|(?:sk_|gsk_|xai-|hf_|ghp_|gho_|github_pat_|tvly-)[A-Za-z0-9_-]{12,})\b"#)
            .expect("valid api key regex")
    });

    let step0 = re_userinfo.replace_all(raw, "${1}[REDACTED]@");
    let step1 = re_query.replace_all(&step0, "${1}[REDACTED]");
    let step2 = re_quoted_header.replace_all(&step1, r#"${1}"[REDACTED]""#);
    let step3 = re_digest_auth.replace_all(&step2, "${1}[REDACTED]");
    let step4 = re_cookie_header.replace_all(&step3, "${1}: [REDACTED]");
    let step5 = re_auth_header.replace_all(&step4, "${1}: [REDACTED]");
    let step6 = re_auth_scheme.replace_all(&step5, "${1} [REDACTED]");
    let step7 = re_header.replace_all(&step6, "${1}: [REDACTED]");
    re_key.replace_all(&step7, "[REDACTED]").into_owned()
}

pub fn is_sensitive_json_key(key: &str) -> bool {
    let compact: String = key
        .chars()
        .filter(|c| *c != '-' && *c != '_')
        .map(|c| c.to_ascii_lowercase())
        .collect();
    if matches!(
        compact.as_str(),
        "tokens"
            | "maxtokens"
            | "totaltokens"
            | "prompttokens"
            | "completiontokens"
            | "inputtokens"
            | "outputtokens"
            | "cachedtokens"
            | "tokencount"
            | "tokensused"
    ) {
        return false;
    }
    compact.contains("apikey")
        || compact == "authorization"
        || compact == "proxyauthorization"
        || compact.contains("secret")
        || compact.contains("password")
        || compact.contains("token")
        || compact == "cookie"
        || compact == "setcookie"
        || compact.contains("privatekey")
        || compact.contains("credential")
        || compact == "jwt"
        || compact.ends_with("jwt")
}

pub fn redact_urls_and_secrets(raw: &str) -> String {
    static RE_URL: OnceLock<regex::Regex> = OnceLock::new();
    let re_url = RE_URL.get_or_init(|| {
        regex::Regex::new(r#"(?i)\b(?:https?|socks5h?|socks4a?|wss?)://(?:\[REDACTED\]|[^\s"'<>)\],;])+"#)
            .expect("valid url regex")
    });
    let secrets_masked = redact_secrets_in_text(raw);
    re_url.replace_all(&secrets_masked, "[REDACTED_URL]").into_owned()
}

pub fn redact_reqwest_error(err: &reqwest::Error) -> String {
    let raw = err.to_string();
    let stripped = if let Some(url) = err.url() {
        let suffix = format!(" for url ({url})");
        raw.strip_suffix(&suffix).unwrap_or(&raw)
    } else {
        raw.as_str()
    };
    redact_urls_and_secrets(stripped)
}

pub fn redact_all_user_paths(input: &str) -> String {
    static RE_USER_PATH: OnceLock<regex::Regex> = OnceLock::new();
    let re = RE_USER_PATH.get_or_init(|| {
        regex::Regex::new(r#"(?i)((?:\\\\|\\|/)(?:users|home)(?:\\\\|\\|/))[^\\/\s"'<>)\],;:]+"#)
            .expect("valid user path regex")
    });
    re.replace_all(input, "${1}<user>").into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_hyphenated_headers_userinfo_and_multi_token_auth() {
        let raw = "https://alice:s3cret@proxy.example/v1?api_key=abc123 Authorization: AWS4-HMAC-SHA256 Credential=AKIA123456 x-goog-api-key: AIzaSyD12345678901234567890";
        let clean = redact_secrets_in_text(raw);
        assert!(!clean.contains("alice:s3cret"));
        assert!(!clean.contains("abc123"));
        assert!(!clean.contains("AKIA123456"));
        assert!(!clean.contains("AIzaSyD"));
        assert!(is_sensitive_json_key("x-api-key"));
        assert!(is_sensitive_json_key("x-goog-api-key"));
        assert!(is_sensitive_json_key("access_token"));
        assert!(!is_sensitive_json_key("total_tokens"));
        assert!(!is_sensitive_json_key("maxTokens"));
    }

    #[test]
    fn redacts_all_user_path_occurrences() {
        let raw = r"Failed copying C:\Users\Alice\a.txt to C:\Users\Bob\b.txt and /home/charlie/c.txt";
        let clean = redact_all_user_paths(raw);
        assert!(!clean.contains("Alice"));
        assert!(!clean.contains("Bob"));
        assert!(!clean.contains("charlie"));
        assert_eq!(clean.matches("<user>").count(), 3);
    }

    #[test]
    fn redacts_r2_rs_net_08_sensitive_keys_json_headers_digest_cookie_and_at_passwords() {
        for key in [
            "cookie",
            "Cookie",
            "set-cookie",
            "privateKey",
            "private_key",
            "private-key",
            "proxy_authorization",
            "proxyAuthorization",
            "credential",
            "credentials",
            "jwt",
        ] {
            assert!(is_sensitive_json_key(key), "must treat {key} as sensitive");
        }

        let json_headers = r#"{"x-api-key": "gw_live_secret_998877", "authorization": "AWS4-HMAC-SHA256 Credential=AKIA999999/2026", "cookie": "session_id=cook_123"}"#;
        let clean_json = redact_secrets_in_text(json_headers);
        assert!(!clean_json.contains("gw_live_secret_998877"), "{clean_json}");
        assert!(!clean_json.contains("AKIA999999"), "{clean_json}");
        assert!(!clean_json.contains("cook_123"), "{clean_json}");
        let parsed: serde_json::Value = serde_json::from_str(&clean_json).expect("valid json");
        assert_eq!(parsed["x-api-key"], "[REDACTED]");
        assert_eq!(parsed["authorization"], "[REDACTED]");
        assert_eq!(parsed["cookie"], "[REDACTED]");

        let quoted_single = r#"x-api-key: "gw_live_secret_887766""#;
        assert!(!redact_secrets_in_text(quoted_single).contains("gw_live_secret_887766"));

        let digest = r#"Authorization: Digest username="alice", response="deadbeef1234567890""#;
        assert!(!redact_secrets_in_text(digest).contains("deadbeef1234567890"));

        let cookie = "Cookie: session_id=super_secret_cookie_554433; theme=dark";
        assert!(!redact_secrets_in_text(cookie).contains("super_secret_cookie_554433"));

        let set_cookie = "Set-Cookie: jwt=eyJhbGciOiJIUzI1NiJ9.secret; HttpOnly";
        assert!(!redact_secrets_in_text(set_cookie).contains("eyJhbGciOiJIUzI1NiJ9"));

        let url_at = "https://alice:my@secretpass@proxy.example/v1?api_token=tok_123&client_secret=cs_456";
        let clean_url = redact_secrets_in_text(url_at);
        assert!(!clean_url.contains("secretpass"), "{clean_url}");
        assert!(!clean_url.contains("tok_123"), "{clean_url}");
        assert!(!clean_url.contains("cs_456"), "{clean_url}");

        let semicolon_url = "connect failed via http://alice:p@ss;semi_secret@127.0.0.1:7897/relay?jwt=tok_abc";
        let clean_semi = redact_urls_and_secrets(semicolon_url);
        assert!(!clean_semi.contains("semi_secret"), "{clean_semi}");
        assert!(!clean_semi.contains("tok_abc"), "{clean_semi}");
        assert_eq!(clean_semi, "connect failed via [REDACTED_URL]");

        let extra_headers = r#"mcp-session-id: "sess_999" password=pw_secret_77 client_secret="cs_888" jwt: tok_jwt_555 refresh_token=rt_444"#;
        let clean_extra = redact_secrets_in_text(extra_headers);
        for leaked in ["sess_999", "pw_secret_77", "cs_888", "tok_jwt_555", "rt_444"] {
            assert!(!clean_extra.contains(leaked), "leaked {leaked} in {clean_extra}");
        }
    }

    #[test]
    fn redacts_r2_rs_net_09_json_escaped_case_insensitive_and_mixed_slash_user_paths() {
        let json_path = r#"{"err":"failed reading C:\\Users\\Alice\\AppData\\Local\\db.sqlite"}"#;
        let clean_json = redact_all_user_paths(json_path);
        assert!(!clean_json.contains("Alice"), "{clean_json}");
        let parsed: serde_json::Value = serde_json::from_str(&clean_json).expect("valid json");
        assert_eq!(
            parsed["err"],
            r"failed reading C:\Users\<user>\AppData\Local\db.sqlite"
        );

        let lower = redact_all_user_paths(r"Failed opening c:\users\AliceSecret\AppData\settings.json");
        assert_eq!(lower, r"Failed opening c:\users\<user>\AppData\settings.json");

        let upper = redact_all_user_paths(r"open C:\USERS\BobSecret\file.txt");
        assert_eq!(upper, r"open C:\USERS\<user>\file.txt");

        let mixed = redact_all_user_paths(r"C:\Users\AliceSecret/Warframe/EE.log");
        assert_eq!(mixed, r"C:\Users\<user>/Warframe/EE.log");

        let trailing = redact_all_user_paths(r"Missing home dir C:\Users\Alice (os error 5)");
        assert_eq!(trailing, r"Missing home dir C:\Users\<user> (os error 5)");
    }
}
