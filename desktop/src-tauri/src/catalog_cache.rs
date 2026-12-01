//! Validated runtime override loader for catalog.json and mastery-account-sources.json.
//! Checks an optional cache directory (or explicit env/path) with strict size and schema
//! bounds, falling back seamlessly to the bundled compile-time assets.
use crate::collection::Catalog;
use serde_json::Value;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

pub const MAX_OVERRIDE_BYTES: usize = 32 * 1024 * 1024;
pub const CATALOG_FILE: &str = "catalog.json";
pub const MASTERY_SOURCES_FILE: &str = "mastery-account-sources.json";
pub const OVERRIDE_DIR_ENV: &str = "TENNOLEDGER_CATALOG_CACHE_DIR";

static CUSTOM_OVERRIDE_DIR: OnceLock<PathBuf> = OnceLock::new();

pub fn set_override_dir(dir: PathBuf) {
    let _ = CUSTOM_OVERRIDE_DIR.set(dir);
}

const BUNDLED_CATALOG: &str = include_str!("../../public/catalog.json");
const BUNDLED_MASTERY_SOURCES: &str = include_str!("../../public/mastery-account-sources.json");

pub fn override_dir() -> Option<PathBuf> {
    if let Some(explicit) = std::env::var_os(OVERRIDE_DIR_ENV) {
        if !explicit.is_empty() {
            return Some(PathBuf::from(explicit));
        }
    }
    if let Some(custom_dir) = CUSTOM_OVERRIDE_DIR.get() {
        return Some(custom_dir.clone());
    }
    #[cfg(windows)]
    {
        std::env::var_os("LOCALAPPDATA")
            .or_else(|| std::env::var_os("APPDATA"))
            .filter(|v| !v.is_empty())
            .map(|base| PathBuf::from(base).join("org.myframe.desktop").join("catalog-cache"))
    }
    #[cfg(not(windows))]
    {
        if let Some(xdg) = std::env::var_os("XDG_CACHE_HOME").filter(|v| !v.is_empty()) {
            return Some(PathBuf::from(xdg).join("org.myframe.desktop").join("catalog-cache"));
        }
        std::env::var_os("HOME")
            .filter(|v| !v.is_empty())
            .map(|home| {
                PathBuf::from(home)
                    .join(".cache")
                    .join("org.myframe.desktop")
                    .join("catalog-cache")
            })
    }
}

fn read_bounded_utf8(path: &Path, limit: usize) -> Option<String> {
    let meta = std::fs::symlink_metadata(path).ok()?;
    if meta.file_type().is_symlink() || !meta.file_type().is_file() {
        return None;
    }
    if meta.len() > limit as u64 {
        return None;
    }
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .ok()?
        .take((limit + 1) as u64)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() > limit {
        return None;
    }
    let plain = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(&bytes);
    std::str::from_utf8(plain).ok().map(str::to_owned)
}

pub fn validate_catalog(catalog: &Catalog) -> Result<(), String> {
    if catalog.items.is_empty() || catalog.items.len() > 200_000 {
        return Err("目录物品数量无效".into());
    }
    for item in &catalog.items {
        if !item.id.starts_with("/Lotus/")
            || item.id.len() > 512
            || item.name.trim().is_empty()
            || item.name.len() > 512
            || item.max_rank > 100
            || item.xp_per_rank > 1000
        {
            return Err("目录物品字段无效".into());
        }
    }
    Ok(())
}

fn numeric_u64(v: &Value) -> Option<u64> {
    v.as_u64().or_else(|| v.as_str()?.parse().ok())
}

pub fn validate_mastery_sources(value: &Value) -> Result<(), String> {
    let obj = value.as_object().ok_or("精通源数据必须为对象")?;
    let equipment = obj
        .get("equipment")
        .and_then(Value::as_object)
        .filter(|m| !m.is_empty() && m.len() <= 200_000)
        .ok_or("精通装备规则表无效")?;
    for (id, rule) in equipment {
        if id.is_empty() || id.len() > 512 {
            return Err("精通装备标识无效".into());
        }
        let rule_obj = rule.as_object().ok_or("精通装备规则无效")?;
        let xp_per_rank = rule_obj
            .get("xpPerRank")
            .and_then(numeric_u64)
            .filter(|n| *n <= 1000)
            .ok_or("精通单级经验无效")?;
        let max_rank = rule_obj
            .get("maxRank")
            .and_then(numeric_u64)
            .filter(|n| *n <= 100)
            .ok_or("精通最高等级无效")?;
        if xp_per_rank == 0 && max_rank > 0 {
            return Err("精通规则经验与等级冲突".into());
        }
    }
    let node_xp = obj
        .get("nodeXp")
        .and_then(Value::as_object)
        .filter(|m| m.len() <= 50_000)
        .ok_or("星图节点经验表无效")?;
    for (tag, xp) in node_xp {
        if tag.is_empty()
            || tag.len() > 256
            || numeric_u64(xp).is_none_or(|n| n > 1_000_000)
        {
            return Err("星图节点经验无效".into());
        }
    }
    let known_nodes = obj
        .get("knownNodes")
        .and_then(Value::as_array)
        .filter(|a| a.len() <= 50_000)
        .ok_or("已知星图节点列表无效")?;
    if known_nodes
        .iter()
        .any(|v| v.as_str().is_none_or(|s| s.is_empty() || s.len() > 256))
    {
        return Err("已知星图节点项无效".into());
    }
    obj.get("normalNodeCount")
        .and_then(numeric_u64)
        .filter(|n| *n > 0 && *n <= 100_000)
        .ok_or("星图常规节点总数无效")?;
    obj.get("sourceSha256")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty() && s.len() <= 128)
        .ok_or("精通源校验和无效")?;
    Ok(())
}

pub fn load_catalog_from_dir(dir: Option<&Path>) -> Result<Catalog, String> {
    if let Some(dir) = dir {
        let path = dir.join(CATALOG_FILE);
        if let Some(raw) = read_bounded_utf8(&path, MAX_OVERRIDE_BYTES) {
            if let Ok(parsed) = serde_json::from_str::<Catalog>(&raw) {
                if validate_catalog(&parsed).is_ok() {
                    return Ok(parsed);
                }
            }
        }
    }
    serde_json::from_str(BUNDLED_CATALOG).map_err(|e| e.to_string())
}

pub fn load_catalog() -> Result<Catalog, String> {
    let dir = override_dir();
    load_catalog_from_dir(dir.as_deref())
}

pub fn load_mastery_sources_from_dir(dir: Option<&Path>) -> Value {
    if let Some(dir) = dir {
        let path = dir.join(MASTERY_SOURCES_FILE);
        if let Some(raw) = read_bounded_utf8(&path, MAX_OVERRIDE_BYTES) {
            if let Ok(parsed) = serde_json::from_str::<Value>(&raw) {
                if validate_mastery_sources(&parsed).is_ok() {
                    return parsed;
                }
            }
        }
    }
    serde_json::from_str(BUNDLED_MASTERY_SOURCES).expect("bundled mastery rules")
}

pub fn load_mastery_sources() -> Value {
    let dir = override_dir();
    load_mastery_sources_from_dir(dir.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::atomic::{AtomicU64, Ordering};

    static COUNTER: AtomicU64 = AtomicU64::new(0);

    fn temp_dir(label: &str) -> PathBuf {
        let id = COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "myframe-catalog-cache-{}-{}-{}",
            std::process::id(),
            label,
            id
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn valid_catalog_and_mastery_overrides_take_precedence_over_bundled() {
        let dir = temp_dir("valid");
        let custom_catalog = json!({
            "items": [{
                "id": "/Lotus/Powersuits/FutureFrame/FutureFrame",
                "name": "FutureFrame",
                "zh": "未来战甲",
                "category": "warframe",
                "prime": false,
                "masteryReq": 0,
                "maxRank": 30,
                "xpPerRank": 200,
                "vaulted": null,
                "recipe": null
            }]
        });
        std::fs::write(dir.join(CATALOG_FILE), custom_catalog.to_string()).unwrap();

        let loaded_catalog = load_catalog_from_dir(Some(&dir)).unwrap();
        assert_eq!(loaded_catalog.items.len(), 1);
        assert_eq!(
            loaded_catalog.items[0].id,
            "/Lotus/Powersuits/FutureFrame/FutureFrame"
        );

        let custom_mastery = json!({
            "equipment": {
                "/Lotus/Powersuits/FutureFrame/FutureFrame": {
                    "xpPerRank": 200,
                    "maxRank": 30
                }
            },
            "nodeXp": { "SolNode4": 51 },
            "knownNodes": ["SolNode4"],
            "normalNodeCount": 168,
            "sourceSha256": "override-sha-v1"
        });
        std::fs::write(dir.join(MASTERY_SOURCES_FILE), custom_mastery.to_string()).unwrap();

        let loaded_mastery = load_mastery_sources_from_dir(Some(&dir));
        assert_eq!(loaded_mastery["sourceSha256"], "override-sha-v1");
        assert_eq!(
            loaded_mastery["equipment"]["/Lotus/Powersuits/FutureFrame/FutureFrame"]["xpPerRank"],
            200
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupted_or_schema_invalid_overrides_fall_back_to_bundled() {
        let dir = temp_dir("corrupt");
        let bundled_catalog = load_catalog_from_dir(None).unwrap();
        let bundled_mastery = load_mastery_sources_from_dir(None);

        std::fs::write(dir.join(CATALOG_FILE), "{not valid json").unwrap();
        std::fs::write(dir.join(MASTERY_SOURCES_FILE), "{broken").unwrap();
        assert_eq!(
            load_catalog_from_dir(Some(&dir)).unwrap().items.len(),
            bundled_catalog.items.len()
        );
        assert_eq!(
            load_mastery_sources_from_dir(Some(&dir))["sourceSha256"],
            bundled_mastery["sourceSha256"]
        );

        // Valid JSON but invalid schema (empty items / missing required fields)
        std::fs::write(dir.join(CATALOG_FILE), r#"{"items":[]}"#).unwrap();
        std::fs::write(
            dir.join(MASTERY_SOURCES_FILE),
            r#"{"equipment":{},"nodeXp":{},"knownNodes":[],"normalNodeCount":0,"sourceSha256":""}"#,
        )
        .unwrap();
        assert_eq!(
            load_catalog_from_dir(Some(&dir)).unwrap().items.len(),
            bundled_catalog.items.len()
        );
        assert_eq!(
            load_mastery_sources_from_dir(Some(&dir))["sourceSha256"],
            bundled_mastery["sourceSha256"]
        );

        // Invalid item ID prefix rejected
        std::fs::write(
            dir.join(CATALOG_FILE),
            r#"{"items":[{"id":"bad-id","name":"Bad","zh":"坏","category":"warframe","prime":false,"masteryReq":0,"maxRank":30,"xpPerRank":200,"vaulted":null,"recipe":null}]}"#,
        )
        .unwrap();
        assert_eq!(
            load_catalog_from_dir(Some(&dir)).unwrap().items.len(),
            bundled_catalog.items.len()
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn oversized_override_files_are_rejected_and_fall_back_to_bundled() {
        let dir = temp_dir("oversized");
        let bundled_catalog = load_catalog_from_dir(None).unwrap();
        let bundled_mastery = load_mastery_sources_from_dir(None);

        let catalog_path = dir.join(CATALOG_FILE);
        let mastery_path = dir.join(MASTERY_SOURCES_FILE);
        let oversized_len = (MAX_OVERRIDE_BYTES + 1) as u64;

        let f1 = std::fs::File::create(&catalog_path).unwrap();
        f1.set_len(oversized_len).unwrap();
        let f2 = std::fs::File::create(&mastery_path).unwrap();
        f2.set_len(oversized_len).unwrap();

        assert!(read_bounded_utf8(&catalog_path, MAX_OVERRIDE_BYTES).is_none());
        assert!(read_bounded_utf8(&mastery_path, MAX_OVERRIDE_BYTES).is_none());
        assert_eq!(
            load_catalog_from_dir(Some(&dir)).unwrap().items.len(),
            bundled_catalog.items.len()
        );
        assert_eq!(
            load_mastery_sources_from_dir(Some(&dir))["sourceSha256"],
            bundled_mastery["sourceSha256"]
        );

        let small_path = dir.join("small.json");
        std::fs::write(&small_path, b"\xEF\xBB\xBF{\"ok\":true}").unwrap();
        assert_eq!(read_bounded_utf8(&small_path, 64).as_deref(), Some("{\"ok\":true}"));
        assert!(read_bounded_utf8(&small_path, 4).is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn bundled_assets_pass_override_validators() {
        let catalog = load_catalog_from_dir(None).unwrap();
        assert!(validate_catalog(&catalog).is_ok());
        let mastery = load_mastery_sources_from_dir(None);
        assert!(validate_mastery_sources(&mastery).is_ok());
    }
}
