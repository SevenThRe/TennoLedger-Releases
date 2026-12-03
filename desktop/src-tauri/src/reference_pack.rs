//! Lock-free indexed reader for `helper/reference-assets.pak` (TLPK0001) wrapped as a
//! `tauri::Assets` layer over Tauri's embedded `frontendDist` assets.
//!
//! This externalizes ~248 MB of immutable Warframe artwork out of `myframe-desktop.exe`
//! while keeping every `/reference/...` and `/syndicates/...` URL working seamlessly
//! without any frontend or CSP changes.

use std::{
    borrow::Cow,
    collections::HashMap,
    fs,
    io::Read,
    path::{Path, PathBuf},
};
use tauri::{
    utils::assets::{AssetKey, AssetsIter, CspHash},
    App, Assets, Context, Runtime,
};

const MAGIC: &[u8; 8] = b"TLPK0001";
const HEADER_LEN: usize = 16;
const MAX_INDEX_BYTES: usize = 32 * 1024 * 1024;
const MAX_ENTRY_BYTES: u32 = 256 * 1024 * 1024;
const PACK_FILENAME: &str = "reference-assets.pak";

pub struct ReferencePack {
    file: fs::File,
    entries: HashMap<String, (u64, u32)>,
}

impl ReferencePack {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Ok(meta) = fs::symlink_metadata(path) {
            if meta.file_type().is_symlink() {
                return Err("reference pack symlink is not allowed".into());
            }
        }
        let mut file = fs::File::open(path).map_err(|e| format!("open reference pack failed: {e}"))?;
        let file_len = file
            .metadata()
            .map_err(|e| format!("stat reference pack failed: {e}"))?
            .len();
        if file_len < HEADER_LEN as u64 {
            return Err("reference pack truncated header".into());
        }

        let mut header = [0u8; HEADER_LEN];
        file.read_exact(&mut header)
            .map_err(|e| format!("read reference pack header failed: {e}"))?;
        if &header[0..8] != MAGIC {
            return Err("invalid reference pack magic".into());
        }
        let entry_count = u32::from_le_bytes(header[8..12].try_into().unwrap()) as usize;
        let index_len = u32::from_le_bytes(header[12..16].try_into().unwrap()) as usize;
        if entry_count == 0
            || index_len == 0
            || index_len > MAX_INDEX_BYTES
            || (HEADER_LEN as u64)
                .checked_add(index_len as u64)
                .is_none_or(|end| end > file_len)
        {
            return Err("invalid reference pack index bounds".into());
        }

        let mut index_buf = vec![0u8; index_len];
        file.read_exact(&mut index_buf)
            .map_err(|e| format!("read reference pack index failed: {e}"))?;

        let data_start = (HEADER_LEN + index_len) as u64;
        let mut entries = HashMap::with_capacity(entry_count);
        let mut pos = 0usize;
        for _ in 0..entry_count {
            if pos + 2 > index_len {
                return Err("truncated reference pack entry path length".into());
            }
            let path_len = u16::from_le_bytes(index_buf[pos..pos + 2].try_into().unwrap()) as usize;
            pos += 2;
            if path_len == 0 || pos + path_len + 12 > index_len {
                return Err("truncated reference pack entry record".into());
            }
            let rel = std::str::from_utf8(&index_buf[pos..pos + path_len])
                .map_err(|_| "invalid utf-8 in reference pack entry path".to_string())?;
            pos += path_len;
            let offset = u64::from_le_bytes(index_buf[pos..pos + 8].try_into().unwrap());
            pos += 8;
            let length = u32::from_le_bytes(index_buf[pos..pos + 4].try_into().unwrap());
            pos += 4;

            if length > MAX_ENTRY_BYTES
                || offset < data_start
                || offset
                    .checked_add(length as u64)
                    .is_none_or(|end| end > file_len)
            {
                return Err(format!("out-of-bounds reference pack entry: {rel}"));
            }
            entries.insert(rel.to_owned(), (offset, length));
        }
        if pos != index_len {
            return Err("trailing bytes in reference pack index".into());
        }

        Ok(Self { file, entries })
    }

    pub fn open_near_exe() -> Option<Self> {
        let exe = std::env::current_exe().ok()?;
        let exe_dir = exe.parent()?;
        for candidate in candidate_pack_paths(exe_dir) {
            if candidate.is_file() {
                if let Ok(pack) = Self::open(&candidate) {
                    return Some(pack);
                }
            }
        }
        None
    }

    pub fn read(&self, raw_key: &str) -> Option<Vec<u8>> {
        let normalized = raw_key.trim_start_matches('/');
        let &(offset, length) = self.entries.get(normalized)?;
        let len = length as usize;
        let mut buf = vec![0u8; len];
        read_exact_at(&self.file, offset, &mut buf).ok()?;
        Some(buf)
    }
}

fn candidate_pack_paths(exe_dir: &Path) -> Vec<PathBuf> {
    let mut out = vec![exe_dir.join("helper").join(PACK_FILENAME)];
    // Development / Pre build layouts: desktop/src-tauri/target/{debug,release}/myframe-desktop.exe
    if let Some(p2) = exe_dir.parent().and_then(Path::parent) {
        out.push(p2.join("helper-bin").join(PACK_FILENAME));
    }
    if let Some(p3) = exe_dir.parent().and_then(Path::parent).and_then(Path::parent) {
        out.push(p3.join("helper-bin").join(PACK_FILENAME));
    }
    out
}

#[cfg(windows)]
fn read_exact_at(file: &fs::File, mut offset: u64, mut buf: &mut [u8]) -> std::io::Result<()> {
    use std::os::windows::fs::FileExt;
    while !buf.is_empty() {
        let n = file.seek_read(buf, offset)?;
        if n == 0 {
            return Err(std::io::Error::new(
                std::io::ErrorKind::UnexpectedEof,
                "unexpected EOF in reference pack",
            ));
        }
        offset += n as u64;
        buf = &mut buf[n..];
    }
    Ok(())
}

#[cfg(unix)]
fn read_exact_at(file: &fs::File, mut offset: u64, mut buf: &mut [u8]) -> std::io::Result<()> {
    use std::os::unix::fs::FileExt;
    while !buf.is_empty() {
        let n = file.read_at(buf, offset)?;
        if n == 0 {
            return Err(std::io::Error::new(
                std::io::ErrorKind::UnexpectedEof,
                "unexpected EOF in reference pack",
            ));
        }
        offset += n as u64;
        buf = &mut buf[n..];
    }
    Ok(())
}

struct EmptyAssets;

impl<R: Runtime> Assets<R> for EmptyAssets {
    fn get(&self, _key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        None
    }
    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(std::iter::empty())
    }
    fn csp_hashes(&self, _html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}

struct LayeredAssets<R: Runtime> {
    inner: Box<dyn Assets<R>>,
    pack: Option<ReferencePack>,
}

impl<R: Runtime> Assets<R> for LayeredAssets<R> {
    fn setup(&self, app: &App<R>) {
        self.inner.setup(app);
    }

    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        if let Some(hit) = self.inner.get(key) {
            return Some(hit);
        }
        self.pack
            .as_ref()
            .and_then(|pack| pack.read(key.as_ref()))
            .map(Cow::Owned)
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        self.inner.iter()
    }

    fn csp_hashes(&self, html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        self.inner.csp_hashes(html_path)
    }
}

pub fn attach<R: Runtime>(context: &mut Context<R>) {
    let pack = ReferencePack::open_near_exe();
    if pack.is_none() {
        return;
    }
    let inner = std::mem::replace(&mut context.assets, Box::new(EmptyAssets));
    context.assets = Box::new(LayeredAssets { inner, pack });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build_test_pack(files: &[(&str, &[u8])]) -> Vec<u8> {
        let index_len: usize = files.iter().map(|(p, _)| 2 + p.len() + 12).sum();
        let data_start = (HEADER_LEN + index_len) as u64;
        let mut out = Vec::new();
        out.extend_from_slice(MAGIC);
        out.extend_from_slice(&(files.len() as u32).to_le_bytes());
        out.extend_from_slice(&(index_len as u32).to_le_bytes());
        let mut cursor = data_start;
        for (path, bytes) in files {
            out.extend_from_slice(&(path.len() as u16).to_le_bytes());
            out.extend_from_slice(path.as_bytes());
            out.extend_from_slice(&cursor.to_le_bytes());
            out.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
            cursor += bytes.len() as u64;
        }
        for (_, bytes) in files {
            out.extend_from_slice(bytes);
        }
        out
    }

    #[test]
    fn reference_pack_reads_entries_concurrently_and_rejects_corruption() {
        let dir = std::env::temp_dir().join(format!(
            "tennoledger-refpack-test-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join(PACK_FILENAME);

        let payload_a = b"\x89PNG-wisp-prime-artwork";
        let payload_b = b"\x89PNG-suda-sigil";
        let blob = build_test_pack(&[
            ("reference/artwork/wisp.png", payload_a),
            ("syndicates/suda.png", payload_b),
        ]);
        fs::write(&path, &blob).unwrap();

        let pack = ReferencePack::open(&path).unwrap();
        // Both leading-slash (AssetKey normalized) and relative keys resolve cleanly.
        assert_eq!(pack.read("/reference/artwork/wisp.png").as_deref(), Some(&payload_a[..]));
        assert_eq!(pack.read("reference/artwork/wisp.png").as_deref(), Some(&payload_a[..]));
        assert_eq!(pack.read("/syndicates/suda.png").as_deref(), Some(&payload_b[..]));
        assert_eq!(pack.read("/reference/missing.png"), None);

        // Concurrent lock-free reads from multiple threads succeed cleanly.
        std::thread::scope(|s| {
            for _ in 0..8 {
                let p = &pack;
                s.spawn(move || {
                    for _ in 0..20 {
                        assert_eq!(p.read("/reference/artwork/wisp.png").as_deref(), Some(&payload_a[..]));
                        assert_eq!(p.read("/syndicates/suda.png").as_deref(), Some(&payload_b[..]));
                    }
                });
            }
        });

        // Corrupted magic fails cleanly.
        let mut bad = blob.clone();
        bad[0] = b'X';
        let bad_path = dir.join("bad.pak");
        fs::write(&bad_path, &bad).unwrap();
        assert!(ReferencePack::open(&bad_path).is_err());

        let _ = fs::remove_dir_all(&dir);
    }
}
