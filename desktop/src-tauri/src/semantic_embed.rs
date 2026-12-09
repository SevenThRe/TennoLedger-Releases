use serde::de::{self, Deserializer, MapAccess, SeqAccess, Visitor};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::io::{BufReader, Read, Seek, SeekFrom, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering};
use std::sync::{Arc, Mutex, OnceLock, RwLock};
use std::time::Duration;
use tauri::Manager;

pub const LEGACY_LOCAL_EMBED_MODEL_ID: &str = "local-hybrid-v1";
pub const LOCAL_EMBED_MODEL_ID: &str = "local-hybrid-v2";
pub const MULTILINGUAL_MODEL_ID: &str = "potion-multilingual-128m";
pub const MODEL_NAME: &str = "potion-multilingual-128M";
pub const LOCAL_EMBED_DIM: usize = 256;
pub const MAX_VECTOR_DIM: usize = 4096;

const MAX_MODEL_DOWNLOAD_BYTES: u64 = 600 * 1024 * 1024;
const MAX_MODEL_DOWNLOAD_REDIRECTS: usize = 5;
const MAX_SAFETENSORS_HEADER_BYTES: usize = 64 * 1024 * 1024;
const MAX_TOKENIZER_JSON_BYTES: usize = 64 * 1024 * 1024;
const MODEL_SAFETENSORS_FILE: &str = "model.safetensors";
const MODEL_TOKENIZER_FILE: &str = "tokenizer.json";
const OFFICIAL_TOKENIZER_SHA256: &str =
    "19f1909063da3cfe3bd83a782381f040dccea475f4816de11116444a73e1b6a1";
const OFFICIAL_SAFETENSORS_SHA256: &str =
    "14b5eb39cb4ce5666da8ad1f3dc6be4346e9b2d601c073302fa0a31bf7943397";

const FNV32_OFFSET_BASIS_A: u32 = 0x811c_9dc5;
const FNV32_OFFSET_BASIS_B: u32 = 0x9e37_79b1;
const FNV32_PRIME: u32 = 0x0100_0193;

struct ModelMirrorEntry {
    id: &'static str,
    resolve_base_url: &'static str,
}

const MODEL_MIRROR_MANIFEST: &[ModelMirrorEntry] = &[
    ModelMirrorEntry {
        id: "hf_mirror",
        resolve_base_url: "https://hf-mirror.com/minishlab/potion-multilingual-128M/resolve/main",
    },
    ModelMirrorEntry {
        id: "huggingface",
        resolve_base_url: "https://huggingface.co/minishlab/potion-multilingual-128M/resolve/main",
    },
];

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MultilingualModelStatus {
    pub installed: bool,
    pub active_model_id: String,
    pub model_name: String,
    pub dimensions: usize,
    pub total_bytes: u64,
    pub downloading: bool,
    pub progress_pct: u8,
    pub error: Option<String>,
}

enum EmbeddingStorage {
    F16(Vec<u16>),
    BF16(Vec<u16>),
    F32(Vec<f32>),
}

impl EmbeddingStorage {
    fn accumulate_row(&self, row_idx: usize, sum: &mut [f64; LOCAL_EMBED_DIM]) {
        let offset = row_idx * LOCAL_EMBED_DIM;
        match self {
            Self::F16(data) => {
                let row = &data[offset..offset + LOCAL_EMBED_DIM];
                for (acc, &bits) in sum.iter_mut().zip(row.iter()) {
                    *acc += f64::from(f16_to_f32(bits));
                }
            }
            Self::BF16(data) => {
                let row = &data[offset..offset + LOCAL_EMBED_DIM];
                for (acc, &bits) in sum.iter_mut().zip(row.iter()) {
                    *acc += f64::from(bf16_to_f32(bits));
                }
            }
            Self::F32(data) => {
                let row = &data[offset..offset + LOCAL_EMBED_DIM];
                for (acc, &v) in sum.iter_mut().zip(row.iter()) {
                    *acc += f64::from(v);
                }
            }
        }
    }

    #[cfg(test)]
    fn to_f32_vec(&self) -> Vec<f32> {
        match self {
            Self::F16(data) => data.iter().map(|&bits| f16_to_f32(bits)).collect(),
            Self::BF16(data) => data.iter().map(|&bits| bf16_to_f32(bits)).collect(),
            Self::F32(data) => data.clone(),
        }
    }
}

struct LoadedMultilingualModel {
    vocab_rows: usize,
    embeddings: EmbeddingStorage,
    encoder: HfSubwordEncoder,
}

enum HfSubwordEncoder {
    Unigram {
        pieces: HashMap<Box<str>, (u32, f32)>,
        special_ids: HashSet<u32>,
        max_piece_bytes: usize,
        unk_penalty: f64,
        has_metaspace: bool,
        lowercase: bool,
    },
    GreedySubword {
        pieces: HashMap<Box<str>, u32>,
        special_ids: HashSet<u32>,
        max_piece_bytes: usize,
        continuing_prefix: String,
        has_metaspace: bool,
        has_gpt_space: bool,
        lowercase: bool,
    },
}

const MODEL_PRESENCE_UNKNOWN: u8 = 0;
const MODEL_PRESENCE_ABSENT: u8 = 1;
const MODEL_PRESENCE_COOLDOWN: u8 = 2;
const MODEL_PRESENCE_LOADED: u8 = 3;
const AUTOLOAD_RETRY_COOLDOWN_SECS: u64 = 30;

static MODEL_STORAGE_ROOT: OnceLock<RwLock<Option<PathBuf>>> = OnceLock::new();
static LOADED_MODEL: OnceLock<RwLock<Option<Arc<LoadedMultilingualModel>>>> = OnceLock::new();
static LAST_ERROR: OnceLock<Mutex<Option<String>>> = OnceLock::new();
static MODEL_PRESENCE: AtomicU8 = AtomicU8::new(MODEL_PRESENCE_UNKNOWN);
static LAST_ERR_EPOCH_SECS: AtomicU64 = AtomicU64::new(0);
static LOAD_MUTEX: Mutex<()> = Mutex::new(());
static DOWNLOADING: AtomicBool = AtomicBool::new(false);
static PROGRESS_PCT: AtomicU8 = AtomicU8::new(0);
static DOWNLOADED_BYTES: AtomicU64 = AtomicU64::new(0);
#[cfg(test)]
static PRESENCE_STAT_CALLS: AtomicU64 = AtomicU64::new(0);

fn storage_root_cell() -> &'static RwLock<Option<PathBuf>> {
    MODEL_STORAGE_ROOT.get_or_init(|| RwLock::new(None))
}

fn loaded_model_cell() -> &'static RwLock<Option<Arc<LoadedMultilingualModel>>> {
    LOADED_MODEL.get_or_init(|| RwLock::new(None))
}

fn last_error_cell() -> &'static Mutex<Option<String>> {
    LAST_ERROR.get_or_init(|| Mutex::new(None))
}

fn set_last_error(err: Option<String>) {
    *last_error_cell().lock().unwrap_or_else(|e| e.into_inner()) = err;
}

fn read_last_error() -> Option<String> {
    last_error_cell()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

pub fn model_dir_for_app_data(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("models").join(MULTILINGUAL_MODEL_ID)
}

pub fn init_model_storage(app_data_dir: &Path) {
    let dir = model_dir_for_app_data(app_data_dir);
    {
        let mut guard = storage_root_cell()
            .write()
            .unwrap_or_else(|e| e.into_inner());
        *guard = Some(dir);
    }
    *loaded_model_cell()
        .write()
        .unwrap_or_else(|e| e.into_inner()) = None;
    LAST_ERR_EPOCH_SECS.store(0, Ordering::Release);
    MODEL_PRESENCE.store(MODEL_PRESENCE_UNKNOWN, Ordering::Release);
    ensure_autoloaded_with(None, true);
}

fn resolve_model_dir(explicit_app_data: Option<&Path>) -> Option<PathBuf> {
    if let Some(base) = explicit_app_data {
        let dir = model_dir_for_app_data(base);
        let mut guard = storage_root_cell()
            .write()
            .unwrap_or_else(|e| e.into_inner());
        if guard.is_none() {
            *guard = Some(dir.clone());
        }
        return Some(dir);
    }
    storage_root_cell()
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

fn is_symlink_path(path: &Path) -> bool {
    std::fs::symlink_metadata(path)
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false)
}

fn installed_files_size(model_dir: &Path) -> Option<u64> {
    #[cfg(test)]
    PRESENCE_STAT_CALLS.fetch_add(1, Ordering::Relaxed);
    if is_symlink_path(model_dir) {
        return None;
    }
    let st_path = model_dir.join(MODEL_SAFETENSORS_FILE);
    let tok_path = model_dir.join(MODEL_TOKENIZER_FILE);
    if is_symlink_path(&st_path) || is_symlink_path(&tok_path) {
        return None;
    }
    let st_meta = std::fs::metadata(&st_path).ok()?;
    let tok_meta = std::fs::metadata(&tok_path).ok()?;
    if !st_meta.is_file() || !tok_meta.is_file() || st_meta.len() == 0 || tok_meta.len() == 0 {
        return None;
    }
    st_meta.len().checked_add(tok_meta.len())
}

fn current_epoch_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn ensure_autoloaded_with(explicit_app_data: Option<&Path>, recheck_if_absent: bool) {
    if DOWNLOADING.load(Ordering::Acquire) {
        return;
    }
    let presence = MODEL_PRESENCE.load(Ordering::Acquire);
    if presence == MODEL_PRESENCE_LOADED {
        return;
    }
    if presence == MODEL_PRESENCE_ABSENT && !recheck_if_absent {
        return;
    }
    let now_secs = current_epoch_secs();
    if presence == MODEL_PRESENCE_COOLDOWN && !recheck_if_absent {
        let last_err = LAST_ERR_EPOCH_SECS.load(Ordering::Acquire);
        if last_err == 0 || now_secs.saturating_sub(last_err) < AUTOLOAD_RETRY_COOLDOWN_SECS {
            return;
        }
    }

    let _load_guard = LOAD_MUTEX.lock().unwrap_or_else(|e| e.into_inner());
    if DOWNLOADING.load(Ordering::Acquire) {
        return;
    }
    let presence = MODEL_PRESENCE.load(Ordering::Acquire);
    if presence == MODEL_PRESENCE_LOADED {
        return;
    }
    if presence == MODEL_PRESENCE_ABSENT && !recheck_if_absent {
        return;
    }
    let now_secs = current_epoch_secs();
    if presence == MODEL_PRESENCE_COOLDOWN {
        let last_err = LAST_ERR_EPOCH_SECS.load(Ordering::Acquire);
        if !recheck_if_absent
            && (last_err == 0 || now_secs.saturating_sub(last_err) < AUTOLOAD_RETRY_COOLDOWN_SECS)
        {
            return;
        }
    }

    if loaded_model_cell()
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .is_some()
    {
        MODEL_PRESENCE.store(MODEL_PRESENCE_LOADED, Ordering::Release);
        return;
    }
    let Some(model_dir) = resolve_model_dir(explicit_app_data) else {
        return;
    };
    if installed_files_size(&model_dir).is_none() {
        MODEL_PRESENCE.store(MODEL_PRESENCE_ABSENT, Ordering::Release);
        return;
    }
    match load_model_from_dir(&model_dir) {
        Ok(loaded) => {
            *loaded_model_cell()
                .write()
                .unwrap_or_else(|e| e.into_inner()) = Some(Arc::new(loaded));
            LAST_ERR_EPOCH_SECS.store(0, Ordering::Release);
            MODEL_PRESENCE.store(MODEL_PRESENCE_LOADED, Ordering::Release);
            PROGRESS_PCT.store(100, Ordering::Release);
            set_last_error(None);
        }
        Err(err) => {
            LAST_ERR_EPOCH_SECS.store(now_secs.max(1), Ordering::Release);
            MODEL_PRESENCE.store(MODEL_PRESENCE_COOLDOWN, Ordering::Release);
            set_last_error(Some(err));
        }
    }
}

fn ensure_autoloaded(explicit_app_data: Option<&Path>) {
    ensure_autoloaded_with(explicit_app_data, explicit_app_data.is_some());
}

pub fn active_embed_model_id() -> &'static str {
    #[cfg(test)]
    if let Some(has_override) = TEST_THREAD_MODEL.with(|cell| cell.borrow().as_ref().map(|_| true)) {
        if has_override {
            return MULTILINGUAL_MODEL_ID;
        }
    }
    if loaded_model_cell()
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .is_some()
    {
        return MULTILINGUAL_MODEL_ID;
    }
    match MODEL_PRESENCE.load(Ordering::Acquire) {
        MODEL_PRESENCE_ABSENT => return LOCAL_EMBED_MODEL_ID,
        MODEL_PRESENCE_LOADED => return MULTILINGUAL_MODEL_ID,
        _ => {}
    }
    ensure_autoloaded(None);
    if loaded_model_cell()
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .is_some()
    {
        MULTILINGUAL_MODEL_ID
    } else {
        LOCAL_EMBED_MODEL_ID
    }
}

fn load_model_from_dir(model_dir: &Path) -> Result<LoadedMultilingualModel, String> {
    if is_symlink_path(model_dir) {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_MODEL_IO_FAILED",
            "model directory must not be a symlink",
        ));
    }
    let st_path = model_dir.join(MODEL_SAFETENSORS_FILE);
    let tok_path = model_dir.join(MODEL_TOKENIZER_FILE);
    LoadedMultilingualModel::from_paths(&st_path, &tok_path)
}

pub fn bf16_to_f32(bits: u16) -> f32 {
    f32::from_bits(u32::from(bits) << 16)
}

pub fn f16_to_f32(bits: u16) -> f32 {
    let sign = (u32::from(bits) & 0x8000) << 16;
    let exp = u32::from((bits >> 10) & 0x001f);
    let mant = u32::from(bits & 0x03ff);
    if exp == 0 {
        if mant == 0 {
            return f32::from_bits(sign);
        }
        let mag = (mant as f32) * f32::from_bits(0x3380_0000);
        return if sign != 0 { -mag } else { mag };
    }
    if exp == 31 {
        return f32::from_bits(sign | 0x7f80_0000 | (mant << 13));
    }
    let f32_exp = (exp + (127 - 15)) << 23;
    f32::from_bits(sign | f32_exp | (mant << 13))
}

fn parse_safetensors_tensor_meta(val: &Value) -> Option<(String, usize, u64, u64)> {
    let obj = val.as_object()?;
    let dtype = obj.get("dtype")?.as_str()?.trim().to_ascii_uppercase();
    let shape = obj.get("shape")?.as_array()?;
    if shape.len() != 2 {
        return None;
    }
    let rows = usize::try_from(shape[0].as_u64()?).ok()?;
    let cols = usize::try_from(shape[1].as_u64()?).ok()?;
    if rows == 0 || cols != LOCAL_EMBED_DIM {
        return None;
    }
    let offsets = obj.get("data_offsets")?.as_array()?;
    if offsets.len() != 2 {
        return None;
    }
    let start = offsets[0].as_u64()?;
    let end = offsets[1].as_u64()?;
    if start > end {
        return None;
    }
    Some((dtype, rows, start, end))
}

fn parse_safetensors_embeddings_reader<R: Read + Seek>(
    reader: &mut R,
    total_len: u64,
) -> Result<(usize, EmbeddingStorage), String> {
    if total_len < 8 {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_MODEL_CORRUPTED",
            "safetensors truncated header",
        ));
    }
    let mut len_buf = [0u8; 8];
    reader.read_exact(&mut len_buf).map_err(|_| {
        crate::i18n_error::with_detail("ORDIS_MODEL_CORRUPTED", "safetensors truncated header")
    })?;
    let header_len_u64 = u64::from_le_bytes(len_buf);
    if header_len_u64 == 0 || header_len_u64 > MAX_SAFETENSORS_HEADER_BYTES as u64 {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_MODEL_CORRUPTED",
            "invalid safetensors header length",
        ));
    }
    let data_offset_u64 = 8u64.checked_add(header_len_u64).ok_or_else(|| {
        crate::i18n_error::with_detail("ORDIS_MODEL_CORRUPTED", "safetensors offset overflow")
    })?;
    if data_offset_u64 > total_len {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_MODEL_CORRUPTED",
            "safetensors header out of bounds",
        ));
    }
    let mut header_bytes = vec![0u8; header_len_u64 as usize];
    reader
        .read_exact(&mut header_bytes)
        .map_err(|e| crate::i18n_error::with_detail("ORDIS_MODEL_CORRUPTED", e))?;
    let header_map: serde_json::Map<String, Value> = serde_json::from_slice(&header_bytes)
        .map_err(|e| crate::i18n_error::with_detail("ORDIS_MODEL_CORRUPTED", e))?;

    let selected = if let Some(meta) = header_map
        .get("embeddings")
        .and_then(parse_safetensors_tensor_meta)
    {
        meta
    } else {
        let mut keys: Vec<&String> = header_map
            .keys()
            .filter(|k| k.as_str() != "__metadata__")
            .collect();
        keys.sort();
        keys.into_iter()
            .find_map(|k| header_map.get(k).and_then(parse_safetensors_tensor_meta))
            .ok_or_else(|| {
                crate::i18n_error::with_detail(
                    "ORDIS_MODEL_CORRUPTED",
                    "missing 256-dim embedding tensor",
                )
            })?
    };

    let (dtype, vocab_rows, start, end) = selected;
    let data_section_len = total_len - data_offset_u64;
    if end > data_section_len {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_MODEL_CORRUPTED",
            "tensor offsets exceed file length",
        ));
    }
    let raw_len = end - start;
    let total_elems = vocab_rows.checked_mul(LOCAL_EMBED_DIM).ok_or_else(|| {
        crate::i18n_error::with_detail("ORDIS_MODEL_CORRUPTED", "embedding shape overflow")
    })?;
    let seek_pos = data_offset_u64.checked_add(start).ok_or_else(|| {
        crate::i18n_error::with_detail("ORDIS_MODEL_CORRUPTED", "safetensors offset overflow")
    })?;
    reader
        .seek(SeekFrom::Start(seek_pos))
        .map_err(|e| crate::i18n_error::with_detail("ORDIS_MODEL_IO_FAILED", e))?;

    const STREAM_CHUNK_BYTES: usize = 64 * 1024;
    let mut chunk_buf = vec![0u8; STREAM_CHUNK_BYTES];

    match dtype.as_str() {
        "F32" => {
            let expected = (total_elems as u64).checked_mul(4).ok_or_else(|| {
                crate::i18n_error::with_detail("ORDIS_MODEL_CORRUPTED", "f32 byte count overflow")
            })?;
            if raw_len != expected {
                return Err(crate::i18n_error::with_detail(
                    "ORDIS_MODEL_CORRUPTED",
                    "f32 byte length mismatch",
                ));
            }
            let mut weights = Vec::with_capacity(total_elems);
            let mut remaining = raw_len;
            while remaining > 0 {
                let to_read = remaining.min(STREAM_CHUNK_BYTES as u64) as usize;
                reader
                    .read_exact(&mut chunk_buf[..to_read])
                    .map_err(|e| crate::i18n_error::with_detail("ORDIS_MODEL_CORRUPTED", e))?;
                for &chunk in chunk_buf[..to_read].as_chunks::<4>().0 {
                    let v = f32::from_le_bytes(chunk);
                    if !v.is_finite() {
                        return Err(crate::i18n_error::with_detail(
                            "ORDIS_MODEL_CORRUPTED",
                            "non-finite f32 weight",
                        ));
                    }
                    weights.push(v);
                }
                remaining -= to_read as u64;
            }
            Ok((vocab_rows, EmbeddingStorage::F32(weights)))
        }
        "F16" => {
            let expected = (total_elems as u64).checked_mul(2).ok_or_else(|| {
                crate::i18n_error::with_detail("ORDIS_MODEL_CORRUPTED", "f16 byte count overflow")
            })?;
            if raw_len != expected {
                return Err(crate::i18n_error::with_detail(
                    "ORDIS_MODEL_CORRUPTED",
                    "f16 byte length mismatch",
                ));
            }
            let mut weights = Vec::with_capacity(total_elems);
            let mut remaining = raw_len;
            while remaining > 0 {
                let to_read = remaining.min(STREAM_CHUNK_BYTES as u64) as usize;
                reader
                    .read_exact(&mut chunk_buf[..to_read])
                    .map_err(|e| crate::i18n_error::with_detail("ORDIS_MODEL_CORRUPTED", e))?;
                for &chunk in chunk_buf[..to_read].as_chunks::<2>().0 {
                    let bits = u16::from_le_bytes(chunk);
                    if !f16_to_f32(bits).is_finite() {
                        return Err(crate::i18n_error::with_detail(
                            "ORDIS_MODEL_CORRUPTED",
                            "non-finite f16 weight",
                        ));
                    }
                    weights.push(bits);
                }
                remaining -= to_read as u64;
            }
            Ok((vocab_rows, EmbeddingStorage::F16(weights)))
        }
        "BF16" => {
            let expected = (total_elems as u64).checked_mul(2).ok_or_else(|| {
                crate::i18n_error::with_detail("ORDIS_MODEL_CORRUPTED", "bf16 byte count overflow")
            })?;
            if raw_len != expected {
                return Err(crate::i18n_error::with_detail(
                    "ORDIS_MODEL_CORRUPTED",
                    "bf16 byte length mismatch",
                ));
            }
            let mut weights = Vec::with_capacity(total_elems);
            let mut remaining = raw_len;
            while remaining > 0 {
                let to_read = remaining.min(STREAM_CHUNK_BYTES as u64) as usize;
                reader
                    .read_exact(&mut chunk_buf[..to_read])
                    .map_err(|e| crate::i18n_error::with_detail("ORDIS_MODEL_CORRUPTED", e))?;
                for &chunk in chunk_buf[..to_read].as_chunks::<2>().0 {
                    let bits = u16::from_le_bytes(chunk);
                    if !bf16_to_f32(bits).is_finite() {
                        return Err(crate::i18n_error::with_detail(
                            "ORDIS_MODEL_CORRUPTED",
                            "non-finite bf16 weight",
                        ));
                    }
                    weights.push(bits);
                }
                remaining -= to_read as u64;
            }
            Ok((vocab_rows, EmbeddingStorage::BF16(weights)))
        }
        _ => Err(crate::i18n_error::with_detail(
            "ORDIS_MODEL_CORRUPTED",
            "unsupported safetensors dtype",
        )),
    }
}

#[cfg(test)]
pub fn parse_safetensors_embeddings(bytes: &[u8]) -> Result<(usize, Vec<f32>), String> {
    let mut cursor = std::io::Cursor::new(bytes);
    let (vocab_rows, storage) =
        parse_safetensors_embeddings_reader(&mut cursor, bytes.len() as u64)?;
    Ok((vocab_rows, storage.to_f32_vec()))
}

struct BoundedRead<R> {
    inner: R,
    read: u64,
    limit: u64,
    exceeded: bool,
}

impl<R: Read> Read for BoundedRead<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let remaining = self.limit.saturating_sub(self.read);
        let max_take = remaining.saturating_add(1).min(buf.len() as u64) as usize;
        let n = self.inner.read(&mut buf[..max_take])?;
        self.read = self.read.saturating_add(n as u64);
        if self.read > self.limit {
            self.exceeded = true;
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "invalid tokenizer json size",
            ));
        }
        Ok(n)
    }
}

#[derive(Deserialize)]
struct RawTokenizerFile {
    #[serde(default)]
    normalizer: Option<RawNormalizer>,
    #[serde(default)]
    added_tokens: Option<Vec<RawAddedToken>>,
    #[serde(default)]
    model: Option<RawTokenizerModel>,
}

#[derive(Deserialize)]
struct RawNormalizer {
    #[serde(rename = "type", default)]
    kind: Option<String>,
    #[serde(default)]
    lowercase: Option<bool>,
    #[serde(default)]
    normalizers: Option<Vec<Option<RawNormalizer>>>,
}

impl RawNormalizer {
    fn is_lowercase(&self) -> bool {
        if self
            .kind
            .as_deref()
            .is_some_and(|t| t.eq_ignore_ascii_case("Lowercase"))
        {
            return true;
        }
        if self.lowercase == Some(true) {
            return true;
        }
        if let Some(children) = self.normalizers.as_deref() {
            return children.iter().flatten().any(RawNormalizer::is_lowercase);
        }
        false
    }
}

#[derive(Deserialize)]
struct RawAddedToken {
    #[serde(default)]
    id: Option<u64>,
    #[serde(default)]
    content: Option<String>,
    #[serde(default)]
    special: Option<bool>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum RawUnkToken {
    Text(String),
    Object {
        #[serde(default)]
        content: Option<String>,
    },
}

impl RawUnkToken {
    fn as_str(&self) -> &str {
        match self {
            Self::Text(s) => s.as_str(),
            Self::Object { content } => content.as_deref().unwrap_or(""),
        }
    }
}

struct RawUnigramPair(Option<(Box<str>, f32)>);

impl<'de> Deserialize<'de> for RawUnigramPair {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct PairVisitor;

        impl<'de> Visitor<'de> for PairVisitor {
            type Value = RawUnigramPair;

            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("a unigram piece-score pair")
            }

            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
                let piece: Option<String> = seq.next_element()?;
                let score: Option<Option<f64>> = seq.next_element()?;
                while seq.next_element::<de::IgnoredAny>()?.is_some() {}
                let Some(piece) = piece else {
                    return Ok(RawUnigramPair(None));
                };
                let Some(score_opt) = score else {
                    return Ok(RawUnigramPair(None));
                };
                let score_f32 = score_opt.unwrap_or(-10.0) as f32;
                let safe_score = if score_f32.is_finite() {
                    score_f32
                } else {
                    -10.0
                };
                Ok(RawUnigramPair(Some((piece.into_boxed_str(), safe_score))))
            }
        }

        deserializer.deserialize_any(PairVisitor)
    }
}

enum RawTokenizerVocab {
    Unigram {
        raw_len: usize,
        entries: Vec<(u32, Box<str>, f32)>,
    },
    SubwordMap {
        raw_len: usize,
        entries: Vec<(Box<str>, u32)>,
    },
}

impl<'de> Deserialize<'de> for RawTokenizerVocab {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct VocabVisitor;

        impl<'de> Visitor<'de> for VocabVisitor {
            type Value = RawTokenizerVocab;

            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("a unigram array or subword map vocab")
            }

            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
                let mut entries = Vec::with_capacity(seq.size_hint().unwrap_or(0));
                let mut raw_len = 0usize;
                while let Some(RawUnigramPair(pair)) = seq.next_element()? {
                    let idx = raw_len;
                    raw_len += 1;
                    if idx <= u32::MAX as usize {
                        if let Some((piece, score)) = pair {
                            entries.push((idx as u32, piece, score));
                        }
                    }
                }
                Ok(RawTokenizerVocab::Unigram { raw_len, entries })
            }

            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut entries = Vec::with_capacity(map.size_hint().unwrap_or(0));
                let mut raw_len = 0usize;
                while let Some((piece, id_val)) = map.next_entry::<String, Option<u64>>()? {
                    raw_len += 1;
                    if let Some(id_u64) = id_val {
                        if id_u64 <= u32::MAX as u64 {
                            entries.push((piece.into_boxed_str(), id_u64 as u32));
                        }
                    }
                }
                Ok(RawTokenizerVocab::SubwordMap { raw_len, entries })
            }
        }

        deserializer.deserialize_any(VocabVisitor)
    }
}

#[derive(Deserialize)]
struct RawTokenizerModel {
    #[serde(rename = "type", default)]
    kind: Option<String>,
    #[serde(default)]
    unk_id: Option<u64>,
    #[serde(default)]
    unk_token: Option<RawUnkToken>,
    #[serde(default)]
    continuing_subword_prefix: Option<String>,
    #[serde(default)]
    vocab: Option<RawTokenizerVocab>,
}

fn is_standard_special_piece(piece: &str) -> bool {
    matches!(
        piece,
        "<s>"
            | "</s>"
            | "<pad>"
            | "<unk>"
            | "<mask>"
            | "[CLS]"
            | "[SEP]"
            | "[PAD]"
            | "[UNK]"
            | "[MASK]"
    )
}

fn parse_hf_subword_encoder_reader<R: Read>(reader: R) -> Result<HfSubwordEncoder, String> {
    let mut bounded = BoundedRead {
        inner: reader,
        read: 0,
        limit: MAX_TOKENIZER_JSON_BYTES as u64,
        exceeded: false,
    };
    let root: RawTokenizerFile = match serde_json::from_reader(&mut bounded) {
        Ok(parsed) => parsed,
        Err(e) => {
            if bounded.exceeded || bounded.read == 0 {
                return Err(crate::i18n_error::with_detail(
                    "ORDIS_MODEL_CORRUPTED",
                    "invalid tokenizer json size",
                ));
            }
            return Err(crate::i18n_error::with_detail("ORDIS_MODEL_CORRUPTED", e));
        }
    };

    let lowercase = root
        .normalizer
        .as_ref()
        .is_some_and(RawNormalizer::is_lowercase);
    let mut special_ids: HashSet<u32> = HashSet::new();
    let mut added_non_special: Vec<(String, u32)> = Vec::new();

    if let Some(added) = root.added_tokens {
        for item in added {
            let Some(id_u64) = item.id else {
                continue;
            };
            if id_u64 > u32::MAX as u64 {
                continue;
            }
            let id = id_u64 as u32;
            let content = item.content.unwrap_or_default();
            let is_special = item.special.unwrap_or(false) || is_standard_special_piece(&content);
            if is_special {
                special_ids.insert(id);
            } else if !content.is_empty() {
                added_non_special.push((content, id));
            }
        }
    }

    let model = root.model.ok_or_else(|| {
        crate::i18n_error::with_detail("ORDIS_MODEL_CORRUPTED", "missing tokenizer model")
    })?;
    let model_type = model.kind.as_deref().unwrap_or("").trim();
    let vocab = model.vocab.ok_or_else(|| {
        crate::i18n_error::with_detail("ORDIS_MODEL_CORRUPTED", "missing tokenizer vocab")
    })?;

    match vocab {
        RawTokenizerVocab::Unigram { raw_len, entries } => {
            if raw_len == 0 {
                return Err(crate::i18n_error::with_detail(
                    "ORDIS_MODEL_CORRUPTED",
                    "empty unigram vocab",
                ));
            }
            if let Some(unk_id) = model.unk_id {
                if unk_id <= u32::MAX as u64 {
                    special_ids.insert(unk_id as u32);
                }
            }
            let mut pieces: HashMap<Box<str>, (u32, f32)> = HashMap::with_capacity(entries.len());
            let mut max_piece_bytes = 1usize;
            let mut min_log_prob = 0.0_f32;
            let mut has_metaspace = false;

            for (id, piece, safe_score) in entries {
                if is_standard_special_piece(&piece) {
                    special_ids.insert(id);
                    continue;
                }
                if special_ids.contains(&id) || piece.is_empty() {
                    continue;
                }
                if piece.contains('\u{2581}') {
                    has_metaspace = true;
                }
                max_piece_bytes = max_piece_bytes.max(piece.len());
                min_log_prob = min_log_prob.min(safe_score);
                match pieces.get_mut(&piece) {
                    Some(existing) => {
                        if safe_score > existing.1 {
                            *existing = (id, safe_score);
                        }
                    }
                    None => {
                        pieces.insert(piece, (id, safe_score));
                    }
                }
            }
            for (content, id) in added_non_special {
                max_piece_bytes = max_piece_bytes.max(content.len());
                if content.contains('\u{2581}') {
                    has_metaspace = true;
                }
                pieces.entry(content.into()).or_insert((id, 0.0));
            }
            if pieces.is_empty() {
                return Err(crate::i18n_error::with_detail(
                    "ORDIS_MODEL_CORRUPTED",
                    "no usable pieces in unigram vocab",
                ));
            }
            let unk_penalty = f64::from(min_log_prob) - 10.0;
            Ok(HfSubwordEncoder::Unigram {
                pieces,
                special_ids,
                max_piece_bytes,
                unk_penalty,
                has_metaspace,
                lowercase,
            })
        }
        RawTokenizerVocab::SubwordMap { raw_len, entries } => {
            if model_type.eq_ignore_ascii_case("Unigram") {
                return Err(crate::i18n_error::with_detail(
                    "ORDIS_MODEL_CORRUPTED",
                    "unigram vocab must be array",
                ));
            }
            if raw_len == 0 {
                return Err(crate::i18n_error::with_detail(
                    "ORDIS_MODEL_CORRUPTED",
                    "empty subword vocab",
                ));
            }
            let unk_piece = model
                .unk_token
                .as_ref()
                .map(RawUnkToken::as_str)
                .unwrap_or("");
            let continuing_prefix = model.continuing_subword_prefix.unwrap_or_else(|| {
                if model_type.eq_ignore_ascii_case("WordPiece") {
                    "##".to_owned()
                } else {
                    String::new()
                }
            });

            let mut pieces: HashMap<Box<str>, u32> = HashMap::with_capacity(entries.len());
            let mut max_piece_bytes = 1usize;
            let mut has_metaspace = false;
            let mut has_gpt_space = false;

            for (piece, id) in entries {
                if is_standard_special_piece(&piece)
                    || (!unk_piece.is_empty() && piece.as_ref() == unk_piece)
                {
                    special_ids.insert(id);
                    continue;
                }
                if special_ids.contains(&id) || piece.is_empty() {
                    continue;
                }
                if piece.contains('\u{2581}') {
                    has_metaspace = true;
                }
                if piece.contains('\u{0120}') {
                    has_gpt_space = true;
                }
                max_piece_bytes = max_piece_bytes.max(piece.len());
                pieces.insert(piece, id);
            }
            for (content, id) in added_non_special {
                max_piece_bytes = max_piece_bytes.max(content.len());
                pieces.entry(content.into()).or_insert(id);
            }
            if pieces.is_empty() {
                return Err(crate::i18n_error::with_detail(
                    "ORDIS_MODEL_CORRUPTED",
                    "no usable pieces in subword vocab",
                ));
            }
            Ok(HfSubwordEncoder::GreedySubword {
                pieces,
                special_ids,
                max_piece_bytes,
                continuing_prefix,
                has_metaspace,
                has_gpt_space,
                lowercase,
            })
        }
    }
}

fn viterbi_segment_unigram(
    input: &str,
    pieces: &HashMap<Box<str>, (u32, f32)>,
    max_piece_bytes: usize,
    unk_penalty: f64,
    out_ids: &mut Vec<u32>,
) {
    if input.is_empty() {
        return;
    }
    let mut char_offsets: Vec<usize> = input.char_indices().map(|(i, _)| i).collect();
    let n_chars = char_offsets.len();
    char_offsets.push(input.len());

    #[derive(Clone, Copy)]
    struct LatticeNode {
        score: f64,
        prev: usize,
        id: Option<u32>,
    }

    let mut dp = vec![
        LatticeNode {
            score: f64::NEG_INFINITY,
            prev: 0,
            id: None,
        };
        n_chars + 1
    ];
    dp[0].score = 0.0;

    for i in 0..n_chars {
        let base_score = dp[i].score;
        if !base_score.is_finite() {
            continue;
        }
        let start_byte = char_offsets[i];
        let mut matched_any = false;
        for j in (i + 1)..=n_chars {
            let end_byte = char_offsets[j];
            if end_byte - start_byte > max_piece_bytes {
                break;
            }
            let slice = &input[start_byte..end_byte];
            if let Some(&(id, log_prob)) = pieces.get(slice) {
                matched_any = true;
                let cand = base_score + f64::from(log_prob);
                if cand > dp[j].score {
                    dp[j] = LatticeNode {
                        score: cand,
                        prev: i,
                        id: Some(id),
                    };
                }
            }
        }
        if !matched_any {
            let fallback = base_score + unk_penalty;
            if fallback > dp[i + 1].score {
                dp[i + 1] = LatticeNode {
                    score: fallback,
                    prev: i,
                    id: None,
                };
            }
        }
    }

    if !dp[n_chars].score.is_finite() {
        return;
    }
    let start_len = out_ids.len();
    let mut cur = n_chars;
    while cur > 0 {
        let node = dp[cur];
        if let Some(id) = node.id {
            out_ids.push(id);
        }
        if node.prev >= cur {
            break;
        }
        cur = node.prev;
    }
    out_ids[start_len..].reverse();
}

fn split_cjk_isolated_segments(word: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut run_start: Option<usize> = None;
    for (idx, ch) in word.char_indices() {
        if is_cjk(ch) {
            if let Some(s) = run_start.take() {
                out.push(&word[s..idx]);
            }
            out.push(&word[idx..idx + ch.len_utf8()]);
        } else if run_start.is_none() {
            run_start = Some(idx);
        }
    }
    if let Some(s) = run_start {
        out.push(&word[s..]);
    }
    out
}

impl HfSubwordEncoder {
    fn is_special(&self, id: u32) -> bool {
        match self {
            Self::Unigram { special_ids, .. } | Self::GreedySubword { special_ids, .. } => {
                special_ids.contains(&id)
            }
        }
    }

    fn max_non_special_in_bounds(&self, vocab_rows: usize) -> usize {
        match self {
            Self::Unigram { pieces, .. } => pieces
                .values()
                .filter(|&&(id, _)| (id as usize) < vocab_rows)
                .count(),
            Self::GreedySubword { pieces, .. } => pieces
                .values()
                .filter(|&&id| (id as usize) < vocab_rows)
                .count(),
        }
    }

    fn encode_ids(&self, raw_text: &str) -> Vec<u32> {
        let trimmed = raw_text.trim();
        if trimmed.is_empty() {
            return Vec::new();
        }
        match self {
            Self::Unigram {
                pieces,
                max_piece_bytes,
                unk_penalty,
                has_metaspace,
                lowercase,
                ..
            } => {
                let normalized = if *lowercase {
                    trimmed.to_lowercase()
                } else {
                    trimmed.to_owned()
                };
                let mut out = Vec::new();
                if *has_metaspace {
                    let mut prepared = String::with_capacity(normalized.len() + 8);
                    for word in normalized.split_whitespace() {
                        prepared.push('\u{2581}');
                        prepared.push_str(word);
                    }
                    viterbi_segment_unigram(
                        &prepared,
                        pieces,
                        *max_piece_bytes,
                        *unk_penalty,
                        &mut out,
                    );
                } else {
                    for word in normalized.split_whitespace() {
                        viterbi_segment_unigram(
                            word,
                            pieces,
                            *max_piece_bytes,
                            *unk_penalty,
                            &mut out,
                        );
                    }
                }
                out
            }
            Self::GreedySubword {
                pieces,
                max_piece_bytes,
                continuing_prefix,
                has_metaspace,
                has_gpt_space,
                lowercase,
                ..
            } => {
                let normalized = if *lowercase {
                    trimmed.to_lowercase()
                } else {
                    trimmed.to_owned()
                };
                let mut out = Vec::new();
                for (word_idx, raw_word) in normalized.split_whitespace().enumerate() {
                    let segments = if !continuing_prefix.is_empty() && !*has_metaspace && !*has_gpt_space {
                        split_cjk_isolated_segments(raw_word)
                    } else {
                        vec![raw_word]
                    };
                    for (seg_idx, seg) in segments.into_iter().enumerate() {
                        let candidate_owned: String;
                        let target: &str = if *has_metaspace && seg_idx == 0 {
                            candidate_owned = format!("\u{2581}{seg}");
                            &candidate_owned
                        } else if *has_gpt_space && word_idx > 0 && seg_idx == 0 {
                            candidate_owned = format!("\u{0120}{seg}");
                            &candidate_owned
                        } else {
                            seg
                        };
                        let mut char_offsets: Vec<usize> =
                            target.char_indices().map(|(i, _)| i).collect();
                        let n_chars = char_offsets.len();
                        char_offsets.push(target.len());
                        let mut pos = 0usize;
                        while pos < n_chars {
                            let start_b = char_offsets[pos];
                            let max_end_char = (pos + 1..=n_chars)
                                .take_while(|&end_c| {
                                    char_offsets[end_c] - start_b <= *max_piece_bytes
                                })
                                .last()
                                .unwrap_or(pos + 1);
                            let mut matched: Option<(usize, u32)> = None;
                            for end_c in ((pos + 1)..=max_end_char).rev() {
                                let sub = &target[start_b..char_offsets[end_c]];
                                if pos > 0 && !continuing_prefix.is_empty() {
                                    let prefixed = format!("{continuing_prefix}{sub}");
                                    if let Some(&id) = pieces.get(prefixed.as_str()) {
                                        matched = Some((end_c, id));
                                        break;
                                    }
                                }
                                if let Some(&id) = pieces.get(sub) {
                                    matched = Some((end_c, id));
                                    break;
                                }
                            }
                            if let Some((next_pos, id)) = matched {
                                out.push(id);
                                pos = next_pos;
                            } else {
                                pos += 1;
                            }
                        }
                    }
                }
                out
            }
        }
    }
}

impl LoadedMultilingualModel {
    fn from_readers<RS: Read + Seek, RT: Read>(
        safetensors_reader: &mut RS,
        safetensors_len: u64,
        tokenizer_reader: RT,
    ) -> Result<Self, String> {
        let (vocab_rows, embeddings) =
            parse_safetensors_embeddings_reader(safetensors_reader, safetensors_len)?;
        let encoder = parse_hf_subword_encoder_reader(tokenizer_reader)?;
        if encoder.max_non_special_in_bounds(vocab_rows) == 0 {
            return Err(crate::i18n_error::with_detail(
                "ORDIS_MODEL_CORRUPTED",
                "tokenizer vocab does not overlap embedding rows",
            ));
        }
        Ok(Self {
            vocab_rows,
            embeddings,
            encoder,
        })
    }

    pub fn from_paths(st_path: &Path, tok_path: &Path) -> Result<Self, String> {
        if is_symlink_path(st_path) || is_symlink_path(tok_path) {
            return Err(crate::i18n_error::with_detail(
                "ORDIS_MODEL_IO_FAILED",
                "model files must not be symlinks",
            ));
        }
        let st_meta = std::fs::metadata(st_path)
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_MODEL_IO_FAILED", e))?;
        let tok_meta = std::fs::metadata(tok_path)
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_MODEL_IO_FAILED", e))?;
        if st_meta.len().saturating_add(tok_meta.len()) > MAX_MODEL_DOWNLOAD_BYTES {
            return Err(crate::i18n_error::code("ORDIS_MODEL_TOO_LARGE"));
        }
        if tok_meta.len() == 0 || tok_meta.len() > MAX_TOKENIZER_JSON_BYTES as u64 {
            return Err(crate::i18n_error::with_detail(
                "ORDIS_MODEL_CORRUPTED",
                "invalid tokenizer json size",
            ));
        }
        let st_file = std::fs::File::open(st_path)
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_MODEL_IO_FAILED", e))?;
        let tok_file = std::fs::File::open(tok_path)
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_MODEL_IO_FAILED", e))?;
        let mut st_reader = BufReader::with_capacity(64 * 1024, st_file);
        let tok_reader = BufReader::with_capacity(64 * 1024, tok_file);
        Self::from_readers(&mut st_reader, st_meta.len(), tok_reader)
    }

    #[cfg(test)]
    pub fn from_bytes(safetensors_bytes: &[u8], tokenizer_bytes: &[u8]) -> Result<Self, String> {
        let mut st_cursor = std::io::Cursor::new(safetensors_bytes);
        let tok_cursor = std::io::Cursor::new(tokenizer_bytes);
        Self::from_readers(&mut st_cursor, safetensors_bytes.len() as u64, tok_cursor)
    }

    pub fn encode(&self, text: &str) -> Vec<f32> {
        let trimmed = text.trim();
        if trimmed.is_empty() {
            return vec![0.0_f32; LOCAL_EMBED_DIM];
        }
        let ids = self.encoder.encode_ids(trimmed);
        let mut sum = [0.0_f64; LOCAL_EMBED_DIM];
        let mut count = 0usize;
        for id in ids {
            let row_idx = id as usize;
            if row_idx >= self.vocab_rows || self.encoder.is_special(id) {
                continue;
            }
            self.embeddings.accumulate_row(row_idx, &mut sum);
            count += 1;
        }
        if count == 0 {
            return vec![0.0_f32; LOCAL_EMBED_DIM];
        }
        let inv = 1.0 / (count as f64);
        let mut out: Vec<f32> = sum.iter().map(|&v| (v * inv) as f32).collect();
        normalize_slice(&mut out);
        out
    }
}

struct ConceptCluster {
    id: &'static str,
    terms: &'static [&'static str],
}

const CONCEPT_CLUSTERS: &[ConceptCluster] = &[
    ConceptCluster {
        id: "wf_relic",
        terms: &[
            "核桃", "遗物", "虚空遗物", "裂隙", "开核桃", "砸核桃", "光辉", "精炼", "古纪",
            "前纪", "中纪", "后纪", "安魂", "relic", "relics", "fissure", "fissures", "radiant",
            "intact", "lith", "meso", "neo", "axi", "requiem", "void trace", "void traces",
        ],
    },
    ConceptCluster {
        id: "wf_platinum",
        terms: &[
            "白金", "氪金", "攒钱", "赚钱", "搬砖", "收益", "利润", "差价", "倒卖", "赚白金",
            "platinum", "plat", "pt", "profit", "profits", "earn", "money", "currency", "rich",
            "budget", "wealth",
        ],
    },
    ConceptCluster {
        id: "wf_trading",
        terms: &[
            "交易", "市场", "挂单", "出货", "摆摊", "买单", "卖单", "成交", "报价", "行情",
            "估价", "涨价", "降价", "压价", "甩卖", "售出", "收购", "卖货", "买卖", "集市",
            "trade", "trades", "trading", "trader", "market", "wfm", "listing", "listings",
            "sell", "selling", "sold", "buy", "buying", "bought", "price", "pricing", "order",
            "orders", "undercut", "flip", "flipping",
        ],
    },
    ConceptCluster {
        id: "wf_riven",
        terms: &[
            "紫卡", "裂罅", "裂隙卡", "洗卡", "洗紫卡", "极品", "词条", "负词条", "负伤",
            "倾向", "倾角", "紫卡倾角", "riven", "rivens", "reroll", "roll", "rolls", "godroll",
            "disposition", "unveil", "veiled", "unveiled", "stat", "stats", "negative",
        ],
    },
    ConceptCluster {
        id: "wf_steel_path",
        terms: &[
            "钢铁", "钢铁之路", "高波", "持久", "联结", "钢铁精华", "侍僧", "追随者", "小黑",
            "无尽", "steel path", "sp", "acolyte", "acolytes", "steel essence", "endurance",
            "level cap", "levelcap", "high level", "conjunction",
        ],
    },
    ConceptCluster {
        id: "wf_arbitration",
        terms: &[
            "仲裁", "生息精华", "无人机", "仲裁者", "适配", "翻滚防护", "镀层", "arbitration",
            "arbitrations", "arbi", "arbis", "vitus", "vitus essence", "galvanized",
            "rolling guard", "adaptation",
        ],
    },
    ConceptCluster {
        id: "wf_foundry",
        terms: &[
            "铸造", "铸造厂", "蓝图", "部件", "制作", "打造", "成品", "组装", "建造",
            "foundry", "craft", "crafting", "crafted", "blueprint", "blueprints", "bp",
            "component", "components", "parts", "claim",
        ],
    },
    ConceptCluster {
        id: "wf_forma",
        terms: &[
            "福马", "极化", "槽位", "极性", "暗影福马", "光环福马", "姿态福马", "全能福马",
            "forma", "formas", "polarize", "polarity", "umbra forma", "aura forma", "stance forma",
            "omni forma",
        ],
    },
    ConceptCluster {
        id: "wf_mastery",
        terms: &[
            "段位", "水经验", "经验", "升级", "满级", "刷经验", "圣殿", "精英圣殿", "塞防",
            "经验加成", "传奇段", "mastery", "mr", "mastery rank", "xp", "affinity", "leveling",
            "sanctuary", "eso", "hydron", "helene", "fodder",
        ],
    },
    ConceptCluster {
        id: "wf_eidolon",
        terms: &[
            "三傻", "夜灵", "平原", "希图斯", "兆力使", "巨力使", "水力使", "捕捉", "抓三傻",
            "增幅器", "昼夜", "eidolon", "eidolons", "tridolon", "teralyst", "gantulyst",
            "hydrolyst", "cetus", "plains", "amp", "amps", "lure", "lures",
        ],
    },
    ConceptCluster {
        id: "wf_endo",
        terms: &[
            "内融", "内融核心", "升满", "满级卡", "塑像", "阿耶檀", "星星", "竞技场", "塞德娜",
            "endo", "ayatan", "sculpture", "sculptures", "rathuum", "arena", "max rank",
        ],
    },
    ConceptCluster {
        id: "wf_build",
        terms: &[
            "配卡", "构筑", "装配", "配置", "搭配", "毕业配卡", "方案", "极化方案", "配装",
            "mod", "mods", "build", "builds", "loadout", "loadouts", "modding", "setup",
            "config", "configuration", "synergy",
        ],
    },
    ConceptCluster {
        id: "wf_crit",
        terms: &[
            "暴击", "暴率", "暴伤", "红暴", "橙暴", "黄暴", "双暴", "暴击率", "暴击伤害",
            "致命一击", "crit", "critical", "cc", "cd", "crit chance", "crit damage", "red crit",
            "orange crit",
        ],
    },
    ConceptCluster {
        id: "wf_status",
        terms: &[
            "触发", "触发率", "异常", "异常状态", "叠层", "异况", "异况超量", "挂异常",
            "status", "sc", "status chance", "proc", "procs", "primer", "priming",
            "condition overload",
        ],
    },
    ConceptCluster {
        id: "wf_slash_viral",
        terms: &[
            "切割", "病毒", "流血", "切毒", "病毒切", "猎人切", "猎人战备", "slash", "viral",
            "bleed", "hunter munitions",
        ],
    },
    ConceptCluster {
        id: "wf_armor_strip",
        terms: &[
            "腐蚀", "剥甲", "护甲", "减甲", "全剥", "破甲", "绿石", "corrosive", "armor",
            "armour", "armor strip", "strip", "stripping", "full strip", "corrosive projection",
        ],
    },
    ConceptCluster {
        id: "wf_elements",
        terms: &[
            "火焰", "冰冻", "毒素", "电击", "辐射", "磁力", "爆炸", "毒气", "冲击", "穿刺",
            "heat", "cold", "toxin", "electricity", "electric", "radiation", "magnetic", "blast",
            "gas", "impact", "puncture", "elemental",
        ],
    },
    ConceptCluster {
        id: "wf_damage",
        terms: &[
            "伤害", "输出", "秒伤", "多重", "多重射击", "攻速", "射速", "装填", "弹匣",
            "爆头", "弱点", "damage", "dps", "multishot", "ms", "fire rate", "attack speed",
            "reload", "magazine", "headshot", "weakpoint",
        ],
    },
    ConceptCluster {
        id: "wf_kuva_lich",
        terms: &[
            "赤毒", "玄骸", "赤毒玄骸", "奴仆", "密语", "安魂卡", "灭骸", "灭骸之刃",
            "赤毒武器", "幻纹", "融合", "kuva", "lich", "liches", "thrall", "murmur", "parazon",
            "ephemera", "valence",
        ],
    },
    ConceptCluster {
        id: "wf_tenet",
        terms: &[
            "信条", "姐妹", "帕尔沃斯", "猎犬", "格拉努", "虚空颗粒", "信条武器", "tenet",
            "sister", "sisters", "parvos", "granum", "hound", "holokey", "holokeys",
        ],
    },
    ConceptCluster {
        id: "wf_incarnon",
        terms: &[
            "灵化", "灵化之源", "灵化武器", "灵化进化", "灵化槽", "托里德", "伯斯顿", "拉特昂",
            "斯特朗", "陶瓷匕首", "双尾", "incarnon", "incarnons", "genesis", "evolution",
            "torid", "burston", "latron", "strun", "laetum", "phenmor", "felarx", "praedos",
            "dual toxocyst",
        ],
    },
    ConceptCluster {
        id: "wf_archon",
        terms: &[
            "执刑官", "源力石", "碎片", "红石", "蓝石", "黄石", "紫石", "橙石", "绿石",
            "陶融", "执刑官猎杀", "archon", "archons", "shard", "shards", "tauforged", "crimson",
            "azure", "amber", "violet", "topaz", "emerald", "hunt",
        ],
    },
    ConceptCluster {
        id: "wf_baro",
        terms: &[
            "奸商", "虚空商人", "杜卡德", "杜卡德金币", "铜垃圾", "银垃圾", "金垃圾", "棱晶",
            "亡魂", "破坏者", "baro", "kiteer", "ducat", "ducats", "primed", "prisma", "wraith",
            "vandal", "prime junk",
        ],
    },
    ConceptCluster {
        id: "wf_aya",
        terms: &[
            "阿耶", "阿耶精华", "皇家阿耶", "瓦奇娅", "重生", "圣装重生", "入库", "出库",
            "绝版", "aya", "regal aya", "varzia", "resurgence", "prime resurgence", "vaulted",
            "unvaulted", "vault",
        ],
    },
    ConceptCluster {
        id: "wf_focus",
        terms: &[
            "专精", "晶体", "专精晶体", "专精学校", "泽努里克", "乌奈鲁", "马杜莱", "瓦扎林",
            "纳拉蒙", "指挥官技能", "focus", "lens", "zenurik", "madurai", "unairu", "vazarin",
            "naramon", "operator", "drifter", "school",
        ],
    },
    ConceptCluster {
        id: "wf_frames",
        terms: &[
            "战甲", "圣装战甲", "主玩", "常用战甲", "肉甲", "核弹甲", "辅助甲", "跑图甲",
            "隐身甲", "摸尸甲", "warframe", "warframes", "frame", "frames", "main", "main frame",
            "tank", "nuke", "support", "stealth", "loot frame",
        ],
    },
    ConceptCluster {
        id: "wf_primary",
        terms: &[
            "主武器", "步枪", "霰弹枪", "狙击枪", "弓箭", "射线枪", "发射器", "primary",
            "rifle", "shotgun", "sniper", "bow", "beam", "launcher", "aoe", "weapon", "weapons",
            "武器",
        ],
    },
    ConceptCluster {
        id: "wf_secondary",
        terms: &[
            "副武器", "手枪", "双枪", "副手", "secondary", "pistol", "sidearm", "akimbo",
            "kitgun", "epitaph", "nukor", "ocucor",
        ],
    },
    ConceptCluster {
        id: "wf_melee",
        terms: &[
            "近战", "近战武器", "战刃", "重击", "连击", "震地", "滑砍", "近战赋能", "melee",
            "sword", "glaive", "heavy attack", "combo", "slam", "influence", "zaw",
        ],
    },
    ConceptCluster {
        id: "wf_companions",
        terms: &[
            "同伴", "守护", "笑猫", "柴犬", "库狛", "库娃", "狐狸", "鹦鹉螺", "搬运者",
            "吸取", "羁绊", "companion", "companions", "sentinel", "kavat", "smeeta", "panzer",
            "vulpaphyla", "kubrow", "nautilus", "carrier", "bond", "vacuum", "fetch",
        ],
    },
    ConceptCluster {
        id: "wf_arcanes",
        terms: &[
            "赋能", "赋能槽", "赋能分解", "融赋能", "满级赋能", "充沛", "熔火", "复仇者",
            "arcane", "arcanes", "energize", "avenger", "molt", "augmented", "dissolution",
            "vosfor", "merciless", "deadhead", "dexterity",
        ],
    },
    ConceptCluster {
        id: "wf_helminth",
        terms: &[
            "大嘴", "赫尔敏斯", "移植", "移植技能", "喂甲", "咆哮", "暗影", "滋养", "吞噬",
            "护盾掠夺", "helminth", "subsume", "subsumed", "nourish", "roar", "eclipse", "gloom",
            "pillage", "terrify", "thermal sunder",
        ],
    },
    ConceptCluster {
        id: "wf_duviri",
        terms: &[
            "双衍王镜", "双衍", "无尽回廊", "回廊", "苦栓", "绝灵骥", "王令", "漂泊者",
            "duviri", "circuit", "decree", "decrees", "pathos", "clamp", "clamps", "kullervo",
            "orowyrm",
        ],
    },
    ConceptCluster {
        id: "wf_zariman",
        terms: &[
            "扎里曼", "羽化之穹", "虚空洪流", "虚空覆涌", "虚空决战", "羽毛", "虚空翎羽",
            "zariman", "holdfasts", "cascade", "flood", "armageddon", "plume", "plumes", "angel",
            "angels",
        ],
    },
    ConceptCluster {
        id: "wf_sanctum",
        terms: &[
            "圣所", "解剖圣所", "科维兽", "衰退室", "深层科研", "精英深层科研", "科研", "魔典",
            "喃喃者", "sanctum", "cavia", "netracell", "netracells", "deep archimedea", "eda",
            "grimoire", "albrecht",
        ],
    },
    ConceptCluster {
        id: "wf_open_worlds",
        terms: &[
            "开放世界", "地球平原", "金星平原", "火卫二", "魔胎之境", "福尔图娜", "殁世幽都",
            "赏金", "挖矿", "钓鱼", "保育", "声望", "open world", "fortuna", "orb vallis",
            "deimos", "cambion drift", "necralisk", "bounty", "bounties", "mining", "fishing",
            "conservation", "standing",
        ],
    },
    ConceptCluster {
        id: "wf_railjack",
        terms: &[
            "九重天", "航道星舰", "星舰", "舰员", "船员", "内源之力", "虚空风暴", "舰炮",
            "railjack", "rj", "plexus", "intrinsics", "crew", "void storm",
        ],
    },
    ConceptCluster {
        id: "wf_necramech",
        terms: &[
            "机甲", "殁世机甲", "虚空锐将", "骨寡妇", "隔离库", "necramech", "voidrig",
            "bonewidow", "isolation vault", "iso vault",
        ],
    },
    ConceptCluster {
        id: "wf_syndicates",
        terms: &[
            "集团", "集团声望", "集团卡", "集团武器", "集团徽章", "钢铁防线", "佩兰", "红衣",
            "新世间", "syndicate", "syndicates", "augment", "augments", "medallion", "medallions",
        ],
    },
    ConceptCluster {
        id: "wf_sortie_nw",
        terms: &[
            "突击", "每日突击", "警报", "入侵", "噩梦", "电波", "午夜电波", "夜间电波",
            "sortie", "sorties", "alert", "alerts", "invasion", "invasions", "nightmare",
            "nightwave", "nw",
        ],
    },
    ConceptCluster {
        id: "wf_farming",
        terms: &[
            "刷材料", "刷资源", "刷钱", "刷星币", "星币", "指数", "指数之场", "利润收割者",
            "蜘蛛", "电池", "氩结晶", "塑钢", "神经传感器", "生物质", "永冻晶矿", "掉落加成",
            "资源加成", "farm", "farming", "resource", "resources", "credits", "index",
            "profit taker", "orokin cell", "argon", "cryotic", "booster",
        ],
    },
    ConceptCluster {
        id: "wf_missions",
        terms: &[
            "生存", "防御", "捕获", "歼灭", "间谍", "拦截", "中断", "挖掘", "刺杀", "破坏",
            "移动防御", "叛逃", "镜像防御", "炼金", "survival", "defense", "capture",
            "exterminate", "spy", "interception", "disruption", "excavation", "assassination",
            "sabotage", "mobile defense", "mirror defense", "alchemy",
        ],
    },
    ConceptCluster {
        id: "wf_sustain",
        terms: &[
            "生存能力", "扛伤", "减伤", "盾闸", "护盾保险", "回蓝", "续航", "回血", "治疗",
            "隐身", "无敌", "控场", "survivability", "tanky", "shield gate", "shield gating",
            "energy economy", "sustain", "healing", "crowd control", "invulnerability",
        ],
    },
    ConceptCluster {
        id: "wf_speedrun",
        terms: &[
            "速刷", "效率", "跑图", "移速", "冲刺", "瞬移", "极速", "挂机", "解放双手",
            "省事", "懒人", "speedrun", "fast", "efficient", "efficiency", "mobility", "speed",
            "afk", "lazy", "comfy", "chill",
        ],
    },
    ConceptCluster {
        id: "wf_squad",
        terms: &[
            "单刷", "独狼", "组队", "野队", "车队", "招募", "氏族", "道场", "配合", "solo",
            "squad", "pub", "public", "premade", "clan", "dojo", "team", "coop", "carry",
        ],
    },
    ConceptCluster {
        id: "wf_meta",
        terms: &[
            "终局", "毕业", "高难", "后期", "强度", "排名", "梯度", "推荐", "endgame", "meta",
            "tier", "tier list", "top", "best", "strong", "strongest", "overpowered",
        ],
    },
    ConceptCluster {
        id: "wf_progression",
        terms: &[
            "新手", "萌新", "开荒", "推图", "星图", "主线", "系列任务", "剧情", "进阶",
            "攻略", "路线", "优先级", "newbie", "beginner", "new player", "star chart", "quest",
            "quests", "story", "progression", "guide", "roadmap", "priority",
        ],
    },
    ConceptCluster {
        id: "wf_inventory",
        terms: &[
            "库存", "仓库", "收藏", "全图鉴", "图鉴", "缺失", "拥有", "价值", "估值", "资产",
            "inventory", "collection", "owned", "missing", "unowned", "checklist", "tracker",
            "portfolio", "net worth", "valuation",
        ],
    },
    ConceptCluster {
        id: "wf_goals",
        terms: &[
            "目标", "计划", "待办", "清单", "准备", "打算", "想要", "刷取目标", "追踪", "备忘",
            "goal", "goals", "plan", "planning", "todo", "target", "aiming",
        ],
    },
    ConceptCluster {
        id: "wf_preferences",
        terms: &[
            "偏好", "习惯", "喜欢", "讨厌", "不喜欢", "风格", "口癖", "称呼", "语气", "语言",
            "简洁", "详细", "preference", "prefer", "favorite", "favourite", "like", "dislike",
            "hate", "style", "tone", "concise", "detailed", "habit", "habits",
        ],
    },
    ConceptCluster {
        id: "wf_notifications",
        terms: &[
            "提醒", "通知", "弹窗", "播报", "忽略", "屏蔽", "静音", "语音", "音效", "声音",
            "notify", "notification", "reminder", "dismiss", "mute", "voice", "tts", "sound",
            "audio",
        ],
    },
    ConceptCluster {
        id: "wf_settings",
        terms: &[
            "设置", "主题", "界面", "悬浮窗", "快捷键", "代理", "网络", "同步", "更新", "备份",
            "导出", "诊断", "settings", "theme", "overlay", "hud", "hotkey", "proxy", "network",
            "sync", "update", "backup", "export", "diagnostics",
        ],
    },
    ConceptCluster {
        id: "wf_pricing",
        terms: &[
            "定价", "调价", "最低价", "均价", "中位数", "成交量", "流动性", "热度", "波动",
            "趋势", "囤货", "抛售", "低买高卖", "strategy", "median", "average", "volume",
            "liquidity", "trend", "hoard", "dump", "margin", "spread",
        ],
    },
    ConceptCluster {
        id: "wf_popular_frames_a",
        terms: &[
            "毒妈", "萨琳", "高斯", "伏特", "电男", "圣剑", "齐天大圣", "猴子", "亡灵",
            "摸尸", "奶妈", "龙甲", "犀牛", "牛甲", "冰男", "火鸡", "saryn", "gauss", "volt",
            "excalibur", "wukong", "nekros", "trinity", "chroma", "rhino", "frost", "ember",
        ],
    },
    ConceptCluster {
        id: "wf_popular_frames_b",
        terms: &[
            "音妈", "魅影", "蝶妹", "鸟姐", "猫甲", "玻璃", "司书", "小丑", "磁妹", "蛆甲",
            "狼姐", "女枪", "花妈", "大姐头", "octavia", "mirage", "titania", "zephyr", "khora",
            "gara", "dante", "nova", "mag", "nidus", "xaku", "voruna", "revenant", "mesa", "wisp",
            "protea", "sevagoth", "jade",
        ],
    },
    ConceptCluster {
        id: "wf_popular_weapons",
        terms: &[
            "沙皇", "绝路", "格拉姆", "关刀", "病变", "守望者", "努寇", "墓指", "捕月", "雷霆",
            "冥河", "丧钟", "狂鲨", "螺钉", "zarr", "rubico", "gram", "guandao", "lesion",
            "vectis", "catchmoon", "fulmin", "nataruk", "glaive prime", "kronen", "nikana",
            "arca plasmor", "bramma",
        ],
    },
    ConceptCluster {
        id: "wf_1999",
        terms: &[
            "1999", "霍瓦尼亚", "科腐", "科腐者", "科技细胞", "原型战甲", "亚瑟", "摩托车",
            "hollvania", "hex", "coda", "technocyte", "protoframe", "arthur", "atomicycle",
            "temporal archimedea", "eta",
        ],
    },
    ConceptCluster {
        id: "wf_fashion",
        terms: &[
            "外观", "配色", "暖暖", "皮肤", "披饰", "护甲套", "装饰", "飞船装饰", "轨道飞行器",
            "捕获模式", "fashion", "fashionframe", "cosmetic", "skin", "syandana", "attachment",
            "orbiter", "captura", "color",
        ],
    },
    ConceptCluster {
        id: "wf_riven_market",
        terms: &[
            "紫卡估价", "紫卡交易", "紫卡价格", "紫卡市场", "极品紫卡", "胚子", "废卡",
            "紫卡槽", "riven price", "riven market", "trash riven", "unrolled", "riven slot",
            "riven slots",
        ],
    },
    ConceptCluster {
        id: "wf_radshare",
        terms: &[
            "四光", "4光", "四精", "光辉车", "单开", "刷核桃", "遗物掉落", "掉落表", "稀有",
            "银件", "金件", "铜件", "radshare", "rad", "stagger", "drop table", "rare",
            "uncommon", "common", "prime part", "prime set",
        ],
    },
    ConceptCluster {
        id: "wf_prime_parts",
        terms: &[
            "圣装", "整套", "全套", "机体", "头部神经光元", "系统", "枪管", "枪机", "枪托",
            "剑刃", "握柄", "prime", "set", "chassis", "neuroptics", "systems", "barrel",
            "receiver", "stock", "blade", "handle",
        ],
    },
    ConceptCluster {
        id: "wf_factions",
        terms: &[
            "歧视卡", "派系伤害", "克隆尼", "科普斯", "感染者", "奥罗金", "堕落者", "灵煞",
            "grineer", "corpus", "infested", "orokin", "corrupted", "sentient", "bane", "faction",
            "smite", "expel", "cleanse",
        ],
    },
    ConceptCluster {
        id: "wf_abilities",
        terms: &[
            "蓝量", "能量", "持续", "施法速度", "技能", "技能流", "核弹", "地图炮", "energy",
            "duration", "strength", "range", "casting speed", "ability", "abilities", "caster",
        ],
    },
    ConceptCluster {
        id: "wf_health_shields",
        terms: &[
            "生命", "血量", "护盾", "过载护盾", "超宏防护", "血牛", "暗影三件套", "health",
            "hp", "shield", "shields", "overshield", "overguard", "umbra", "vitality",
            "redirection",
        ],
    },
    ConceptCluster {
        id: "wf_trade_rules",
        terms: &[
            "交易次数", "交易税", "每日上限", "跨平台", "跨服", "双重验证", "trade limit",
            "daily trades", "trade tax", "crossplay", "cross save", "cross trade", "2fa",
        ],
    },
    ConceptCluster {
        id: "wf_ordis",
        terms: &[
            "奥迪斯", "指挥官", "陪伴", "聊天", "记忆", "好感", "故障", "航海日志", "回忆",
            "上次", "之前", "历史", "ordis", "chat", "memory", "memories", "glitch", "ship log",
            "history", "recall", "remember", "session",
        ],
    },
    ConceptCluster {
        id: "life_study_exams",
        terms: &[
            "学习", "学业", "考试", "期末", "期末考", "期中考", "期中", "挂科", "补考", "及格",
            "成绩", "分数", "绩点", "考研", "考公", "论文", "毕业论文", "答辩", "作业", "复习",
            "刷题", "课程", "上课", "早八", "学校", "大学", "导师", "课题", "实验", "四六级",
            "study", "studying", "studies", "exam", "exams", "final exam", "finals", "midterm",
            "grade", "grades", "gpa", "homework", "assignment", "thesis", "paper", "lecture",
            "school", "college", "university", "semester", "failed exam",
        ],
    },
    ConceptCluster {
        id: "life_work_fatigue",
        terms: &[
            "工作", "上班", "加班", "熬夜加班", "下班", "通勤", "职场", "老板", "领导", "同事",
            "项目", "周报", "开会", "会议", "出差", "打工", "疲惫", "心累", "好累", "太累",
            "累死", "精疲力竭", "过劳", "内卷", "辞职", "面试", "找工作", "实习", "工位",
            "work", "working", "job", "overtime", "office", "boss", "manager", "colleague",
            "meeting", "meetings", "deadline", "ddl", "tired", "exhausted", "burnout", "fatigue",
            "weary", "career", "interview", "intern",
        ],
    },
    ConceptCluster {
        id: "life_sleep_rest",
        terms: &[
            "睡觉", "睡眠", "失眠", "睡不着", "熬夜", "通宵", "早起", "起床", "好困", "犯困",
            "打瞌睡", "午睡", "小憩", "休息", "放松", "躺平", "周末", "放假", "假期", "晚安",
            "早安", "做梦", "噩梦", "补觉", "sleep", "sleeping", "sleepy", "insomnia", "awake",
            "stay up", "all-nighter", "nap", "rest", "resting", "relax", "bed", "bedtime",
            "goodnight", "dream", "nightmare", "vacation", "holiday", "weekend",
        ],
    },
    ConceptCluster {
        id: "life_mood_stress",
        terms: &[
            "心情", "情绪", "难过", "伤心", "沮丧", "低落", "郁闷", "烦躁", "心烦", "崩溃",
            "破防", "委屈", "孤独", "寂寞", "焦虑", "紧张", "迷茫", "压力", "压力大", "压力好大",
            "不开心", "心情差", "心情很差", "糟糕", "倒霉", "叹气", "安慰", "倾诉", "苦恼",
            "mood", "emotion", "sad", "sadness", "upset", "depressed", "gloomy", "anxious",
            "anxiety", "stress", "stressed", "overwhelmed", "lonely", "frustrated", "unhappy",
            "bad mood", "crying", "comfort",
        ],
    },
    ConceptCluster {
        id: "life_mood_joy",
        terms: &[
            "开心", "高兴", "快乐", "兴奋", "激动", "幸福", "太棒了", "好耶", "欧气", "顺利",
            "庆祝", "好运", "惊喜", "期待", "愉快", "治愈", "happy", "happiness", "joy",
            "joyful", "glad", "excited", "thrilled", "awesome", "great day", "lucky",
            "celebrate", "cheerful", "delighted",
        ],
    },
    ConceptCluster {
        id: "life_pets_family",
        terms: &[
            "宠物", "猫咪", "小猫", "猫猫", "喵星人", "撸猫", "铲屎", "小狗", "狗狗", "汪星人",
            "遛狗", "毛孩子", "仓鼠", "养猫", "养狗", "家人", "父母", "爸妈", "妈妈", "爸爸",
            "朋友", "室友", "舍友", "对象", "男朋友", "女朋友", "聚餐", "回家", "团聚",
            "cat", "cats", "kitten", "kitty", "dog", "dogs", "puppy", "pet", "pets", "family",
            "parents", "mom", "dad", "friend", "friends", "roommate", "partner",
        ],
    },
    ConceptCluster {
        id: "life_music_videos",
        terms: &[
            "音乐", "听歌", "歌曲", "歌单", "单曲循环", "歌手", "乐队", "演唱会", "耳机",
            "纯音乐", "白噪音", "视频", "看视频", "电影", "看电影", "追剧", "番剧", "动漫",
            "动画", "播客", "网易云", "music", "song", "songs", "playlist", "album", "artist",
            "band", "concert", "listen", "listening", "headphones", "video", "videos", "movie",
            "movies", "film", "anime", "series", "podcast",
        ],
    },
];

pub fn fnv1a32(text: &str, seed: u32) -> u32 {
    let mut hash = seed;
    for code in text.encode_utf16() {
        hash ^= u32::from(code & 0xff);
        hash = hash.wrapping_mul(FNV32_PRIME);
        if code > 0xff {
            hash ^= u32::from((code >> 8) & 0xff);
            hash = hash.wrapping_mul(FNV32_PRIME);
        }
    }
    hash
}

fn add_signed_hash_feature(vec: &mut [f32; LOCAL_EMBED_DIM], feature: &str, weight: f32) {
    let h1 = fnv1a32(feature, FNV32_OFFSET_BASIS_A);
    let h2 = fnv1a32(feature, FNV32_OFFSET_BASIS_B);
    let bucket1 = (h1 as usize) % LOCAL_EMBED_DIM;
    let sign1 = if (h2 & 1) == 0 { 1.0 } else { -1.0 };
    vec[bucket1] += sign1 * weight;

    let bucket2 = ((h2 >> 1) as usize) % LOCAL_EMBED_DIM;
    let sign2 = if (h1 & 1) == 0 { 1.0 } else { -1.0 };
    vec[bucket2] += sign2 * weight * 0.5;
}

fn is_cjk(ch: char) -> bool {
    matches!(
        ch as u32,
        0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF | 0x3040..=0x30FF | 0xAC00..=0xD7AF
    )
}

fn stem_ascii_word(word: &str) -> &str {
    if word.len() <= 3 {
        return word;
    }
    for suffix in [
        "ation", "tions", "ments", "ings", "ness", "ing", "ied", "ies", "ion", "ers", "est", "ed",
        "es", "ly", "er",
    ] {
        if word.len() > suffix.len() + 2 {
            if let Some(stem) = word.strip_suffix(suffix) {
                return stem;
            }
        }
    }
    if word.len() > 3 && word.ends_with('s') && !word.ends_with("ss") {
        return &word[..word.len() - 1];
    }
    word
}

fn extract_ascii_tokens(lower: &str) -> Vec<&str> {
    let mut tokens = Vec::new();
    let bytes = lower.as_bytes();
    let mut start: Option<usize> = None;
    for (i, &b) in bytes.iter().enumerate() {
        let is_word = b.is_ascii_alphanumeric() || b == b'\'';
        if is_word {
            if start.is_none() {
                start = Some(i);
            }
        } else if let Some(s) = start.take() {
            let tok = lower[s..i].trim_matches('\'');
            if !tok.is_empty() {
                tokens.push(tok);
            }
        }
    }
    if let Some(s) = start {
        let tok = lower[s..].trim_matches('\'');
        if !tok.is_empty() {
            tokens.push(tok);
        }
    }
    tokens
}

fn contains_ascii_phrase(lower: &str, phrase: &str) -> bool {
    let bytes = lower.as_bytes();
    let p_len = phrase.len();
    if p_len == 0 || p_len > bytes.len() {
        return false;
    }
    let mut offset = 0usize;
    while let Some(pos) = lower[offset..].find(phrase) {
        let abs = offset + pos;
        let left_ok = abs == 0 || !bytes[abs - 1].is_ascii_alphanumeric();
        let right_idx = abs + p_len;
        let right_ok = right_idx == bytes.len() || !bytes[right_idx].is_ascii_alphanumeric();
        if left_ok && right_ok {
            return true;
        }
        offset = abs + 1;
    }
    false
}

fn normalize_slice(slice: &mut [f32]) -> bool {
    let mut sum_sq = 0.0_f64;
    for &v in slice.iter() {
        if !v.is_finite() {
            return false;
        }
        let fv = f64::from(v);
        sum_sq += fv * fv;
    }
    let norm = sum_sq.sqrt();
    if !norm.is_finite() || norm <= 1e-12 {
        return false;
    }
    for v in slice.iter_mut() {
        *v = (f64::from(*v) / norm) as f32;
    }
    true
}

pub fn embed_hybrid_v2(text: &str) -> Vec<f32> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return vec![0.0_f32; LOCAL_EMBED_DIM];
    }

    let mut raw = [0.0_f32; LOCAL_EMBED_DIM];
    let lower = trimmed.to_lowercase();
    let ascii_tokens = extract_ascii_tokens(&lower);
    let mut token_set: HashMap<&str, usize> = HashMap::new();
    let mut stem_set: HashMap<&str, usize> = HashMap::new();

    for &tok in &ascii_tokens {
        *token_set.entry(tok).or_insert(0) += 1;
        let stem = stem_ascii_word(tok);
        *stem_set.entry(stem).or_insert(0) += 1;
    }

    for cluster in CONCEPT_CLUSTERS {
        let mut hits = 0u32;
        for &term in cluster.terms {
            let matched = if term.is_ascii() {
                if term.contains(' ') {
                    contains_ascii_phrase(&lower, term)
                } else {
                    let term_stem = stem_ascii_word(term);
                    token_set.contains_key(term)
                        || (term.len() >= 4 && stem_set.contains_key(term_stem))
                }
            } else {
                lower.contains(term)
            };
            if matched {
                hits += 1;
            }
        }
        if hits > 0 {
            let weight = 3.4 + (hits.saturating_sub(1).min(4) as f32) * 0.45;
            add_signed_hash_feature(&mut raw, &format!("concept:{}:a", cluster.id), weight);
            add_signed_hash_feature(&mut raw, &format!("concept:{}:b", cluster.id), weight * 0.85);
            add_signed_hash_feature(&mut raw, &format!("concept:{}:c", cluster.id), weight * 0.70);
        }
    }

    for (&tok, &count) in &token_set {
        if tok.len() < 2 {
            continue;
        }
        let tf = 1.0 + (count.saturating_sub(1).min(3) as f32) * 0.25;
        let stem = stem_ascii_word(tok);
        add_signed_hash_feature(&mut raw, &format!("w:{stem}"), 1.1 * tf);

        if stem.len() >= 4 && stem.len() <= 16 {
            let padded = format!("^{stem}$");
            let bytes = padded.as_bytes();
            for win in bytes.windows(3) {
                if let Ok(tri) = std::str::from_utf8(win) {
                    add_signed_hash_feature(&mut raw, &format!("tri:{tri}"), 0.28);
                }
            }
        }
    }

    let mut cjk_run: Vec<char> = Vec::new();
    let flush_cjk = |run: &mut Vec<char>, vec: &mut [f32; LOCAL_EMBED_DIM]| {
        if run.is_empty() {
            return;
        }
        for &ch in run.iter() {
            add_signed_hash_feature(vec, &format!("c1:{ch}"), 0.45);
        }
        for pair in run.windows(2) {
            add_signed_hash_feature(vec, &format!("c2:{}{}", pair[0], pair[1]), 1.05);
        }
        run.clear();
    };

    for ch in lower.chars() {
        if is_cjk(ch) {
            cjk_run.push(ch);
        } else {
            flush_cjk(&mut cjk_run, &mut raw);
        }
    }
    flush_cjk(&mut cjk_run, &mut raw);

    let mut out = raw.to_vec();
    normalize_slice(&mut out);
    out
}

pub fn embed_local_text_with_model(text: &str) -> (&'static str, Vec<f32>) {
    #[cfg(test)]
    if let Some(model) = TEST_THREAD_MODEL.with(|cell| cell.borrow().clone()) {
        return (MULTILINGUAL_MODEL_ID, model.encode(text));
    }
    if let Some(model) = loaded_model_cell()
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
    {
        return (MULTILINGUAL_MODEL_ID, model.encode(text));
    }
    if MODEL_PRESENCE.load(Ordering::Acquire) == MODEL_PRESENCE_ABSENT {
        return (LOCAL_EMBED_MODEL_ID, embed_hybrid_v2(text));
    }
    ensure_autoloaded(None);
    if let Some(model) = loaded_model_cell()
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
    {
        return (MULTILINGUAL_MODEL_ID, model.encode(text));
    }
    (LOCAL_EMBED_MODEL_ID, embed_hybrid_v2(text))
}

pub fn embed_local_text(text: &str) -> Vec<f32> {
    embed_local_text_with_model(text).1
}

pub fn encode_f32_le(v: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(v.len() * 4);
    for &x in v {
        out.extend_from_slice(&x.to_le_bytes());
    }
    out
}

pub fn decode_f32_le(bytes: &[u8]) -> Vec<f32> {
    let count = bytes.len() / 4;
    let mut out = Vec::with_capacity(count);
    for chunk in bytes.chunks_exact(4) {
        out.push(f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]));
    }
    out
}

pub fn l2_norm(v: &[f32]) -> f32 {
    let sum_sq: f64 = v.iter().map(|&x| f64::from(x) * f64::from(x)).sum();
    (sum_sq.sqrt()) as f32
}

pub fn cosine_similarity(a: &[f32], b: &[f32]) -> f32 {
    if a.is_empty() || a.len() != b.len() {
        return 0.0;
    }
    let mut dot = 0.0_f64;
    let mut norm_a = 0.0_f64;
    let mut norm_b = 0.0_f64;
    for (&x, &y) in a.iter().zip(b.iter()) {
        let fx = f64::from(x);
        let fy = f64::from(y);
        dot += fx * fy;
        norm_a += fx * fx;
        norm_b += fy * fy;
    }
    let denom = norm_a.sqrt() * norm_b.sqrt();
    if denom <= 1e-12 || !denom.is_finite() {
        return 0.0;
    }
    let sim = (dot / denom).clamp(-1.0, 1.0);
    if sim.is_finite() {
        sim as f32
    } else {
        0.0
    }
}

pub fn rrf_fuse(lexical_rank: Option<usize>, vector_rank: Option<usize>, k: f32) -> f32 {
    let safe_k = if k.is_finite() && k > 0.0 { k } else { 60.0 };
    let mut score = 0.0_f32;
    if let Some(rank) = lexical_rank {
        score += 1.0 / (safe_k + (rank as f32) + 1.0);
    }
    if let Some(rank) = vector_rank {
        score += 1.0 / (safe_k + (rank as f32) + 1.0);
    }
    score
}

fn is_disallowed_remote_ip(ip: IpAddr) -> bool {
    crate::assistant_proxy::net_guard::is_disallowed_remote_ip(ip, false)
}

fn is_tun_fake_ipv4(ip: IpAddr) -> bool {
    crate::assistant_proxy::net_guard::is_tun_fake_ipv4(ip)
}

fn is_ipv6_ula(ip: IpAddr) -> bool {
    crate::assistant_proxy::net_guard::is_ipv6_ula(ip)
}

#[cfg(test)]
fn validate_resolved_ips(ips: &[IpAddr]) -> Result<(), String> {
    if ips.is_empty() {
        return Err(crate::i18n_error::code("ORDIS_MODEL_URL_INVALID"));
    }
    let has_tun_fake_v4 = ips.iter().copied().any(is_tun_fake_ipv4);
    let mut checked_any = false;
    for &ip in ips {
        if has_tun_fake_v4 && is_ipv6_ula(ip) {
            continue;
        }
        checked_any = true;
        if is_disallowed_remote_ip(ip) {
            return Err(crate::i18n_error::code("ORDIS_MODEL_URL_INVALID"));
        }
    }
    if !checked_any {
        return Err(crate::i18n_error::code("ORDIS_MODEL_URL_INVALID"));
    }
    Ok(())
}

fn validate_and_filter_resolved_addrs(addrs: Vec<SocketAddr>) -> Result<Vec<SocketAddr>, String> {
    if addrs.is_empty() {
        return Err(crate::i18n_error::code("ORDIS_MODEL_URL_INVALID"));
    }
    let has_tun_fake_v4 = addrs.iter().any(|addr| is_tun_fake_ipv4(addr.ip()));
    let mut filtered = Vec::with_capacity(addrs.len());
    for addr in addrs {
        if has_tun_fake_v4 && is_ipv6_ula(addr.ip()) {
            continue;
        }
        if is_disallowed_remote_ip(addr.ip()) {
            return Err(crate::i18n_error::code("ORDIS_MODEL_URL_INVALID"));
        }
        filtered.push(addr);
    }
    if filtered.is_empty() {
        return Err(crate::i18n_error::code("ORDIS_MODEL_URL_INVALID"));
    }
    Ok(filtered)
}

#[derive(Debug)]
struct PinnedDnsError(String);

impl std::fmt::Display for PinnedDnsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for PinnedDnsError {}

type ModelDnsLookupFn = dyn Fn(&str) -> std::io::Result<Vec<SocketAddr>> + Send + Sync;

struct PinnedModelDnsResolver {
    lookup: Arc<ModelDnsLookupFn>,
    exempt_proxy_hosts: Arc<HashSet<String>>,
}

impl PinnedModelDnsResolver {
    fn system(exempt_proxy_hosts: HashSet<String>) -> Self {
        Self {
            lookup: Arc::new(|host| {
                (host, 0u16)
                    .to_socket_addrs()
                    .map(|iter| iter.collect::<Vec<_>>())
            }),
            exempt_proxy_hosts: Arc::new(exempt_proxy_hosts),
        }
    }

    #[cfg(test)]
    fn with_lookup<F>(f: F, exempt_proxy_hosts: HashSet<String>) -> Self
    where
        F: Fn(&str) -> std::io::Result<Vec<SocketAddr>> + Send + Sync + 'static,
    {
        Self {
            lookup: Arc::new(f),
            exempt_proxy_hosts: Arc::new(exempt_proxy_hosts),
        }
    }
}

impl reqwest::dns::Resolve for PinnedModelDnsResolver {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let host = name.as_str().to_string();
        let normalized = host
            .trim_matches(['[', ']'])
            .trim_end_matches('.')
            .to_ascii_lowercase();
        let is_exempt_proxy = self.exempt_proxy_hosts.contains(&normalized);
        let lookup = Arc::clone(&self.lookup);
        Box::pin(async move {
            if !is_exempt_proxy
                && (normalized.is_empty()
                    || normalized == "localhost"
                    || normalized.ends_with(".localhost")
                    || normalized.ends_with(".local"))
            {
                return Err(Box::new(PinnedDnsError(crate::i18n_error::code(
                    "ORDIS_MODEL_URL_INVALID",
                ))) as Box<dyn std::error::Error + Send + Sync>);
            }
            let lookup_host = host.clone();
            let resolved = tauri::async_runtime::spawn_blocking(move || lookup(&lookup_host))
                .await
                .map_err(|_| {
                    Box::new(PinnedDnsError(crate::i18n_error::code(
                        "ORDIS_MODEL_DOWNLOAD_FAILED",
                    ))) as Box<dyn std::error::Error + Send + Sync>
                })?
                .map_err(|e| {
                    Box::new(PinnedDnsError(crate::i18n_error::with_detail(
                        "ORDIS_MODEL_DOWNLOAD_FAILED",
                        e,
                    ))) as Box<dyn std::error::Error + Send + Sync>
                })?;
            let validated = if is_exempt_proxy {
                if resolved.is_empty() {
                    return Err(Box::new(PinnedDnsError(crate::i18n_error::with_detail(
                        "ORDIS_MODEL_DOWNLOAD_FAILED",
                        "proxy host resolved to no addresses",
                    ))) as Box<dyn std::error::Error + Send + Sync>);
                }
                for addr in &resolved {
                    if !crate::assistant_proxy::net_guard::is_allowed_proxy_ip(addr.ip(), true) {
                        return Err(Box::new(PinnedDnsError(crate::i18n_error::code(
                            "ORDIS_MODEL_URL_INVALID",
                        ))) as Box<dyn std::error::Error + Send + Sync>);
                    }
                }
                resolved
            } else {
                validate_and_filter_resolved_addrs(resolved).map_err(|msg| {
                    Box::new(PinnedDnsError(msg)) as Box<dyn std::error::Error + Send + Sync>
                })?
            };
            let addrs: reqwest::dns::Addrs = Box::new(validated.into_iter());
            Ok(addrs)
        })
    }
}

fn validate_download_url_syntax(
    parsed: &reqwest::Url,
    allow_query: bool,
) -> Result<String, String> {
    if parsed.scheme() != "https"
        || !matches!(parsed.port(), None | Some(443))
        || parsed.host_str().is_none_or(str::is_empty)
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.fragment().is_some()
        || (!allow_query && parsed.query().is_some())
    {
        return Err(crate::i18n_error::code("ORDIS_MODEL_URL_INVALID"));
    }
    let host_lower = parsed.host_str().unwrap_or_default().to_ascii_lowercase();
    let trimmed_host = host_lower.trim_matches(['[', ']']).trim_end_matches('.');
    if trimmed_host.is_empty()
        || trimmed_host == "localhost"
        || crate::assistant_proxy::net_guard::is_always_blocked_hostname(trimmed_host)
        || crate::assistant_proxy::net_guard::is_wildcard_ip_rebind_hostname(trimmed_host)
        || crate::assistant_proxy::net_guard::is_private_lan_hostname(trimmed_host)
    {
        return Err(crate::i18n_error::code("ORDIS_MODEL_URL_INVALID"));
    }
    if let Ok(ip) = trimmed_host.parse::<IpAddr>() {
        if is_disallowed_remote_ip(ip) || crate::assistant_proxy::net_guard::is_tun_fake_ipv4(ip) {
            return Err(crate::i18n_error::code("ORDIS_MODEL_URL_INVALID"));
        }
    }
    Ok(trimmed_host.to_string())
}

#[cfg(test)]
fn validate_download_url_with_lookup<F>(
    parsed: &reqwest::Url,
    allow_query: bool,
    lookup: F,
) -> Result<(), String>
where
    F: FnOnce(&str, u16) -> std::io::Result<Vec<IpAddr>>,
{
    let host = validate_download_url_syntax(parsed, allow_query)?;
    if host.parse::<IpAddr>().is_ok() {
        return Ok(());
    }
    let port = parsed.port_or_known_default().unwrap_or(443);
    let ips = lookup(&host, port).map_err(|_| crate::i18n_error::code("ORDIS_MODEL_URL_INVALID"))?;
    validate_resolved_ips(&ips)
}

#[cfg(test)]
fn validate_redirect_hop_with<F>(
    previous_hops: usize,
    next_url: &reqwest::Url,
    lookup: F,
) -> Result<(), String>
where
    F: FnOnce(&str, u16) -> std::io::Result<Vec<IpAddr>>,
{
    if previous_hops >= MAX_MODEL_DOWNLOAD_REDIRECTS {
        return Err(crate::i18n_error::code("ORDIS_MODEL_URL_INVALID"));
    }
    validate_download_url_with_lookup(next_url, true, lookup)
}

fn build_model_download_client_from_plan_with_flag(
    plan: &crate::assistant_proxy::ResolvedProxyPlan,
) -> Result<(reqwest::blocking::Client, bool), String> {
    let exempt_proxy_hosts = crate::assistant_proxy::collect_plan_proxy_hosts(plan);
    let uses_proxy = plan.http.is_some() || plan.https.is_some() || plan.all.is_some();
    let redirect_policy = reqwest::redirect::Policy::custom(move |attempt| {
        if attempt.previous().len() < MAX_MODEL_DOWNLOAD_REDIRECTS {
            if let Ok(host) = validate_download_url_syntax(attempt.url(), true) {
                if !uses_proxy
                    || crate::assistant_proxy::net_guard::preflight_check_proxied_target(
                        &host,
                        attempt.url().port_or_known_default().unwrap_or(443),
                        false,
                    )
                    .is_ok()
                {
                    return attempt.follow();
                }
            }
        }
        attempt.error("blocked redirect target")
    });
    let mut builder = reqwest::blocking::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(600))
        .redirect(redirect_policy)
        .dns_resolver(Arc::new(PinnedModelDnsResolver::system(exempt_proxy_hosts)));

    let make_no_proxy = || {
        let raw = plan
            .no_proxy
            .clone()
            .unwrap_or_else(|| crate::assistant_proxy::build_windows_no_proxy_string(None, None));
        reqwest::NoProxy::from_string(&raw)
    };
    let mut applied_proxy = false;
    if let Some(ref http_url) = plan.http {
        let proxy = reqwest::Proxy::http(http_url).map_err(|e| {
            crate::i18n_error::with_detail(
                "ORDIS_MODEL_DOWNLOAD_FAILED",
                crate::assistant_proxy::redact::redact_reqwest_error(&e),
            )
        })?;
        builder = builder.proxy(proxy.no_proxy(make_no_proxy()));
        applied_proxy = true;
    }
    if let Some(ref https_url) = plan.https {
        let proxy = reqwest::Proxy::https(https_url).map_err(|e| {
            crate::i18n_error::with_detail(
                "ORDIS_MODEL_DOWNLOAD_FAILED",
                crate::assistant_proxy::redact::redact_reqwest_error(&e),
            )
        })?;
        builder = builder.proxy(proxy.no_proxy(make_no_proxy()));
        applied_proxy = true;
    }
    if let Some(ref all_url) = plan.all {
        let proxy = reqwest::Proxy::all(all_url).map_err(|e| {
            crate::i18n_error::with_detail(
                "ORDIS_MODEL_DOWNLOAD_FAILED",
                crate::assistant_proxy::redact::redact_reqwest_error(&e),
            )
        })?;
        builder = builder.proxy(proxy.no_proxy(make_no_proxy()));
        applied_proxy = true;
    }
    if !applied_proxy {
        builder = builder.proxy(reqwest::Proxy::custom(|_| None::<reqwest::Url>));
    }

    let client = builder.build().map_err(|e| {
        crate::i18n_error::with_detail(
            "ORDIS_MODEL_DOWNLOAD_FAILED",
            crate::assistant_proxy::redact::redact_reqwest_error(&e),
        )
    })?;
    Ok((client, applied_proxy))
}

#[cfg(test)]
fn build_model_download_client_from_plan(
    plan: &crate::assistant_proxy::ResolvedProxyPlan,
) -> Result<reqwest::blocking::Client, String> {
    build_model_download_client_from_plan_with_flag(plan).map(|(client, _)| client)
}

#[cfg(test)]
fn build_model_download_client() -> Result<reqwest::blocking::Client, String> {
    build_model_download_client_with_flag().map(|(client, _)| client)
}

fn build_model_download_client_with_flag() -> Result<(reqwest::blocking::Client, bool), String> {
    let (_sig, plan) = crate::assistant_proxy::resolve_system_auto_proxy_plan();
    build_model_download_client_from_plan_with_flag(&plan)
}

fn verify_sha256_hex(actual_hex: &str, expected_hex: &str, artifact: &str) -> Result<(), String> {
    if actual_hex.eq_ignore_ascii_case(expected_hex) {
        Ok(())
    } else {
        Err(crate::i18n_error::with_detail(
            "ORDIS_MODEL_CORRUPTED",
            format!("{artifact} sha256 checksum mismatch"),
        ))
    }
}

fn backup_path_for(path: &Path) -> PathBuf {
    let mut os = path.as_os_str().to_os_string();
    os.push(".bak");
    PathBuf::from(os)
}

fn swap_model_files_with<F>(
    tok_part: &Path,
    st_part: &Path,
    tok_final: &Path,
    st_final: &Path,
    mut rename_fn: F,
) -> Result<(), String>
where
    F: FnMut(&Path, &Path) -> std::io::Result<()>,
{
    let tok_bak = backup_path_for(tok_final);
    let st_bak = backup_path_for(st_final);
    if is_symlink_path(tok_part)
        || is_symlink_path(st_part)
        || is_symlink_path(tok_final)
        || is_symlink_path(st_final)
        || is_symlink_path(&tok_bak)
        || is_symlink_path(&st_bak)
    {
        let _ = std::fs::remove_file(tok_part);
        let _ = std::fs::remove_file(st_part);
        return Err(crate::i18n_error::with_detail(
            "ORDIS_MODEL_IO_FAILED",
            "target model file is a symlink",
        ));
    }

    let _ = std::fs::remove_file(&tok_bak);
    let _ = std::fs::remove_file(&st_bak);

    let had_tok = tok_final.exists();
    let had_st = st_final.exists();

    if had_tok {
        if let Err(e) = rename_fn(tok_final, &tok_bak) {
            let _ = std::fs::remove_file(tok_part);
            let _ = std::fs::remove_file(st_part);
            return Err(crate::i18n_error::with_detail("ORDIS_MODEL_IO_FAILED", e));
        }
    }
    if had_st {
        if let Err(e) = rename_fn(st_final, &st_bak) {
            if had_tok {
                let _ = rename_fn(&tok_bak, tok_final);
            }
            let _ = std::fs::remove_file(tok_part);
            let _ = std::fs::remove_file(st_part);
            return Err(crate::i18n_error::with_detail("ORDIS_MODEL_IO_FAILED", e));
        }
    }

    if let Err(e) = rename_fn(tok_part, tok_final) {
        if had_tok {
            let _ = rename_fn(&tok_bak, tok_final);
        }
        if had_st {
            let _ = rename_fn(&st_bak, st_final);
        }
        let _ = std::fs::remove_file(tok_part);
        let _ = std::fs::remove_file(st_part);
        return Err(crate::i18n_error::with_detail("ORDIS_MODEL_IO_FAILED", e));
    }

    if let Err(e) = rename_fn(st_part, st_final) {
        let _ = std::fs::remove_file(tok_final);
        if had_tok {
            let _ = rename_fn(&tok_bak, tok_final);
        }
        if had_st {
            let _ = rename_fn(&st_bak, st_final);
        }
        let _ = std::fs::remove_file(tok_part);
        let _ = std::fs::remove_file(st_part);
        return Err(crate::i18n_error::with_detail("ORDIS_MODEL_IO_FAILED", e));
    }

    if had_tok {
        let _ = std::fs::remove_file(&tok_bak);
    }
    if had_st {
        let _ = std::fs::remove_file(&st_bak);
    }
    Ok(())
}

fn swap_model_files(
    tok_part: &Path,
    st_part: &Path,
    tok_final: &Path,
    st_final: &Path,
) -> Result<(), String> {
    swap_model_files_with(tok_part, st_part, tok_final, st_final, |from, to| {
        std::fs::rename(from, to)
    })
}

pub fn resolve_model_download_base_url(
    mirror: Option<&str>,
    custom_base_url: Option<&str>,
) -> Result<String, String> {
    if let Some(custom) = custom_base_url.map(str::trim).filter(|s| !s.is_empty()) {
        if custom.len() > 2048 {
            return Err(crate::i18n_error::code("ORDIS_MODEL_URL_INVALID"));
        }
        let parsed = reqwest::Url::parse(custom)
            .map_err(|_| crate::i18n_error::code("ORDIS_MODEL_URL_INVALID"))?;
        validate_download_url_syntax(&parsed, false)?;
        return Ok(parsed.as_str().trim_end_matches('/').to_owned());
    }

    let mirror_id = mirror
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("hf_mirror");
    MODEL_MIRROR_MANIFEST
        .iter()
        .find(|entry| entry.id.eq_ignore_ascii_case(mirror_id))
        .map(|entry| entry.resolve_base_url.to_owned())
        .ok_or_else(|| crate::i18n_error::code("ORDIS_MODEL_MIRROR_INVALID"))
}

pub fn current_multilingual_status(app_data_dir: Option<&Path>) -> MultilingualModelStatus {
    ensure_autoloaded(app_data_dir);
    let model_dir = resolve_model_dir(app_data_dir);
    let is_loaded = loaded_model_cell()
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .is_some();
    let disk_bytes = model_dir.as_deref().and_then(installed_files_size);
    let downloading = DOWNLOADING.load(Ordering::Acquire);
    let installed = is_loaded && disk_bytes.is_some();
    let total_bytes = if let Some(bytes) = disk_bytes {
        bytes
    } else if downloading {
        DOWNLOADED_BYTES.load(Ordering::Acquire)
    } else {
        0
    };
    let progress_pct = if downloading {
        PROGRESS_PCT.load(Ordering::Acquire).min(99)
    } else if installed {
        100
    } else {
        0
    };

    MultilingualModelStatus {
        installed,
        active_model_id: if is_loaded {
            MULTILINGUAL_MODEL_ID.to_owned()
        } else {
            LOCAL_EMBED_MODEL_ID.to_owned()
        },
        model_name: MODEL_NAME.to_owned(),
        dimensions: LOCAL_EMBED_DIM,
        total_bytes,
        downloading,
        progress_pct,
        error: read_last_error(),
    }
}

struct DownloadResetGuard;
impl Drop for DownloadResetGuard {
    fn drop(&mut self) {
        DOWNLOADING.store(false, Ordering::Release);
    }
}

const REEMBED_PENDING_FILE: &str = "ordis-embed-reembed-pending";
static REEMBED_RETRY_LOCK: Mutex<()> = Mutex::new(());

fn reembed_pending_marker_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join(REEMBED_PENDING_FILE)
}

fn mark_reembed_pending(app_data_dir: &Path) {
    let path = reembed_pending_marker_path(app_data_dir);
    let _ = std::fs::create_dir_all(app_data_dir);
    let _ = std::fs::write(&path, active_embed_model_id().as_bytes());
}

fn clear_reembed_pending(app_data_dir: &Path) {
    let path = reembed_pending_marker_path(app_data_dir);
    let _ = std::fs::remove_file(&path);
}

fn is_reembed_pending(app_data_dir: &Path) -> bool {
    reembed_pending_marker_path(app_data_dir).exists()
}

fn run_reembed_with_marker<F>(app_data_dir: &Path, reembed_fn: F) -> Result<(), String>
where
    F: FnOnce() -> Result<(), String>,
{
    let _retry_guard = REEMBED_RETRY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    mark_reembed_pending(app_data_dir);
    reembed_fn()?;
    clear_reembed_pending(app_data_dir);
    Ok(())
}

fn retry_pending_reembed_with<F>(app_data_dir: &Path, reembed_fn: F) -> bool
where
    F: FnOnce() -> Result<(), String>,
{
    let _retry_guard = REEMBED_RETRY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if !is_reembed_pending(app_data_dir) {
        return false;
    }
    if reembed_fn().is_ok() {
        clear_reembed_pending(app_data_dir);
        true
    } else {
        false
    }
}

#[allow(clippy::too_many_arguments)]
fn stream_url_to_part(
    client: &reqwest::blocking::Client,
    uses_proxy: bool,
    url: &str,
    part_path: &Path,
    cumulative_bytes: &mut u64,
    max_total_bytes: u64,
    pct_start: u8,
    pct_span: u8,
    fallback_expected_bytes: u64,
    expected_sha256: Option<&str>,
    artifact_name: &str,
) -> Result<(), String> {
    if is_symlink_path(part_path) {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_MODEL_IO_FAILED",
            "temporary download target is a symlink",
        ));
    }
    let parsed_url =
        reqwest::Url::parse(url).map_err(|_| crate::i18n_error::code("ORDIS_MODEL_URL_INVALID"))?;
    let host = validate_download_url_syntax(&parsed_url, false)?;
    if uses_proxy {
        crate::assistant_proxy::net_guard::preflight_check_proxied_target(
            &host,
            parsed_url.port_or_known_default().unwrap_or(443),
            false,
        )
        .map_err(|_| crate::i18n_error::code("ORDIS_MODEL_URL_INVALID"))?;
    }

    let mut resp = client.get(parsed_url).send().map_err(|e| {
        crate::i18n_error::with_detail(
            "ORDIS_MODEL_DOWNLOAD_FAILED",
            crate::assistant_proxy::redact::redact_reqwest_error(&e),
        )
    })?;
    if !resp.status().is_success() {
        return Err(crate::i18n_error::with_detail(
            "ORDIS_MODEL_DOWNLOAD_FAILED",
            format!("HTTP {}", resp.status().as_u16()),
        ));
    }
    let content_len = resp.content_length();
    if let Some(cl) = content_len {
        if cumulative_bytes.saturating_add(cl) > max_total_bytes {
            return Err(crate::i18n_error::code("ORDIS_MODEL_TOO_LARGE"));
        }
    }
    let expected_file_bytes = content_len
        .filter(|&n| n > 0)
        .unwrap_or(fallback_expected_bytes.max(1));

    let mut file = std::fs::File::create(part_path)
        .map_err(|e| crate::i18n_error::with_detail("ORDIS_MODEL_IO_FAILED", e))?;
    let mut buf = vec![0u8; 64 * 1024];
    let mut file_written = 0u64;
    let mut hasher = Sha256::new();

    loop {
        let n = match resp.read(&mut buf) {
            Ok(n) => n,
            Err(e) => {
                drop(file);
                let _ = std::fs::remove_file(part_path);
                return Err(crate::i18n_error::with_detail(
                    "ORDIS_MODEL_DOWNLOAD_FAILED",
                    crate::assistant_proxy::redact::redact_urls_and_secrets(&e.to_string()),
                ));
            }
        };
        if n == 0 {
            break;
        }
        file_written = file_written.saturating_add(n as u64);
        *cumulative_bytes = cumulative_bytes.saturating_add(n as u64);
        if *cumulative_bytes > max_total_bytes {
            drop(file);
            let _ = std::fs::remove_file(part_path);
            return Err(crate::i18n_error::code("ORDIS_MODEL_TOO_LARGE"));
        }
        if let Err(e) = file.write_all(&buf[..n]) {
            drop(file);
            let _ = std::fs::remove_file(part_path);
            return Err(crate::i18n_error::with_detail("ORDIS_MODEL_IO_FAILED", e));
        }
        hasher.update(&buf[..n]);
        DOWNLOADED_BYTES.store(*cumulative_bytes, Ordering::Release);
        let ratio = (file_written as f64 / expected_file_bytes as f64).clamp(0.0, 1.0);
        let pct = pct_start.saturating_add((ratio * f64::from(pct_span)).round() as u8);
        PROGRESS_PCT.store(pct.min(pct_start.saturating_add(pct_span)), Ordering::Release);
    }

    if file_written == 0 {
        drop(file);
        let _ = std::fs::remove_file(part_path);
        return Err(crate::i18n_error::with_detail(
            "ORDIS_MODEL_CORRUPTED",
            "downloaded empty model artifact",
        ));
    }
    if let Err(e) = file.sync_all() {
        drop(file);
        let _ = std::fs::remove_file(part_path);
        return Err(crate::i18n_error::with_detail("ORDIS_MODEL_IO_FAILED", e));
    }
    drop(file);

    if let Some(expected) = expected_sha256 {
        let actual_hex = format!("{:x}", hasher.finalize());
        if let Err(err) = verify_sha256_hex(&actual_hex, expected, artifact_name) {
            let _ = std::fs::remove_file(part_path);
            return Err(err);
        }
    }
    Ok(())
}

fn download_and_activate_blocking(
    app: &tauri::AppHandle,
    mirror: Option<&str>,
    custom_base_url: Option<&str>,
) -> Result<MultilingualModelStatus, String> {
    if DOWNLOADING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err(crate::i18n_error::code("ORDIS_MODEL_DOWNLOAD_IN_PROGRESS"));
    }
    let _reset = DownloadResetGuard;
    PROGRESS_PCT.store(1, Ordering::Release);
    DOWNLOADED_BYTES.store(0, Ordering::Release);
    set_last_error(None);

    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|_| crate::i18n_error::code("APP_DATA_DIR_UNAVAILABLE"))?;
    let model_dir = model_dir_for_app_data(&app_data_dir);
    {
        let mut root_guard = storage_root_cell()
            .write()
            .unwrap_or_else(|e| e.into_inner());
        *root_guard = Some(model_dir.clone());
    }

    let run_result = (|| -> Result<(), String> {
        let base_url = resolve_model_download_base_url(mirror, custom_base_url)?;
        if is_symlink_path(&model_dir) {
            return Err(crate::i18n_error::with_detail(
                "ORDIS_MODEL_IO_FAILED",
                "model directory must not be a symlink",
            ));
        }
        std::fs::create_dir_all(&model_dir)
            .map_err(|e| crate::i18n_error::with_detail("ORDIS_MODEL_IO_FAILED", e))?;

        let (client, uses_proxy) = build_model_download_client_with_flag()?;

        let tok_part = model_dir.join("tokenizer.json.part");
        let st_part = model_dir.join("model.safetensors.part");
        let tok_final = model_dir.join(MODEL_TOKENIZER_FILE);
        let st_final = model_dir.join(MODEL_SAFETENSORS_FILE);

        let mut cumulative = 0u64;
        let tok_url = format!("{base_url}/{MODEL_TOKENIZER_FILE}");
        let st_url = format!("{base_url}/{MODEL_SAFETENSORS_FILE}");

        if let Err(err) = stream_url_to_part(
            &client,
            uses_proxy,
            &tok_url,
            &tok_part,
            &mut cumulative,
            MAX_MODEL_DOWNLOAD_BYTES,
            1,
            9,
            16 * 1024 * 1024,
            Some(OFFICIAL_TOKENIZER_SHA256),
            MODEL_TOKENIZER_FILE,
        ) {
            let _ = std::fs::remove_file(&tok_part);
            let _ = std::fs::remove_file(&st_part);
            return Err(err);
        }

        if let Err(err) = stream_url_to_part(
            &client,
            uses_proxy,
            &st_url,
            &st_part,
            &mut cumulative,
            MAX_MODEL_DOWNLOAD_BYTES,
            10,
            82,
            512 * 1024 * 1024,
            Some(OFFICIAL_SAFETENSORS_SHA256),
            MODEL_SAFETENSORS_FILE,
        ) {
            let _ = std::fs::remove_file(&tok_part);
            let _ = std::fs::remove_file(&st_part);
            return Err(err);
        }

        PROGRESS_PCT.store(95, Ordering::Release);
        let loaded = match LoadedMultilingualModel::from_paths(&st_part, &tok_part) {
            Ok(m) => m,
            Err(err) => {
                let _ = std::fs::remove_file(&tok_part);
                let _ = std::fs::remove_file(&st_part);
                return Err(err);
            }
        };

        {
            let _load_guard = LOAD_MUTEX.lock().unwrap_or_else(|e| e.into_inner());
            swap_model_files(&tok_part, &st_part, &tok_final, &st_final)?;
            *loaded_model_cell()
                .write()
                .unwrap_or_else(|e| e.into_inner()) = Some(Arc::new(loaded));
            LAST_ERR_EPOCH_SECS.store(0, Ordering::Release);
            MODEL_PRESENCE.store(MODEL_PRESENCE_LOADED, Ordering::Release);
        }

        PROGRESS_PCT.store(98, Ordering::Release);
        run_reembed_with_marker(&app_data_dir, || {
            crate::assistant_sessions::reembed_all_local_records(app).map(|_| ())
        })?;
        PROGRESS_PCT.store(100, Ordering::Release);
        Ok(())
    })();

    if let Err(err) = run_result {
        set_last_error(Some(err.clone()));
        return Err(err);
    }

    drop(_reset);
    Ok(current_multilingual_status(Some(&app_data_dir)))
}

fn remove_model_blocking(app: &tauri::AppHandle) -> Result<MultilingualModelStatus, String> {
    if DOWNLOADING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err(crate::i18n_error::code("ORDIS_MODEL_DOWNLOAD_IN_PROGRESS"));
    }
    let _reset = DownloadResetGuard;
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|_| crate::i18n_error::code("APP_DATA_DIR_UNAVAILABLE"))?;
    let model_dir = model_dir_for_app_data(&app_data_dir);

    {
        let _load_guard = LOAD_MUTEX.lock().unwrap_or_else(|e| e.into_inner());
        if model_dir.exists() {
            if is_symlink_path(&model_dir) {
                return Err(crate::i18n_error::with_detail(
                    "ORDIS_MODEL_IO_FAILED",
                    "model directory must not be a symlink",
                ));
            }
            std::fs::remove_dir_all(&model_dir)
                .map_err(|e| crate::i18n_error::with_detail("ORDIS_MODEL_IO_FAILED", e))?;
        }
        *loaded_model_cell()
            .write()
            .unwrap_or_else(|e| e.into_inner()) = None;
        MODEL_PRESENCE.store(MODEL_PRESENCE_ABSENT, Ordering::Release);
        LAST_ERR_EPOCH_SECS.store(0, Ordering::Release);
        PROGRESS_PCT.store(0, Ordering::Release);
        DOWNLOADED_BYTES.store(0, Ordering::Release);
        set_last_error(None);
    }

    run_reembed_with_marker(&app_data_dir, || {
        crate::assistant_sessions::reembed_all_local_records(app).map(|_| ())
    })?;
    drop(_reset);
    Ok(current_multilingual_status(Some(&app_data_dir)))
}

#[tauri::command]
pub async fn ordis_multilingual_model_status(
    app: tauri::AppHandle,
) -> Result<MultilingualModelStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = app.path().app_data_dir().ok();
        if let Some(ref app_data_dir) = dir {
            if !DOWNLOADING.load(Ordering::Acquire) && is_reembed_pending(app_data_dir) {
                let _ = retry_pending_reembed_with(app_data_dir, || {
                    crate::assistant_sessions::reembed_all_local_records(&app).map(|_| ())
                });
            }
        }
        Ok(current_multilingual_status(dir.as_deref()))
    })
    .await
    .map_err(|_| crate::i18n_error::code("ORDIS_MODEL_TASK_FAILED"))?
}

#[tauri::command]
pub async fn ordis_multilingual_model_download(
    app: tauri::AppHandle,
    mirror: Option<String>,
    custom_base_url: Option<String>,
) -> Result<MultilingualModelStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        download_and_activate_blocking(&app, mirror.as_deref(), custom_base_url.as_deref())
    })
    .await
    .map_err(|_| crate::i18n_error::code("ORDIS_MODEL_TASK_FAILED"))?
}

#[tauri::command]
pub async fn ordis_multilingual_model_remove(
    app: tauri::AppHandle,
) -> Result<MultilingualModelStatus, String> {
    tauri::async_runtime::spawn_blocking(move || remove_model_blocking(&app))
        .await
        .map_err(|_| crate::i18n_error::code("ORDIS_MODEL_TASK_FAILED"))?
}

#[cfg(test)]
std::thread_local! {
    static TEST_THREAD_MODEL: std::cell::RefCell<Option<Arc<LoadedMultilingualModel>>> =
        const { std::cell::RefCell::new(None) };
}

#[cfg(test)]
static TEST_AUTOLOAD_LOCK: Mutex<()> = Mutex::new(());

#[cfg(test)]
pub(crate) fn install_test_neural_model_guard(
    safetensors_bytes: &[u8],
    tokenizer_bytes: &[u8],
) -> Result<TestNeuralModelGuard, String> {
    let loaded = LoadedMultilingualModel::from_bytes(safetensors_bytes, tokenizer_bytes)?;
    let prev = TEST_THREAD_MODEL.with(|cell| cell.borrow_mut().replace(Arc::new(loaded)));
    Ok(TestNeuralModelGuard { prev })
}

#[cfg(test)]
pub(crate) struct TestNeuralModelGuard {
    prev: Option<Arc<LoadedMultilingualModel>>,
}

#[cfg(test)]
impl Drop for TestNeuralModelGuard {
    fn drop(&mut self) {
        let prev = self.prev.take();
        TEST_THREAD_MODEL.with(|cell| {
            *cell.borrow_mut() = prev;
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build_synthetic_safetensors(dtype: &str, rows: &[[f32; LOCAL_EMBED_DIM]]) -> Vec<u8> {
        let mut raw_data = Vec::new();
        for row in rows {
            for &val in row {
                match dtype {
                    "F32" => raw_data.extend_from_slice(&val.to_le_bytes()),
                    "F16" => {
                        let bits = f32_to_f16_exact_simple(val);
                        raw_data.extend_from_slice(&bits.to_le_bytes());
                    }
                    _ => panic!("unsupported test dtype"),
                }
            }
        }
        let header = serde_json::json!({
            "__metadata__": { "format": "pt" },
            "embeddings": {
                "dtype": dtype,
                "shape": [rows.len(), LOCAL_EMBED_DIM],
                "data_offsets": [0, raw_data.len()],
            }
        });
        let header_bytes = serde_json::to_vec(&header).unwrap();
        let mut out = Vec::with_capacity(8 + header_bytes.len() + raw_data.len());
        out.extend_from_slice(&(header_bytes.len() as u64).to_le_bytes());
        out.extend_from_slice(&header_bytes);
        out.extend_from_slice(&raw_data);
        out
    }

    fn f32_to_f16_exact_simple(val: f32) -> u16 {
        if val == 0.0 {
            return if val.is_sign_negative() { 0x8000 } else { 0 };
        }
        let bits = val.to_bits();
        let sign = ((bits >> 16) & 0x8000) as u16;
        let exp32 = ((bits >> 23) & 0xff) as i32 - 127;
        let mant32 = bits & 0x007f_ffff;
        let exp16 = (exp32 + 15).clamp(1, 30) as u16;
        let mant16 = (mant32 >> 13) as u16;
        sign | (exp16 << 10) | mant16
    }

    #[test]
    fn embed_dim_norm_and_round_trip() {
        assert_eq!(LOCAL_EMBED_MODEL_ID, "local-hybrid-v2");
        assert!(CONCEPT_CLUSTERS.len() >= 70);

        let empty = embed_hybrid_v2("   ");
        assert_eq!(empty.len(), LOCAL_EMBED_DIM);
        assert_eq!(l2_norm(&empty), 0.0);

        let v = embed_hybrid_v2("Torid Incarnon steel path build");
        assert_eq!(v.len(), LOCAL_EMBED_DIM);
        assert!((l2_norm(&v) - 1.0).abs() < 1e-5);

        let encoded = encode_f32_le(&v);
        assert_eq!(encoded.len(), LOCAL_EMBED_DIM * 4);
        let decoded = decode_f32_le(&encoded);
        assert_eq!(decoded, v);
    }

    #[test]
    fn bilingual_warframe_and_companion_topics_achieve_strong_cosine_similarity() {
        let pairs = [
            ("核桃", "遗物"),
            ("核桃", "relic"),
            ("遗物", "void fissure radiant"),
            ("暴击配卡", "crit build"),
            ("我想攒钱卖货", "platinum trading profit"),
            ("洗紫卡极品词条", "reroll riven godroll stats"),
            ("钢铁生存剥甲", "steel path survival armor strip"),
            ("三傻夜灵赋能", "eidolon tridolon arcane"),
            ("大嘴移植滋养", "helminth subsume nourish"),
            ("奸商杜卡德金币", "baro kiteer ducats"),
            ("阿耶圣装重生", "aya prime resurgence"),
            ("期末考挂科了心情很差", "最近学业压力好大"),
            ("期末考挂科了心情很差", "stressed about final exams and grades"),
            ("今天加班好累想早点睡觉", "working overtime exhausted need sleep"),
            ("家里小猫今天特别粘人好开心", "happy playing with my cute kitten at home"),
            ("晚上听歌看电影放松一下", "listening to music playlist and watching movies"),
        ];

        for (a, b) in pairs {
            let va = embed_hybrid_v2(a);
            let vb = embed_hybrid_v2(b);
            let sim = cosine_similarity(&va, &vb);
            assert!(
                sim >= 0.35,
                "expected cosine({a:?}, {b:?}) >= 0.35, got {sim:.4}"
            );
        }

        let unrelated = cosine_similarity(
            &embed_hybrid_v2("三傻夜灵捕捉增幅器"),
            &embed_hybrid_v2("九重天航道星舰内源之力"),
        );
        assert!(
            unrelated < 0.25,
            "expected unrelated similarity < 0.25, got {unrelated:.4}"
        );

        let cross_domain_unrelated = cosine_similarity(
            &embed_hybrid_v2("期末考挂科了心情很差"),
            &embed_hybrid_v2("九重天航道星舰内源之力"),
        );
        assert!(
            cross_domain_unrelated < 0.25,
            "expected companion vs railjack < 0.25, got {cross_domain_unrelated:.4}"
        );
    }

    #[test]
    fn synthetic_safetensors_f32_f16_and_unigram_bpe_tokenizers_round_trip() {
        let mut row0 = [0.0_f32; LOCAL_EMBED_DIM];
        let mut row1 = [0.0_f32; LOCAL_EMBED_DIM];
        let mut row2 = [0.0_f32; LOCAL_EMBED_DIM];
        let mut row3 = [0.0_f32; LOCAL_EMBED_DIM];
        let mut row4 = [0.0_f32; LOCAL_EMBED_DIM];
        row0[0] = 99.0; // <unk> special - must be ignored in mean pooling
        row1[0] = 1.0; // ▁期末
        row1[1] = 0.5;
        row2[0] = 0.8; // 考
        row2[1] = 0.6;
        row3[0] = 0.9; // ▁学业
        row3[1] = 0.55;
        row4[10] = 1.0; // unrelated token ▁星舰

        let st_f16 = build_synthetic_safetensors("F16", &[row0, row1, row2, row3, row4]);
        let st_f32 = build_synthetic_safetensors("F32", &[row0, row1, row2, row3, row4]);

        let unigram_tok = serde_json::to_vec(&serde_json::json!({
            "added_tokens": [
                { "id": 0, "content": "<unk>", "special": true }
            ],
            "normalizer": { "type": "Lowercase" },
            "model": {
                "type": "Unigram",
                "unk_id": 0,
                "vocab": [
                    ["<unk>", 0.0],
                    ["\u{2581}期末", -1.0],
                    ["考", -1.2],
                    ["\u{2581}学业", -1.1],
                    ["\u{2581}星舰", -1.3]
                ]
            }
        }))
        .unwrap();

        let model_f16 = LoadedMultilingualModel::from_bytes(&st_f16, &unigram_tok).unwrap();
        let model_f32 = LoadedMultilingualModel::from_bytes(&st_f32, &unigram_tok).unwrap();

        let v_exam_f16 = model_f16.encode("期末考");
        let v_exam_f32 = model_f32.encode("期末考");
        assert_eq!(v_exam_f16.len(), LOCAL_EMBED_DIM);
        assert!((l2_norm(&v_exam_f16) - 1.0).abs() < 1e-5);
        assert!(cosine_similarity(&v_exam_f16, &v_exam_f32) > 0.999);
        // Ensure special <unk> row0[0]=99 did not pollute unknown trailing chars
        let v_with_unk = model_f32.encode("期末考🦖");
        assert!(cosine_similarity(&v_with_unk, &v_exam_f32) > 0.999);

        let v_study = model_f32.encode("学业");
        let v_ship = model_f32.encode("星舰");
        assert!(cosine_similarity(&v_exam_f32, &v_study) > 0.98);
        assert!(cosine_similarity(&v_exam_f32, &v_ship).abs() < 1e-5);

        // Verify greedy WordPiece / BPE tokenizer support too
        let wp_tok = serde_json::to_vec(&serde_json::json!({
            "added_tokens": [{ "id": 0, "content": "[UNK]", "special": true }],
            "normalizer": { "type": "Lowercase" },
            "model": {
                "type": "WordPiece",
                "unk_token": "[UNK]",
                "continuing_subword_prefix": "##",
                "vocab": {
                    "[UNK]": 0,
                    "study": 1,
                    "##ing": 2,
                    "exam": 3,
                    "railjack": 4
                }
            }
        }))
        .unwrap();
        let wp_model = LoadedMultilingualModel::from_bytes(&st_f32, &wp_tok).unwrap();
        let v_studying = wp_model.encode("Studying");
        let v_exam_en = wp_model.encode("exam");
        let v_rj = wp_model.encode("railjack");
        assert!(cosine_similarity(&v_studying, &v_exam_en) > 0.98);
        assert!(cosine_similarity(&v_studying, &v_rj).abs() < 1e-5);
    }

    #[test]
    fn resolve_download_url_validates_https_and_mirrors() {
        let hf_m = resolve_model_download_base_url(Some("hf_mirror"), None).unwrap();
        assert!(hf_m.starts_with("https://"));
        assert!(hf_m.contains("potion-multilingual-128M"));

        let hf = resolve_model_download_base_url(Some("huggingface"), None).unwrap();
        assert!(hf.starts_with("https://"));

        let custom = resolve_model_download_base_url(
            Some("hf_mirror"),
            Some("https://models.example.com/potion/"),
        )
        .unwrap();
        assert_eq!(custom, "https://models.example.com/potion");

        assert!(resolve_model_download_base_url(Some("unknown_mirror"), None).is_err());
        assert!(resolve_model_download_base_url(None, Some("http://insecure.example.com/m")).is_err());
        assert!(
            resolve_model_download_base_url(None, Some("https://user:pass@example.com/m")).is_err()
        );
        assert!(resolve_model_download_base_url(None, Some("https://localhost/m")).is_err());
        assert!(resolve_model_download_base_url(None, Some("https://sub.localhost/m")).is_err());
        assert!(resolve_model_download_base_url(None, Some("https://127.0.0.1/m")).is_err());
        assert!(resolve_model_download_base_url(None, Some("https://192.168.1.10/m")).is_err());
        assert!(resolve_model_download_base_url(None, Some("https://169.254.169.254/m")).is_err());
        assert!(resolve_model_download_base_url(None, Some("https://100.64.0.1/m")).is_err());
        assert!(resolve_model_download_base_url(None, Some("https://[fd00::1]/m")).is_err());
        assert!(resolve_model_download_base_url(None, Some("https://[::ffff:127.0.0.1]/m")).is_err());
    }

    #[test]
    fn dns_and_redirect_validation_blocks_ssrf_and_enforces_hop_limit() {
        let public_url = reqwest::Url::parse("https://cdn.example.com/model.safetensors?sig=ok").unwrap();
        assert!(validate_redirect_hop_with(0, &public_url, |_, _| {
            Ok(vec![IpAddr::V4(Ipv4Addr::new(93, 184, 216, 34))])
        })
        .is_ok());

        // Dual-stack TUN Fake-IP paired with IPv6 ULA stays allowed.
        assert!(validate_redirect_hop_with(1, &public_url, |_, _| {
            Ok(vec![
                IpAddr::V4(Ipv4Addr::new(198, 18, 0, 5)),
                IpAddr::V6("fd00::1".parse().unwrap()),
            ])
        })
        .is_ok());

        for blocked_ip in [
            IpAddr::V4(Ipv4Addr::new(127, 0, 0, 1)),
            IpAddr::V4(Ipv4Addr::new(10, 0, 0, 8)),
            IpAddr::V4(Ipv4Addr::new(172, 16, 0, 5)),
            IpAddr::V4(Ipv4Addr::new(192, 168, 1, 1)),
            IpAddr::V4(Ipv4Addr::new(169, 254, 169, 254)),
            IpAddr::V4(Ipv4Addr::new(100, 64, 0, 1)),
            IpAddr::V6("::1".parse().unwrap()),
            IpAddr::V6("fc00::1".parse().unwrap()),
            IpAddr::V6("fe80::1".parse().unwrap()),
            IpAddr::V6("::ffff:10.0.0.1".parse().unwrap()),
        ] {
            let err = validate_redirect_hop_with(0, &public_url, |_, _| Ok(vec![blocked_ip]))
                .unwrap_err();
            assert_eq!(err, crate::i18n_error::code("ORDIS_MODEL_URL_INVALID"));
        }

        // HTTP downgrade and >5 redirect hops must be rejected.
        let http_downgrade = reqwest::Url::parse("http://cdn.example.com/model.safetensors").unwrap();
        assert_eq!(
            validate_redirect_hop_with(0, &http_downgrade, |_, _| {
                Ok(vec![IpAddr::V4(Ipv4Addr::new(93, 184, 216, 34))])
            })
            .unwrap_err(),
            crate::i18n_error::code("ORDIS_MODEL_URL_INVALID")
        );
        assert_eq!(
            validate_redirect_hop_with(MAX_MODEL_DOWNLOAD_REDIRECTS, &public_url, |_, _| {
                Ok(vec![IpAddr::V4(Ipv4Addr::new(93, 184, 216, 34))])
            })
            .unwrap_err(),
            crate::i18n_error::code("ORDIS_MODEL_URL_INVALID")
        );

        assert!(build_model_download_client().is_ok());
    }

    #[test]
    fn sha256_verification_rejects_mismatched_digest() {
        let payload = b"official-model-bytes";
        let digest = format!("{:x}", Sha256::digest(payload));
        assert!(verify_sha256_hex(&digest, &digest, MODEL_TOKENIZER_FILE).is_ok());
        assert!(verify_sha256_hex(&digest.to_ascii_uppercase(), &digest, MODEL_TOKENIZER_FILE).is_ok());

        let err = verify_sha256_hex(&digest, OFFICIAL_TOKENIZER_SHA256, MODEL_TOKENIZER_FILE)
            .unwrap_err();
        assert!(err.starts_with("ERR::ORDIS_MODEL_CORRUPTED"));
    }

    #[test]
    fn swap_model_files_rolls_back_existing_pack_when_second_rename_fails() {
        let dir = std::env::temp_dir().join(format!(
            "tl-swap-rollback-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        std::fs::create_dir_all(&dir).unwrap();

        let tok_final = dir.join(MODEL_TOKENIZER_FILE);
        let st_final = dir.join(MODEL_SAFETENSORS_FILE);
        let tok_part = dir.join("tokenizer.json.part");
        let st_part = dir.join("model.safetensors.part");

        std::fs::write(&tok_final, b"old-working-tokenizer").unwrap();
        std::fs::write(&st_final, b"old-working-weights").unwrap();
        std::fs::write(&tok_part, b"new-tokenizer").unwrap();
        std::fs::write(&st_part, b"new-weights").unwrap();

        let err = swap_model_files_with(&tok_part, &st_part, &tok_final, &st_final, |from, to| {
            if from == st_part && to == st_final {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::PermissionDenied,
                    "simulated second rename failure",
                ));
            }
            std::fs::rename(from, to)
        })
        .unwrap_err();
        assert!(err.starts_with("ERR::ORDIS_MODEL_IO_FAILED"));

        assert_eq!(std::fs::read(&tok_final).unwrap(), b"old-working-tokenizer");
        assert_eq!(std::fs::read(&st_final).unwrap(), b"old-working-weights");
        assert!(!tok_part.exists());
        assert!(!st_part.exists());
        assert!(!backup_path_for(&tok_final).exists());
        assert!(!backup_path_for(&st_final).exists());

        // Fresh install failure on second rename must leave neither half-installed file nor parts.
        std::fs::remove_file(&tok_final).unwrap();
        std::fs::remove_file(&st_final).unwrap();
        std::fs::write(&tok_part, b"fresh-tokenizer").unwrap();
        std::fs::write(&st_part, b"fresh-weights").unwrap();

        let err2 = swap_model_files_with(&tok_part, &st_part, &tok_final, &st_final, |from, to| {
            if from == st_part && to == st_final {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::Other,
                    "simulated fresh install second rename failure",
                ));
            }
            std::fs::rename(from, to)
        })
        .unwrap_err();
        assert!(err2.starts_with("ERR::ORDIS_MODEL_IO_FAILED"));
        assert!(!tok_final.exists());
        assert!(!st_final.exists());
        assert!(!tok_part.exists());
        assert!(!st_part.exists());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn rrf_fuse_ranks_hybrid_above_single_signal() {
        let both = rrf_fuse(Some(1), Some(1), 60.0);
        let lex_only = rrf_fuse(Some(1), None, 60.0);
        let vec_only = rrf_fuse(None, Some(1), 60.0);
        let worse = rrf_fuse(Some(5), None, 60.0);
        let none = rrf_fuse(None, None, 60.0);

        assert!(both > lex_only);
        assert!((lex_only - vec_only).abs() < 1e-6);
        assert!(lex_only > worse);
        assert_eq!(none, 0.0);
    }

    #[test]
    fn lazy_autoload_loads_neural_pack_from_app_data_dir() {
        let _lock = TEST_AUTOLOAD_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let prev_root = storage_root_cell()
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        let prev_loaded = loaded_model_cell()
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .take();

        let prev_presence = MODEL_PRESENCE.load(Ordering::Acquire);
        let prev_err_epoch = LAST_ERR_EPOCH_SECS.load(Ordering::Acquire);

        let temp_app_data = std::env::temp_dir().join(format!(
            "tl-autoload-test-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        let model_dir = model_dir_for_app_data(&temp_app_data);
        std::fs::create_dir_all(&model_dir).unwrap();

        let mut r0 = [0.0_f32; LOCAL_EMBED_DIM];
        let mut r1 = [0.0_f32; LOCAL_EMBED_DIM];
        r0[0] = 1.0;
        r1[7] = 1.0;
        let st = build_synthetic_safetensors("F16", &[r0, r1]);
        let tok = serde_json::to_vec(&serde_json::json!({
            "model": {
                "type": "Unigram",
                "unk_id": 0,
                "vocab": [["<unk>", 0.0], ["\u{2581}ordis", -0.5]]
            }
        }))
        .unwrap();

        std::fs::write(model_dir.join(MODEL_SAFETENSORS_FILE), &st).unwrap();
        std::fs::write(model_dir.join(MODEL_TOKENIZER_FILE), &tok).unwrap();

        *storage_root_cell()
            .write()
            .unwrap_or_else(|e| e.into_inner()) = Some(model_dir.clone());
        LAST_ERR_EPOCH_SECS.store(0, Ordering::Release);
        MODEL_PRESENCE.store(MODEL_PRESENCE_UNKNOWN, Ordering::Release);
        set_last_error(None);

        let status = current_multilingual_status(Some(&temp_app_data));
        assert!(status.installed);
        assert_eq!(status.active_model_id, MULTILINGUAL_MODEL_ID);
        assert_eq!(status.model_name, MODEL_NAME);
        assert_eq!(status.dimensions, LOCAL_EMBED_DIM);
        assert_eq!(status.total_bytes, (st.len() + tok.len()) as u64);
        assert_eq!(status.progress_pct, 100);
        assert!(status.error.is_none());

        let vec = embed_local_text("ordis");
        assert!((vec[7] - 1.0).abs() < 1e-4);

        let _ = std::fs::remove_dir_all(&temp_app_data);
        *storage_root_cell()
            .write()
            .unwrap_or_else(|e| e.into_inner()) = prev_root;
        *loaded_model_cell()
            .write()
            .unwrap_or_else(|e| e.into_inner()) = prev_loaded;
        LAST_ERR_EPOCH_SECS.store(prev_err_epoch, Ordering::Release);
        MODEL_PRESENCE.store(prev_presence, Ordering::Release);
    }

    #[test]
    fn streaming_compact_storage_matches_full_buffer_for_f16_bf16_and_f32() {
        let mut r0 = [0.0_f32; LOCAL_EMBED_DIM];
        let mut r1 = [0.0_f32; LOCAL_EMBED_DIM];
        let mut r2 = [0.0_f32; LOCAL_EMBED_DIM];
        r0[0] = 42.0;
        for i in 0..LOCAL_EMBED_DIM {
            r1[i] = ((i as f32) * 0.03125 - 2.0) * 0.25;
            r2[i] = ((i as f32) * -0.015625 + 1.5) * 0.5;
        }

        let build_with_bf16_and_prefix = |dtype: &str, rows: &[[f32; LOCAL_EMBED_DIM]]| -> Vec<u8> {
            let prefix_tensor = vec![0xAAu8; 32];
            let mut raw_data = Vec::new();
            for row in rows {
                for &val in row {
                    match dtype {
                        "F32" => raw_data.extend_from_slice(&val.to_le_bytes()),
                        "F16" => raw_data.extend_from_slice(&f32_to_f16_exact_simple(val).to_le_bytes()),
                        "BF16" => {
                            let bits = (val.to_bits() >> 16) as u16;
                            raw_data.extend_from_slice(&bits.to_le_bytes());
                        }
                        _ => panic!("unsupported dtype"),
                    }
                }
            }
            let start = prefix_tensor.len();
            let end = start + raw_data.len();
            let header = serde_json::json!({
                "__metadata__": { "format": "pt" },
                "aux": {
                    "dtype": "F32",
                    "shape": [8],
                    "data_offsets": [0, start],
                },
                "embeddings": {
                    "dtype": dtype,
                    "shape": [rows.len(), LOCAL_EMBED_DIM],
                    "data_offsets": [start, end],
                }
            });
            let header_bytes = serde_json::to_vec(&header).unwrap();
            let mut out = Vec::with_capacity(8 + header_bytes.len() + end);
            out.extend_from_slice(&(header_bytes.len() as u64).to_le_bytes());
            out.extend_from_slice(&header_bytes);
            out.extend_from_slice(&prefix_tensor);
            out.extend_from_slice(&raw_data);
            out
        };

        let tok_bytes = serde_json::to_vec(&serde_json::json!({
            "added_tokens": [{ "id": 0, "content": "<unk>", "special": true }],
            "normalizer": {
                "type": "Sequence",
                "normalizers": [{ "type": "Lowercase" }]
            },
            "model": {
                "type": "Unigram",
                "unk_id": 0,
                "merges": ["ignored a", "ignored b"],
                "vocab": [
                    ["<unk>", 0.0],
                    ["\u{2581}tenno", -0.5],
                    ["\u{2581}ledger", -0.6]
                ]
            }
        }))
        .unwrap();

        let temp_dir = std::env::temp_dir().join(format!(
            "tl-stream-parity-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let tok_path = temp_dir.join(MODEL_TOKENIZER_FILE);
        std::fs::write(&tok_path, &tok_bytes).unwrap();

        for dtype in ["F16", "BF16", "F32"] {
            let st_bytes = build_with_bf16_and_prefix(dtype, &[r0, r1, r2]);
            let st_path = temp_dir.join(format!("model-{dtype}.safetensors"));
            std::fs::write(&st_path, &st_bytes).unwrap();

            let (full_rows, full_weights) = parse_safetensors_embeddings(&st_bytes).unwrap();
            assert_eq!(full_rows, 3);
            assert_eq!(full_weights.len(), 3 * LOCAL_EMBED_DIM);

            let from_file = LoadedMultilingualModel::from_paths(&st_path, &tok_path).unwrap();
            let from_mem = LoadedMultilingualModel::from_bytes(&st_bytes, &tok_bytes).unwrap();

            match (&from_file.embeddings, dtype) {
                (EmbeddingStorage::F16(v), "F16") => assert_eq!(v.len(), 3 * LOCAL_EMBED_DIM),
                (EmbeddingStorage::BF16(v), "BF16") => assert_eq!(v.len(), 3 * LOCAL_EMBED_DIM),
                (EmbeddingStorage::F32(v), "F32") => assert_eq!(v.len(), 3 * LOCAL_EMBED_DIM),
                _ => panic!("storage variant mismatch for {dtype}"),
            }

            let enc_file = from_file.encode("Tenno Ledger");
            let enc_mem = from_mem.encode("Tenno Ledger");
            assert_eq!(enc_file, enc_mem);
            assert_eq!(enc_file.len(), LOCAL_EMBED_DIM);

            let mut expected = [0.0_f64; LOCAL_EMBED_DIM];
            for col in 0..LOCAL_EMBED_DIM {
                expected[col] = (f64::from(full_weights[LOCAL_EMBED_DIM + col])
                    + f64::from(full_weights[2 * LOCAL_EMBED_DIM + col]))
                    * 0.5;
            }
            let mut expected_f32: Vec<f32> = expected.iter().map(|&v| v as f32).collect();
            normalize_slice(&mut expected_f32);
            assert_eq!(enc_file, expected_f32);
        }

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn absent_model_presence_cache_avoids_repeat_disk_stats() {
        let _lock = TEST_AUTOLOAD_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let prev_root = storage_root_cell()
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        let prev_loaded = loaded_model_cell()
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .take();
        let prev_presence = MODEL_PRESENCE.load(Ordering::Acquire);
        let prev_err_epoch = LAST_ERR_EPOCH_SECS.load(Ordering::Acquire);

        let empty_app_data = std::env::temp_dir().join(format!(
            "tl-absent-cache-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        std::fs::create_dir_all(&empty_app_data).unwrap();

        PRESENCE_STAT_CALLS.store(0, Ordering::SeqCst);
        init_model_storage(&empty_app_data);
        assert_eq!(MODEL_PRESENCE.load(Ordering::Acquire), MODEL_PRESENCE_ABSENT);
        let initial_stats = PRESENCE_STAT_CALLS.load(Ordering::SeqCst);
        assert_eq!(initial_stats, 1);

        for _ in 0..1000 {
            assert_eq!(active_embed_model_id(), LOCAL_EMBED_MODEL_ID);
            let vec = embed_local_text("relic platinum trade");
            assert_eq!(vec.len(), LOCAL_EMBED_DIM);
        }
        assert_eq!(PRESENCE_STAT_CALLS.load(Ordering::SeqCst), initial_stats);

        let _ = std::fs::remove_dir_all(&empty_app_data);
        *storage_root_cell()
            .write()
            .unwrap_or_else(|e| e.into_inner()) = prev_root;
        *loaded_model_cell()
            .write()
            .unwrap_or_else(|e| e.into_inner()) = prev_loaded;
        LAST_ERR_EPOCH_SECS.store(prev_err_epoch, Ordering::Release);
        MODEL_PRESENCE.store(prev_presence, Ordering::Release);
    }

    #[test]
    fn pinned_model_dns_resolver_blocks_rebound_private_ips_and_allows_proxy_hosts() {
        use reqwest::dns::Resolve as _;
        use std::str::FromStr as _;
        use std::sync::atomic::AtomicUsize;

        let rt = tauri::async_runtime::handle();
        let calls = Arc::new(AtomicUsize::new(0));
        let calls_clone = Arc::clone(&calls);
        let public_addr: SocketAddr = "93.184.216.34:0".parse().unwrap();
        let resolver = PinnedModelDnsResolver::with_lookup(
            move |_| {
                calls_clone.fetch_add(1, Ordering::SeqCst);
                Ok(vec![public_addr])
            },
            HashSet::new(),
        );
        let name = reqwest::dns::Name::from_str("huggingface.co").unwrap();
        let resolved: Vec<SocketAddr> = rt.block_on(resolver.resolve(name)).unwrap().collect();
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(resolved, vec![public_addr]);

        let rebind_resolver = PinnedModelDnsResolver::with_lookup(
            |_| {
                Ok(vec![
                    "93.184.216.34:0".parse().unwrap(),
                    "127.0.0.1:0".parse().unwrap(),
                ])
            },
            HashSet::new(),
        );
        let evil_name = reqwest::dns::Name::from_str("rebind.example.com").unwrap();
        assert!(rt.block_on(rebind_resolver.resolve(evil_name)).is_err());

        for bad_ip in [
            "127.0.0.1:0",
            "10.0.0.1:0",
            "172.16.0.1:0",
            "192.168.1.5:0",
            "169.254.169.254:0",
            "100.64.0.1:0",
            "[::1]:0",
            "[fc00::1]:0",
            "[fe80::1]:0",
            "[::ffff:127.0.0.1]:0",
        ] {
            let addr: SocketAddr = bad_ip.parse().unwrap();
            let r = PinnedModelDnsResolver::with_lookup(move |_| Ok(vec![addr]), HashSet::new());
            let host = reqwest::dns::Name::from_str("cdn.example.com").unwrap();
            assert!(
                rt.block_on(r.resolve(host)).is_err(),
                "expected blocked addr {bad_ip}"
            );
        }

        let localhost = reqwest::dns::Name::from_str("localhost").unwrap();
        let local_r = PinnedModelDnsResolver::with_lookup(
            |_| Ok(vec!["93.184.216.34:0".parse().unwrap()]),
            HashSet::new(),
        );
        assert!(rt.block_on(local_r.resolve(localhost)).is_err());

        let fake_v4: SocketAddr = "198.18.0.5:0".parse().unwrap();
        let ula_v6: SocketAddr = "[fd00::5]:0".parse().unwrap();
        let tun_r =
            PinnedModelDnsResolver::with_lookup(move |_| Ok(vec![fake_v4, ula_v6]), HashSet::new());
        let tun_host = reqwest::dns::Name::from_str("hf-mirror.com").unwrap();
        let tun_addrs: Vec<SocketAddr> = rt.block_on(tun_r.resolve(tun_host)).unwrap().collect();
        assert_eq!(tun_addrs, vec![fake_v4]);

        let mut proxy_hosts = HashSet::new();
        proxy_hosts.insert("proxy.local".to_string());
        let proxy_addr: SocketAddr = "127.0.0.1:0".parse().unwrap();
        let proxy_r =
            PinnedModelDnsResolver::with_lookup(move |_| Ok(vec![proxy_addr]), proxy_hosts);
        let proxy_name = reqwest::dns::Name::from_str("proxy.local").unwrap();
        let proxy_addrs: Vec<SocketAddr> =
            rt.block_on(proxy_r.resolve(proxy_name)).unwrap().collect();
        assert_eq!(proxy_addrs, vec![proxy_addr]);

        let proxy_plan = crate::assistant_proxy::ResolvedProxyPlan {
            http: None,
            https: Some("http://127.0.0.1:7890".to_string()),
            all: None,
            no_proxy: Some(crate::assistant_proxy::build_windows_no_proxy_string(
                None, None,
            )),
        };
        assert!(build_model_download_client_from_plan(&proxy_plan).is_ok());
    }

    #[test]
    fn normalize_slice_handles_large_finite_vectors_and_rejects_nan_and_oov_returns_zero() {
        let mut big = vec![2.0e38_f32; LOCAL_EMBED_DIM];
        assert!(normalize_slice(&mut big));
        assert!((l2_norm(&big) - 1.0).abs() < 1e-4);

        let mut bad = vec![1.0_f32; LOCAL_EMBED_DIM];
        bad[0] = f32::NAN;
        assert!(!normalize_slice(&mut bad));
        assert_eq!(bad[1], 1.0_f32);

        let rows: [[f32; LOCAL_EMBED_DIM]; 2] = [[0.0; LOCAL_EMBED_DIM], [1.0; LOCAL_EMBED_DIM]];
        let mut raw_data = Vec::with_capacity(2 * LOCAL_EMBED_DIM * 4);
        for r in &rows {
            for &x in r {
                raw_data.extend_from_slice(&x.to_le_bytes());
            }
        }
        let header = serde_json::json!({
            "embeddings": {
                "dtype": "F32",
                "shape": [2, LOCAL_EMBED_DIM],
                "data_offsets": [0, raw_data.len()]
            }
        })
        .to_string();
        let mut st_bytes = Vec::new();
        st_bytes.extend_from_slice(&(header.len() as u64).to_le_bytes());
        st_bytes.extend_from_slice(header.as_bytes());
        st_bytes.extend_from_slice(&raw_data);

        let tok_json = serde_json::json!({
            "model": {
                "type": "WordPiece",
                "unk_token": "[UNK]",
                "continuing_subword_prefix": "##",
                "max_input_chars_per_word": 100,
                "vocab": { "[UNK]": 0, "known": 1 }
            },
            "added_tokens": [{ "id": 0, "content": "[UNK]", "special": true }]
        })
        .to_string();
        let model = LoadedMultilingualModel::from_bytes(&st_bytes, tok_json.as_bytes()).unwrap();
        let oov = model.encode("relic");
        assert_eq!(l2_norm(&oov), 0.0);
    }

    #[test]
    fn r2_rs_net_04_and_20_blocks_rebind_and_bad_proxy_and_recovers_pending_reembed() {
        // R2-RS-NET-04: custom_base_url rejects wildcard-IP rebind, metadata, LAN, and 198.18/15 literal IPs.
        for bad in [
            "https://127.0.0.1.nip.io/repo",
            "https://169.254.169.254.sslip.io/repo",
            "https://metadata.goog/repo",
            "https://nas.lan/repo",
            "https://198.18.0.1/repo",
        ] {
            assert!(
                resolve_model_download_base_url(None, Some(bad)).is_err(),
                "must block custom_base_url: {bad}"
            );
        }

        // PinnedModelDnsResolver rejects unconditionally blocked proxy IP.
        use reqwest::dns::Resolve as _;
        use std::str::FromStr as _;
        let mut proxy_hosts = HashSet::new();
        proxy_hosts.insert("proxy.local".to_string());
        let bad_proxy_r = PinnedModelDnsResolver::with_lookup(
            |_| Ok(vec!["169.254.169.254:0".parse().unwrap()]),
            proxy_hosts,
        );
        let proxy_name = reqwest::dns::Name::from_str("proxy.local").unwrap();
        assert!(tauri::async_runtime::handle()
            .block_on(bad_proxy_r.resolve(proxy_name))
            .is_err());

        // R2-RS-NET-20: reembed pending marker persists on SQLite error and clears on successful retry.
        let dir = std::env::temp_dir().join(format!(
            "tl-r2-reembed-marker-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        assert!(!is_reembed_pending(&dir));
        let err = run_reembed_with_marker(&dir, || Err("database is locked".into())).unwrap_err();
        assert_eq!(err, "database is locked");
        assert!(is_reembed_pending(&dir), "marker must remain on DB failure");

        assert!(!retry_pending_reembed_with(&dir, || Err("still busy".into())));
        assert!(is_reembed_pending(&dir), "marker must remain until retry succeeds");

        assert!(retry_pending_reembed_with(&dir, || Ok(())));
        assert!(!is_reembed_pending(&dir), "marker must clear after successful retry");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
