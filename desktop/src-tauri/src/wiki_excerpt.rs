//! Live verified Warframe Wiki article excerpt fetcher.
//! Strictly allowlisted to official/verified Warframe Wiki hosts over HTTPS while
//! preserving the OS proxy configuration.

use serde::Serialize;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

const ALLOWED_WIKI_HOSTS: &[&str] = &[
    "wiki.warframe.com",
    "warframe.fandom.com",
    "warframe.huijiwiki.com",
];

const MAX_WIKI_RESPONSE_BYTES: usize = 512 * 1024;
const MAX_SUMMARY_CHARS: usize = 1800;
const MAX_SECTIONS: usize = 10;

static WIKI_HTTP_CLIENT: OnceLock<Mutex<Option<(String, reqwest::blocking::Client)>>> =
    OnceLock::new();

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WikiArticleSummary {
    pub url: String,
    pub title: String,
    pub summary: String,
    pub sections: Vec<String>,
    pub source_host: String,
}

fn wiki_client() -> Result<reqwest::blocking::Client, String> {
    let cache = WIKI_HTTP_CLIENT.get_or_init(|| Mutex::new(None));
    crate::assistant_proxy::cached_system_blocking_client(cache, |builder| {
        let redirect_policy = reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 4 {
                return attempt.stop();
            }
            let next = attempt.url();
            let host = next.host_str().unwrap_or("").to_ascii_lowercase();
            if next.scheme() == "https"
                && next.port().is_none()
                && next.username().is_empty()
                && next.password().is_none()
                && ALLOWED_WIKI_HOSTS.contains(&host.as_str())
            {
                attempt.follow()
            } else {
                attempt.stop()
            }
        });
        builder
            .connect_timeout(Duration::from_secs(4))
            .timeout(Duration::from_secs(6))
            .redirect(redirect_policy)
            .user_agent("TennoLedgerDesktop/0.1 (Warframe Wiki Reader)")
    })
    .map_err(|e| crate::i18n_error::with_detail("WIKI_FETCH_FAILED", e))
}

fn percent_decode_utf8(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut idx = 0;
    while idx < bytes.len() {
        if bytes[idx] == b'%' && idx + 2 < bytes.len() {
            let hi = (bytes[idx + 1] as char).to_digit(16);
            let lo = (bytes[idx + 2] as char).to_digit(16);
            if let (Some(h), Some(l)) = (hi, lo) {
                out.push(((h << 4) | l) as u8);
                idx += 3;
                continue;
            }
        }
        if bytes[idx] == b'_' {
            out.push(b' ');
        } else {
            out.push(bytes[idx]);
        }
        idx += 1;
    }
    String::from_utf8_lossy(&out).trim().to_string()
}

fn extract_localized_wiki_prefix(path: &str) -> Option<(&str, &str)> {
    let trimmed = path.strip_prefix('/')?;
    let (lang, rest) = trimmed.split_once('/')?;
    if (2..=5).contains(&lang.len())
        && lang.bytes().all(|b| b.is_ascii_alphabetic() || b == b'-')
    {
        if let Some(slug) = rest.strip_prefix("wiki/") {
            return Some((lang, slug));
        }
    }
    None
}

fn is_search_or_main_title(title: &str) -> bool {
    title.is_empty()
        || title.eq_ignore_ascii_case("Special:Search")
        || title == "特殊:搜索"
        || title.eq_ignore_ascii_case("Main Page")
}

pub fn validate_and_extract_wiki_target(
    raw_url: &str,
    explicit_title: Option<&str>,
) -> Result<(reqwest::Url, String, String), String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return Err(crate::i18n_error::code("WIKI_URL_NOT_ALLOWED"));
    }
    let parsed =
        reqwest::Url::parse(trimmed).map_err(|_| crate::i18n_error::code("WIKI_URL_NOT_ALLOWED"))?;
    if parsed.scheme() != "https"
        || parsed.port().is_some()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return Err(crate::i18n_error::code("WIKI_URL_NOT_ALLOWED"));
    }
    let host = parsed
        .host_str()
        .unwrap_or("")
        .to_ascii_lowercase();
    if !ALLOWED_WIKI_HOSTS.contains(&host.as_str()) {
        return Err(crate::i18n_error::code("WIKI_URL_NOT_ALLOWED"));
    }

    let derived_title = explicit_title
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            let path = parsed.path();
            let slug = path
                .strip_prefix("/w/")
                .or_else(|| path.strip_prefix("/wiki/"))
                .or_else(|| extract_localized_wiki_prefix(path).map(|(_, s)| s))
                .unwrap_or(path.trim_start_matches('/'));
            let decoded = percent_decode_utf8(slug);
            if decoded.eq_ignore_ascii_case("index.php") {
                if let Some(title_val) = parsed
                    .query_pairs()
                    .find(|(k, _)| k == "title")
                    .map(|(_, v)| v.replace('_', " ").trim().to_string())
                    .filter(|v| !is_search_or_main_title(v))
                {
                    return Some(title_val);
                }
                return parsed
                    .query_pairs()
                    .find(|(k, _)| k == "search")
                    .map(|(_, v)| v.trim().to_string())
                    .filter(|v| !v.is_empty());
            }
            if decoded.eq_ignore_ascii_case("Special:Search") || decoded == "特殊:搜索" {
                return parsed
                    .query_pairs()
                    .find(|(k, _)| k == "search")
                    .map(|(_, v)| v.trim().to_string())
                    .filter(|v| !v.is_empty());
            }
            if is_search_or_main_title(&decoded) {
                None
            } else {
                Some(decoded)
            }
        })
        .ok_or_else(|| crate::i18n_error::code("WIKI_ARTICLE_NOT_FOUND"))?;

    Ok((parsed, host, derived_title))
}

fn build_mediawiki_extract_api_url_with_prefix(
    host: &str,
    lang_prefix: Option<&str>,
    title: &str,
) -> Result<reqwest::Url, String> {
    if !ALLOWED_WIKI_HOSTS.contains(&host) {
        return Err(crate::i18n_error::code("WIKI_URL_NOT_ALLOWED"));
    }
    let base = match lang_prefix {
        Some(lang) => format!("https://{host}/{lang}/api.php"),
        None => format!("https://{host}/api.php"),
    };
    reqwest::Url::parse_with_params(
        &base,
        &[
            ("action", "query"),
            ("prop", "extracts"),
            ("explaintext", "1"),
            ("exsectionformat", "wiki"),
            ("exchars", "2200"),
            ("redirects", "1"),
            ("format", "json"),
            ("utf8", "1"),
            ("titles", title),
        ],
    )
    .map_err(|_| crate::i18n_error::code("WIKI_URL_NOT_ALLOWED"))
}

pub fn build_mediawiki_extract_api_url(host: &str, title: &str) -> Result<reqwest::Url, String> {
    build_mediawiki_extract_api_url_with_prefix(host, None, title)
}

pub fn parse_mediawiki_extract_json(
    raw_json: &str,
    fallback_title: &str,
) -> Option<(String, String, Vec<String>)> {
    let val: serde_json::Value = serde_json::from_str(raw_json).ok()?;
    let pages = val.get("query")?.get("pages")?.as_object()?;
    for (page_id, page_obj) in pages {
        if page_id == "-1" || page_obj.get("missing").is_some() {
            continue;
        }
        let resolved_title = page_obj
            .get("title")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(fallback_title)
            .to_string();
        let extract = page_obj
            .get("extract")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        if extract.is_empty() {
            continue;
        }
        let (clean_summary, sections) = normalize_wiki_plaintext(extract);
        if !clean_summary.is_empty() {
            return Some((resolved_title, clean_summary, sections));
        }
    }
    None
}

pub fn normalize_wiki_plaintext(raw: &str) -> (String, Vec<String>) {
    let mut sections = Vec::new();
    let mut lines_out = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed.starts_with("==") && trimmed.ends_with("==") {
            let heading = trimmed.trim_matches('=').trim();
            if !heading.is_empty() && sections.len() < MAX_SECTIONS {
                sections.push(heading.chars().take(80).collect::<String>());
                lines_out.push(format!("[{heading}]"));
            }
            continue;
        }
        let collapsed = trimmed.split_whitespace().collect::<Vec<_>>().join(" ");
        if !collapsed.is_empty() {
            lines_out.push(collapsed);
        }
    }
    let joined = lines_out.join("\n");
    let capped: String = joined.chars().take(MAX_SUMMARY_CHARS).collect();
    (capped.trim().to_string(), sections)
}

fn is_tag_boundary(bytes: &[u8], idx: usize) -> bool {
    matches!(
        bytes.get(idx).copied(),
        Some(b'>' | b'/' | b' ' | b'\t' | b'\n' | b'\r')
    )
}

fn match_closing_tag(lower_bytes: &[u8], i: usize, tag_prefix: &[u8]) -> Option<usize> {
    if !lower_bytes[i..].starts_with(tag_prefix) {
        return None;
    }
    let mut j = i + tag_prefix.len();
    while j < lower_bytes.len() && lower_bytes[j].is_ascii_whitespace() {
        j += 1;
    }
    if lower_bytes.get(j) == Some(&b'>') {
        Some(j + 1)
    } else {
        None
    }
}

pub fn strip_html_fallback_excerpt(html: &str) -> String {
    let mut out = String::with_capacity(1024);
    let mut in_tag = false;
    let mut skip_block: Option<&'static [u8]> = None;
    let lower = html.to_ascii_lowercase();
    let bytes = html.as_bytes();
    let lower_bytes = lower.as_bytes();
    let mut i = 0;

    while i < bytes.len() {
        if let Some(end_prefix) = skip_block {
            if let Some(next_i) = match_closing_tag(lower_bytes, i, end_prefix) {
                i = next_i;
                skip_block = None;
            } else {
                i += 1;
            }
            continue;
        }
        if !in_tag && lower_bytes[i..].starts_with(b"<script") && is_tag_boundary(lower_bytes, i + 7) {
            skip_block = Some(b"</script");
            i += 7;
            continue;
        }
        if !in_tag && lower_bytes[i..].starts_with(b"<style") && is_tag_boundary(lower_bytes, i + 6) {
            skip_block = Some(b"</style");
            i += 6;
            continue;
        }
        if bytes[i] == b'<' {
            in_tag = true;
            out.push(' ');
            i += 1;
            continue;
        }
        if bytes[i] == b'>' {
            in_tag = false;
            i += 1;
            continue;
        }
        if !in_tag {
            let ch = html[i..].chars().next().unwrap_or(' ');
            out.push(ch);
            i += ch.len_utf8();
        } else {
            i += 1;
        }
    }

    let decoded = out
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">");
    let collapsed = decoded.split_whitespace().collect::<Vec<_>>().join(" ");
    collapsed.chars().take(MAX_SUMMARY_CHARS).collect()
}

fn read_capped_text(mut resp: reqwest::blocking::Response) -> Result<String, String> {
    use std::io::Read;
    let mut buf = Vec::with_capacity(16 * 1024);
    resp.by_ref()
        .take(MAX_WIKI_RESPONSE_BYTES as u64)
        .read_to_end(&mut buf)
        .map_err(|e| {
            crate::i18n_error::with_detail(
                "WIKI_FETCH_FAILED",
                crate::assistant_proxy::redact::redact_secrets_in_text(&e.to_string()),
            )
        })?;
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

#[tauri::command]
pub async fn fetch_wiki_article_summary(
    url: String,
    title: Option<String>,
    _lang: Option<String>,
) -> Result<WikiArticleSummary, String> {
    let (validated_url, host, derived_title) =
        validate_and_extract_wiki_target(&url, title.as_deref())?;
    let lang_prefix = extract_localized_wiki_prefix(validated_url.path()).map(|(lang, _)| lang);
    let api_url = build_mediawiki_extract_api_url_with_prefix(&host, lang_prefix, &derived_title)?;

    tauri::async_runtime::spawn_blocking(move || {
        let client = wiki_client()?;
        if let Ok(resp) = client.get(api_url).send() {
            if resp.status().is_success() {
                if let Ok(body) = read_capped_text(resp) {
                    if let Some((resolved_title, summary, sections)) =
                        parse_mediawiki_extract_json(&body, &derived_title)
                    {
                        return Ok(WikiArticleSummary {
                            url: validated_url.to_string(),
                            title: resolved_title,
                            summary,
                            sections,
                            source_host: host,
                        });
                    }
                }
            }
        }

        let page_resp = client
            .get(validated_url.clone())
            .send()
            .map_err(|e| {
                crate::i18n_error::with_detail(
                    "WIKI_FETCH_FAILED",
                    crate::assistant_proxy::redact::redact_reqwest_error(&e),
                )
            })?;
        if !page_resp.status().is_success() {
            return Err(crate::i18n_error::code("WIKI_ARTICLE_NOT_FOUND"));
        }
        let html = read_capped_text(page_resp)?;
        let excerpt = strip_html_fallback_excerpt(&html);
        if excerpt.is_empty() {
            return Err(crate::i18n_error::code("WIKI_ARTICLE_NOT_FOUND"));
        }
        Ok(WikiArticleSummary {
            url: validated_url.to_string(),
            title: derived_title,
            summary: excerpt,
            sections: Vec::new(),
            source_host: host,
        })
    })
    .await
    .map_err(|_| crate::i18n_error::code("WIKI_FETCH_FAILED"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wiki_url_allowlist_enforces_https_and_official_hosts() {
        let (url, host, title) = validate_and_extract_wiki_target(
            "https://wiki.warframe.com/w/Wisp_Prime",
            None,
        )
        .unwrap();
        assert_eq!(host, "wiki.warframe.com");
        assert_eq!(title, "Wisp Prime");
        assert_eq!(url.as_str(), "https://wiki.warframe.com/w/Wisp_Prime");

        let (_, zh_host, zh_title) = validate_and_extract_wiki_target(
            "https://warframe.huijiwiki.com/wiki/%E7%BB%9D%E8%B7%AF_Prime",
            None,
        )
        .unwrap();
        assert_eq!(zh_host, "warframe.huijiwiki.com");
        assert_eq!(zh_title, "绝路 Prime");

        let (_, search_host, search_title) = validate_and_extract_wiki_target(
            "https://warframe.huijiwiki.com/index.php?title=%E7%89%B9%E6%AE%8A:%E6%90%9C%E7%B4%A2&profile=default&search=%E6%9A%97%E5%BD%B1%E8%81%9A%E7%B2%BE%E4%BC%9A%E7%A5%9E&fulltext=1",
            None,
        )
        .unwrap();
        assert_eq!(search_host, "warframe.huijiwiki.com");
        assert_eq!(search_title, "暗影聚精会神");

        for blocked in [
            "http://wiki.warframe.com/w/Wisp",
            "https://evil.example.com/w/Wisp",
            "https://wiki.warframe.com:8443/w/Wisp",
            "https://user:pass@wiki.warframe.com/w/Wisp",
            "http://127.0.0.1:8080/api.php",
        ] {
            assert_eq!(
                validate_and_extract_wiki_target(blocked, None).unwrap_err(),
                crate::i18n_error::code("WIKI_URL_NOT_ALLOWED"),
                "expected blocked url: {blocked}"
            );
        }
    }

    #[test]
    fn mediawiki_extract_parser_extracts_summary_and_sections_and_skips_missing() {
        let sample = r#"{
            "query": {
                "pages": {
                    "4210": {
                        "pageid": 4210,
                        "title": "Torid",
                        "extract": "Torid is an Infested grenade launcher.\n\n== Characteristics ==\nFires toxic clouds.\n=== Incarnon Genesis ===\nChains lethal beam across enemies."
                    }
                }
            }
        }"#;
        let (title, summary, sections) = parse_mediawiki_extract_json(sample, "Torid").unwrap();
        assert_eq!(title, "Torid");
        assert!(summary.contains("Infested grenade launcher"));
        assert!(summary.contains("[Characteristics]"));
        assert_eq!(sections, vec!["Characteristics", "Incarnon Genesis"]);

        let missing = r#"{"query":{"pages":{"-1":{"ns":0,"title":"Unknown","missing":""}}}}"#;
        assert!(parse_mediawiki_extract_json(missing, "Unknown").is_none());
    }

    #[test]
    fn wiki_target_and_html_fallback_handle_index_php_encoded_search_localized_and_markup() {
        assert_eq!(
            validate_and_extract_wiki_target("https://wiki.warframe.com/index.php?title=Wisp_Prime", None)
                .unwrap()
                .2,
            "Wisp Prime"
        );
        assert_eq!(
            validate_and_extract_wiki_target("https://wiki.warframe.com/w/Special%3ASearch?search=Torid", None)
                .unwrap()
                .2,
            "Torid"
        );
        let (zh_url, zh_host, zh_title) = validate_and_extract_wiki_target(
            "https://warframe.fandom.com/zh/wiki/Wisp_Prime",
            None,
        )
        .unwrap();
        assert_eq!(zh_title, "Wisp Prime");
        let lang_prefix = extract_localized_wiki_prefix(zh_url.path()).map(|(l, _)| l);
        assert_eq!(lang_prefix, Some("zh"));
        assert!(build_mediawiki_extract_api_url_with_prefix(&zh_host, lang_prefix, &zh_title)
            .unwrap()
            .as_str()
            .starts_with("https://warframe.fandom.com/zh/api.php"));

        assert!(strip_html_fallback_excerpt(r#"<meta content="Avoid <style>"><p>Torid</p>"#).contains("Torid"));
        assert!(strip_html_fallback_excerpt(r#"<script>x=1</script ><p>Torid</p>"#).contains("Torid"));
        assert!(strip_html_fallback_excerpt(r#"<style>body{}</style  ><p>Wisp</p>"#).contains("Wisp"));
    }
}
