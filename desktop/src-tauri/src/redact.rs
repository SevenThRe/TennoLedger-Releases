use std::sync::OnceLock;

pub fn redact_secrets_in_text(raw: &str) -> String {
    static RE_URL_USERINFO: OnceLock<regex::Regex> = OnceLock::new();
    static RE_QUERY_SECRET: OnceLock<regex::Regex> = OnceLock::new();
    static RE_AUTH_HEADER_MULTI: OnceLock<regex::Regex> = OnceLock::new();
    static RE_AUTH_SCHEME: OnceLock<regex::Regex> = OnceLock::new();
    static RE_HEADER_SECRET: OnceLock<regex::Regex> = OnceLock::new();
    static RE_API_KEY: OnceLock<regex::Regex> = OnceLock::new();

    let re_userinfo = RE_URL_USERINFO.get_or_init(|| {
        regex::Regex::new(r#"(?i)\b((?:https?|socks5h?|socks4a?|wss?)://)[^/\s@"'<>]+@"#)
            .expect("valid userinfo regex")
    });
    let re_query = RE_QUERY_SECRET.get_or_init(|| {
        regex::Regex::new(r#"(?i)([?&](?:key|api[_-]?key|apikey|token|access[_-]?token|auth|secret|password|sig)=)[^&\s"'<>)\]\[]+"#)
            .expect("valid query secret regex")
    });
    let re_auth_header = RE_AUTH_HEADER_MULTI.get_or_init(|| {
        regex::Regex::new(r#"(?i)\b(authorization|proxy-authorization)\s*[:=]\s*[^\r\n,;'"<>)\]\[]+"#)
            .expect("valid authorization header regex")
    });
    let re_auth_scheme = RE_AUTH_SCHEME.get_or_init(|| {
        regex::Regex::new(r#"(?i)\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{6,}"#)
            .expect("valid auth scheme regex")
    });
    let re_header = RE_HEADER_SECRET.get_or_init(|| {
        regex::Regex::new(r#"(?i)\b(x-api-key|api-key|api_key|x-goog-api-key|x-auth-token|access-token|access_token)\s*[:=]\s*[^\s,;'"<>)\]\[]+"#)
            .expect("valid header secret regex")
    });
    let re_key = RE_API_KEY.get_or_init(|| {
        regex::Regex::new(r#"\b(?:sk-(?:ant-|proj-|svcacct-)?[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{16,}|(?:gsk_|xai-|hf_|ghp_|gho_|github_pat_|tvly-)[A-Za-z0-9_-]{12,})\b"#)
            .expect("valid api key regex")
    });

    let step0 = re_userinfo.replace_all(raw, "${1}[REDACTED]@");
    let step1 = re_query.replace_all(&step0, "${1}[REDACTED]");
    let step2 = re_auth_header.replace_all(&step1, "${1}: [REDACTED]");
    let step3 = re_auth_scheme.replace_all(&step2, "${1} [REDACTED]");
    let step4 = re_header.replace_all(&step3, "${1}: [REDACTED]");
    re_key.replace_all(&step4, "[REDACTED]").into_owned()
}

pub fn is_sensitive_json_key(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "tokens"
            | "max_tokens"
            | "maxtokens"
            | "total_tokens"
            | "totaltokens"
            | "prompt_tokens"
            | "prompttokens"
            | "completion_tokens"
            | "completiontokens"
            | "input_tokens"
            | "inputtokens"
            | "output_tokens"
            | "outputtokens"
            | "cached_tokens"
            | "cachedtokens"
            | "token_count"
            | "tokencount"
            | "tokens_used"
            | "tokensused"
    ) {
        return false;
    }
    lower.contains("apikey")
        || lower.contains("api_key")
        || lower.contains("api-key")
        || lower == "authorization"
        || lower == "proxy-authorization"
        || lower.contains("secret")
        || lower.contains("password")
        || lower.contains("token")
}

pub fn redact_reqwest_error(err: &reqwest::Error) -> String {
    redact_secrets_in_text(&err.to_string())
}

pub fn redact_all_user_paths(input: &str) -> String {
    let mut out = input.to_string();
    for marker in ["\\Users\\", "/Users/", "/home/"] {
        let sep = if marker.starts_with('\\') { '\\' } else { '/' };
        let mut cursor = 0usize;
        while cursor < out.len() {
            let Some(rel_pos) = out[cursor..].find(marker) else {
                break;
            };
            let after = cursor + rel_pos + marker.len();
            let rest = &out[after..];
            let end = rest.find(sep).map(|i| after + i).unwrap_or(out.len());
            if &out[after..end] == "<user>" {
                cursor = end;
                continue;
            }
            out.replace_range(after..end, "<user>");
            cursor = after + "<user>".len();
        }
    }
    out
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
}
