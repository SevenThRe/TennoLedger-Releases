//! Validated runtime override loader for catalog.json and mastery-account-sources.json.
//! Checks an optional cache directory (or explicit env/path) with strict size and schema
//! bounds, falling back seamlessly to the bundled compile-time assets.
use crate::collection::Catalog;
use serde_json::Value;
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::SystemTime;

pub const MAX_OVERRIDE_BYTES: usize = 32 * 1024 * 1024;
pub const CATALOG_FILE: &str = "catalog.json";
pub const MASTERY_SOURCES_FILE: &str = "mastery-account-sources.json";
pub const OVERRIDE_DIR_ENV: &str = "TENNOLEDGER_CATALOG_CACHE_DIR";

#[derive(Clone)]
struct IndexedCatalog {
    catalog: Arc<Catalog>,
    max_ranks: Arc<HashMap<String, u32>>,
}

impl IndexedCatalog {
    fn new(catalog: Catalog) -> Self {
        let max_ranks = catalog
            .items
            .iter()
            .map(|item| (item.id.clone(), item.max_rank))
            .collect();
        Self {
            catalog: Arc::new(catalog),
            max_ranks: Arc::new(max_ranks),
        }
    }
}

static CUSTOM_OVERRIDE_DIR: OnceLock<PathBuf> = OnceLock::new();
static BUNDLED_CATALOG_CACHE: OnceLock<Result<IndexedCatalog, String>> = OnceLock::new();
static BUNDLED_MASTERY_CACHE: OnceLock<Arc<Value>> = OnceLock::new();

#[derive(Clone, PartialEq, Eq)]
struct FileStamp {
    path: PathBuf,
    len: u64,
    modified: Option<SystemTime>,
}

struct CachedOverride<T> {
    stamp: FileStamp,
    value: T,
}

const MAX_CACHED_OVERRIDE_PATHS: usize = 16;

static CATALOG_OVERRIDE_CACHE: OnceLock<Mutex<HashMap<PathBuf, CachedOverride<IndexedCatalog>>>> =
    OnceLock::new();
static MASTERY_OVERRIDE_CACHE: OnceLock<Mutex<HashMap<PathBuf, CachedOverride<Arc<Value>>>>> =
    OnceLock::new();

pub fn set_override_dir(dir: PathBuf) {
    let _ = CUSTOM_OVERRIDE_DIR.set(dir);
}

pub(crate) const BUNDLED_CATALOG_JSON: &str = include_str!("../../public/catalog.json");
const BUNDLED_MASTERY_SOURCES: &str = include_str!("../../public/mastery-account-sources.json");

const DEFAULT_CACHE_PROFILE_ID: &str = if cfg!(feature = "pre-build") {
    "org.myframe.desktop.pre"
} else {
    "org.myframe.desktop"
};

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
            .map(|base| PathBuf::from(base).join(DEFAULT_CACHE_PROFILE_ID).join("catalog-cache"))
    }
    #[cfg(not(windows))]
    {
        if let Some(xdg) = std::env::var_os("XDG_CACHE_HOME").filter(|v| !v.is_empty()) {
            return Some(PathBuf::from(xdg).join(DEFAULT_CACHE_PROFILE_ID).join("catalog-cache"));
        }
        std::env::var_os("HOME")
            .filter(|v| !v.is_empty())
            .map(|home| {
                PathBuf::from(home)
                    .join(".cache")
                    .join(DEFAULT_CACHE_PROFILE_ID)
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
        return Err(crate::i18n_error::code("CATALOG_ITEM_COUNT_INVALID"));
    }
    for item in &catalog.items {
        if !item.id.starts_with("/Lotus/")
            || item.id.len() > 512
            || item.name.trim().is_empty()
            || item.name.len() > 512
            || item.max_rank > 100
            || item.xp_per_rank > 1000
        {
            return Err(crate::i18n_error::code("CATALOG_ITEM_FIELD_INVALID"));
        }
    }
    Ok(())
}

fn numeric_u64(v: &Value) -> Option<u64> {
    v.as_u64().or_else(|| v.as_str()?.parse().ok())
}

pub fn validate_mastery_sources(value: &Value) -> Result<(), String> {
    let obj = value.as_object().ok_or_else(|| crate::i18n_error::code("CATALOG_MASTERY_SOURCE_INVALID"))?;
    let equipment = obj
        .get("equipment")
        .and_then(Value::as_object)
        .filter(|m| !m.is_empty() && m.len() <= 200_000)
        .ok_or_else(|| crate::i18n_error::code("CATALOG_MASTERY_RULES_INVALID"))?;
    for (id, rule) in equipment {
        if id.is_empty() || id.len() > 512 {
            return Err(crate::i18n_error::code("CATALOG_MASTERY_RULES_INVALID"));
        }
        let rule_obj = rule.as_object().ok_or_else(|| crate::i18n_error::code("CATALOG_MASTERY_RULES_INVALID"))?;
        let xp_per_rank = rule_obj
            .get("xpPerRank")
            .and_then(numeric_u64)
            .filter(|n| *n <= 1000)
            .ok_or_else(|| crate::i18n_error::code("CATALOG_MASTERY_RULES_INVALID"))?;
        let max_rank = rule_obj
            .get("maxRank")
            .and_then(numeric_u64)
            .filter(|n| *n <= 100)
            .ok_or_else(|| crate::i18n_error::code("CATALOG_MASTERY_RULES_INVALID"))?;
        if xp_per_rank == 0 && max_rank > 0 {
            return Err(crate::i18n_error::code("CATALOG_MASTERY_RULE_CONFLICT"));
        }
    }
    let node_xp = obj
        .get("nodeXp")
        .and_then(Value::as_object)
        .filter(|m| m.len() <= 50_000)
        .ok_or_else(|| crate::i18n_error::code("CATALOG_STARCHART_INVALID"))?;
    for (tag, xp) in node_xp {
        if tag.is_empty()
            || tag.len() > 256
            || numeric_u64(xp).is_none_or(|n| n > 1_000_000)
        {
            return Err(crate::i18n_error::code("CATALOG_STARCHART_INVALID"));
        }
    }
    let known_nodes = obj
        .get("knownNodes")
        .and_then(Value::as_array)
        .filter(|a| a.len() <= 50_000)
        .ok_or_else(|| crate::i18n_error::code("CATALOG_STARCHART_INVALID"))?;
    if known_nodes
        .iter()
        .any(|v| v.as_str().is_none_or(|s| s.is_empty() || s.len() > 256))
    {
        return Err(crate::i18n_error::code("CATALOG_STARCHART_INVALID"));
    }
    obj.get("normalNodeCount")
        .and_then(numeric_u64)
        .filter(|n| *n > 0 && *n <= 100_000)
        .ok_or_else(|| crate::i18n_error::code("CATALOG_STARCHART_INVALID"))?;
    obj.get("sourceSha256")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty() && s.len() <= 128)
        .ok_or_else(|| crate::i18n_error::code("CATALOG_CHECKSUM_INVALID"))?;
    Ok(())
}

fn bundled_indexed_catalog() -> Result<IndexedCatalog, String> {
    BUNDLED_CATALOG_CACHE
        .get_or_init(|| {
            serde_json::from_str::<Catalog>(BUNDLED_CATALOG_JSON)
                .map(IndexedCatalog::new)
                .map_err(|e| e.to_string())
        })
        .clone()
}

fn bundled_mastery_sources_arc() -> Arc<Value> {
    Arc::clone(BUNDLED_MASTERY_CACHE.get_or_init(|| {
        Arc::new(serde_json::from_str(BUNDLED_MASTERY_SOURCES).expect("bundled mastery rules"))
    }))
}

fn override_file_stamp(path: &Path, limit: usize) -> Option<FileStamp> {
    let meta = std::fs::symlink_metadata(path).ok()?;
    if meta.file_type().is_symlink() || !meta.file_type().is_file() {
        return None;
    }
    if meta.len() > limit as u64 {
        return None;
    }
    Some(FileStamp {
        path: path.to_path_buf(),
        len: meta.len(),
        modified: meta.modified().ok(),
    })
}

fn load_indexed_catalog_from_dir(dir: Option<&Path>) -> Result<IndexedCatalog, String> {
    if let Some(dir) = dir {
        let path = dir.join(CATALOG_FILE);
        if let Some(stamp) = override_file_stamp(&path, MAX_OVERRIDE_BYTES) {
            let cache = CATALOG_OVERRIDE_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
            if let Ok(guard) = cache.lock() {
                if let Some(entry) = guard.get(&path) {
                    if entry.stamp == stamp {
                        return Ok(entry.value.clone());
                    }
                }
            }
            if let Some(raw) = read_bounded_utf8(&path, MAX_OVERRIDE_BYTES) {
                if let Ok(parsed) = serde_json::from_str::<Catalog>(&raw) {
                    if validate_catalog(&parsed).is_ok() {
                        let indexed = IndexedCatalog::new(parsed);
                        if let Ok(mut guard) = cache.lock() {
                            if guard.len() >= MAX_CACHED_OVERRIDE_PATHS && !guard.contains_key(&path)
                            {
                                guard.clear();
                            }
                            guard.insert(
                                path,
                                CachedOverride {
                                    stamp,
                                    value: indexed.clone(),
                                },
                            );
                        }
                        return Ok(indexed);
                    }
                }
            }
        }
    }
    bundled_indexed_catalog()
}

pub fn load_catalog_arc_from_dir(dir: Option<&Path>) -> Result<Arc<Catalog>, String> {
    load_indexed_catalog_from_dir(dir).map(|entry| entry.catalog)
}

pub fn load_catalog_arc() -> Result<Arc<Catalog>, String> {
    let dir = override_dir();
    load_catalog_arc_from_dir(dir.as_deref())
}

pub fn load_catalog_max_ranks_arc_from_dir(
    dir: Option<&Path>,
) -> Result<Arc<HashMap<String, u32>>, String> {
    load_indexed_catalog_from_dir(dir).map(|entry| entry.max_ranks)
}

pub fn load_catalog_max_ranks_arc() -> Result<Arc<HashMap<String, u32>>, String> {
    let dir = override_dir();
    load_catalog_max_ranks_arc_from_dir(dir.as_deref())
}

pub fn cached_max_ranks_for(catalog: &Catalog) -> Option<Arc<HashMap<String, u32>>> {
    let target = catalog as *const Catalog;
    if let Some(Ok(bundled)) = BUNDLED_CATALOG_CACHE.get() {
        if std::ptr::eq(target, Arc::as_ptr(&bundled.catalog)) {
            return Some(Arc::clone(&bundled.max_ranks));
        }
    }
    if let Some(cache) = CATALOG_OVERRIDE_CACHE.get() {
        if let Ok(guard) = cache.lock() {
            for entry in guard.values() {
                if std::ptr::eq(target, Arc::as_ptr(&entry.value.catalog)) {
                    return Some(Arc::clone(&entry.value.max_ranks));
                }
            }
        }
    }
    None
}

pub fn load_catalog_from_dir(dir: Option<&Path>) -> Result<Catalog, String> {
    Ok((*load_catalog_arc_from_dir(dir)?).clone())
}

pub fn load_catalog() -> Result<Catalog, String> {
    let dir = override_dir();
    load_catalog_from_dir(dir.as_deref())
}

pub fn load_mastery_sources_arc_from_dir(dir: Option<&Path>) -> Arc<Value> {
    if let Some(dir) = dir {
        let path = dir.join(MASTERY_SOURCES_FILE);
        if let Some(stamp) = override_file_stamp(&path, MAX_OVERRIDE_BYTES) {
            let cache = MASTERY_OVERRIDE_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
            if let Ok(guard) = cache.lock() {
                if let Some(entry) = guard.get(&path) {
                    if entry.stamp == stamp {
                        return Arc::clone(&entry.value);
                    }
                }
            }
            if let Some(raw) = read_bounded_utf8(&path, MAX_OVERRIDE_BYTES) {
                if let Ok(parsed) = serde_json::from_str::<Value>(&raw) {
                    if validate_mastery_sources(&parsed).is_ok() {
                        let arc = Arc::new(parsed);
                        if let Ok(mut guard) = cache.lock() {
                            if guard.len() >= MAX_CACHED_OVERRIDE_PATHS && !guard.contains_key(&path)
                            {
                                guard.clear();
                            }
                            guard.insert(
                                path,
                                CachedOverride {
                                    stamp,
                                    value: Arc::clone(&arc),
                                },
                            );
                        }
                        return arc;
                    }
                }
            }
        }
    }
    bundled_mastery_sources_arc()
}

pub fn load_mastery_sources_arc() -> Arc<Value> {
    let dir = override_dir();
    load_mastery_sources_arc_from_dir(dir.as_deref())
}

pub fn load_mastery_sources_from_dir(dir: Option<&Path>) -> Value {
    (*load_mastery_sources_arc_from_dir(dir)).clone()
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

    #[test]
    fn cached_arc_reuses_bundled_allocation_and_invalidates_changed_overrides() {
        let bundled_a = load_catalog_arc_from_dir(None).unwrap();
        let bundled_b = load_catalog_arc_from_dir(None).unwrap();
        assert!(Arc::ptr_eq(&bundled_a, &bundled_b));

        let dir = temp_dir("cache-invalidation");
        let v1 = json!({
            "items": [{
                "id": "/Lotus/Powersuits/CacheFrame/V1",
                "name": "CacheFrameV1",
                "zh": "缓存战甲V1",
                "category": "warframe",
                "prime": false,
                "masteryReq": 0,
                "maxRank": 30,
                "xpPerRank": 200,
                "vaulted": null,
                "recipe": null
            }]
        });
        std::fs::write(dir.join(CATALOG_FILE), v1.to_string()).unwrap();
        let first = load_catalog_arc_from_dir(Some(&dir)).unwrap();
        let first_cached = load_catalog_arc_from_dir(Some(&dir)).unwrap();
        assert_eq!(first.items[0].name, "CacheFrameV1");
        assert!(Arc::ptr_eq(&first, &first_cached));

        let v2 = json!({
            "items": [{
                "id": "/Lotus/Powersuits/CacheFrame/V2Extended",
                "name": "CacheFrameV2Prime",
                "zh": "缓存战甲V2圣装",
                "category": "warframe",
                "prime": true,
                "masteryReq": 0,
                "maxRank": 30,
                "xpPerRank": 200,
                "vaulted": null,
                "recipe": null
            }]
        });
        std::fs::write(dir.join(CATALOG_FILE), v2.to_string()).unwrap();
        let updated = load_catalog_arc_from_dir(Some(&dir)).unwrap();
        assert_eq!(updated.items[0].name, "CacheFrameV2Prime");
        assert!(!Arc::ptr_eq(&first, &updated));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
