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
const MIN_INDEX_RECORD_BYTES: usize = 15;
const MAX_ENTRY_BYTES: u32 = 256 * 1024 * 1024;
const PACK_FILENAME: &str = "reference-assets.pak";

#[cfg(windows)]
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0000_0400;
#[cfg(windows)]
const IO_REPARSE_TAG_MOUNT_POINT: u32 = 0xA000_0003;
#[cfg(windows)]
const IO_REPARSE_TAG_SYMLINK: u32 = 0xA000_000C;

#[cfg(windows)]
fn is_disallowed_reparse_tag(tag: u32) -> bool {
    matches!(tag, IO_REPARSE_TAG_SYMLINK | IO_REPARSE_TAG_MOUNT_POINT)
}

#[cfg(windows)]
fn windows_reparse_tag(path: &Path) -> Option<u32> {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;

    const INVALID_HANDLE_VALUE: isize = -1;

    #[repr(C)]
    struct FileTime {
        dw_low_date_time: u32,
        dw_high_date_time: u32,
    }

    #[repr(C)]
    struct Win32FindDataW {
        dw_file_attributes: u32,
        ft_creation_time: FileTime,
        ft_last_access_time: FileTime,
        ft_last_write_time: FileTime,
        n_file_size_high: u32,
        n_file_size_low: u32,
        dw_reserved0: u32,
        dw_reserved1: u32,
        c_file_name: [u16; 260],
        c_alternate_file_name: [u16; 14],
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn FindFirstFileW(
            lp_file_name: *const u16,
            lp_find_file_data: *mut Win32FindDataW,
        ) -> *mut c_void;
        fn FindClose(h_find_file: *mut c_void) -> i32;
    }

    // Strip trailing path separators (except drive roots like `C:\`) because FindFirstFileW
    // fails when given a directory path ending in `\` or `/`.
    let mut wide: Vec<u16> = path.as_os_str().encode_wide().collect();
    while wide.len() > 1
        && matches!(wide.last(), Some(&0x5C) | Some(&0x2F))
        && !(wide.len() == 3 && wide[1] == u16::from(b':'))
    {
        wide.pop();
    }
    wide.push(0);

    let mut data = std::mem::MaybeUninit::<Win32FindDataW>::zeroed();
    let handle = unsafe { FindFirstFileW(wide.as_ptr(), data.as_mut_ptr()) };
    if handle.is_null() || handle as isize == INVALID_HANDLE_VALUE {
        return None;
    }
    let data = unsafe {
        FindClose(handle);
        data.assume_init()
    };
    if data.dw_file_attributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        Some(data.dw_reserved0)
    } else {
        None
    }
}

fn is_link(path: &Path, meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_type().is_symlink() {
            return true;
        }
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return windows_reparse_tag(path)
                .map(is_disallowed_reparse_tag)
                .unwrap_or(true);
        }
        false
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        meta.file_type().is_symlink()
    }
}

fn reject_link_entry(path: &Path) -> Result<(), String> {
    if let Ok(meta) = fs::symlink_metadata(path) {
        if is_link(path, &meta) {
            return Err("reference pack symlink or reparse point is not allowed".into());
        }
    }
    Ok(())
}

fn reject_links(path: &Path, base_dir: Option<&Path>) -> Result<(), String> {
    if let Some(base) = base_dir {
        if let Ok(rel) = path.strip_prefix(base) {
            let mut cur = base.to_path_buf();
            let mut checked_any = false;
            for comp in rel.components() {
                cur.push(comp);
                reject_link_entry(&cur)?;
                checked_any = true;
            }
            if checked_any {
                return Ok(());
            }
        }
    }
    reject_link_entry(path)
}

pub struct ReferencePack {
    file: fs::File,
    entries: HashMap<String, (u64, u32)>,
}

impl ReferencePack {
    #[allow(dead_code)]
    pub fn open(path: &Path) -> Result<Self, String> {
        Self::open_within(None, path)
    }

    fn open_within(base_dir: Option<&Path>, path: &Path) -> Result<Self, String> {
        reject_links(path, base_dir)?;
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
            || entry_count > index_len / MIN_INDEX_RECORD_BYTES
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
        Self::open_near_exe_dir(exe_dir)
    }

    fn open_near_exe_dir(exe_dir: &Path) -> Option<Self> {
        for (base_dir, candidate) in candidate_pack_paths(exe_dir) {
            if candidate.is_file() {
                if let Ok(pack) = Self::open_within(Some(&base_dir), &candidate) {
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

fn candidate_pack_paths(exe_dir: &Path) -> Vec<(PathBuf, PathBuf)> {
    let mut out = vec![(exe_dir.to_path_buf(), exe_dir.join("helper").join(PACK_FILENAME))];
    // Development / Pre build layouts: desktop/src-tauri/target/{debug,release}/myframe-desktop.exe
    if let Some(p2) = exe_dir.parent().and_then(Path::parent) {
        out.push((p2.to_path_buf(), p2.join("helper-bin").join(PACK_FILENAME)));
    }
    if let Some(p3) = exe_dir.parent().and_then(Path::parent).and_then(Path::parent) {
        out.push((p3.to_path_buf(), p3.join("helper-bin").join(PACK_FILENAME)));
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

    #[test]
    fn reference_pack_rejects_impossible_entry_count_and_reparse_ancestors() {
        let dir = std::env::temp_dir().join(format!(
            "tennoledger-refpack-hardening-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        fs::create_dir_all(&dir).unwrap();

        // Corrupt header claiming u32::MAX entries in a 32-byte index must be rejected
        // before HashMap::with_capacity can attempt a huge allocation.
        let mut oom_header = Vec::new();
        oom_header.extend_from_slice(MAGIC);
        oom_header.extend_from_slice(&u32::MAX.to_le_bytes());
        oom_header.extend_from_slice(&32u32.to_le_bytes());
        oom_header.extend_from_slice(&[0u8; 32]);
        let oom_path = dir.join("oom.pak");
        fs::write(&oom_path, &oom_header).unwrap();
        let err = ReferencePack::open(&oom_path).err().unwrap();
        assert!(err.contains("invalid reference pack index bounds"), "got: {err}");

        // Boundary check: 2 entries require at least 2 * MIN_INDEX_RECORD_BYTES (30 bytes).
        let mut boundary = Vec::new();
        boundary.extend_from_slice(MAGIC);
        boundary.extend_from_slice(&2u32.to_le_bytes());
        boundary.extend_from_slice(&((2 * MIN_INDEX_RECORD_BYTES - 1) as u32).to_le_bytes());
        boundary.extend_from_slice(&vec![0u8; 2 * MIN_INDEX_RECORD_BYTES - 1]);
        let boundary_path = dir.join("boundary.pak");
        fs::write(&boundary_path, &boundary).unwrap();
        assert!(ReferencePack::open(&boundary_path).is_err());

        #[cfg(windows)]
        {
            // Verify reparse tag classification: symlinks & mount points are rejected,
            // while benign Windows reparse tags (WOF compression, OneDrive Cloud Files) are allowed.
            assert!(is_disallowed_reparse_tag(IO_REPARSE_TAG_SYMLINK));
            assert!(is_disallowed_reparse_tag(IO_REPARSE_TAG_MOUNT_POINT));
            assert!(!is_disallowed_reparse_tag(0x8000_0017)); // IO_REPARSE_TAG_WOF
            assert!(!is_disallowed_reparse_tag(0x9000_001A)); // IO_REPARSE_TAG_CLOUD
            assert!(!is_disallowed_reparse_tag(0x9000_101A)); // IO_REPARSE_TAG_CLOUD_1
            assert!(!is_disallowed_reparse_tag(0x8000_0013)); // IO_REPARSE_TAG_DEDUP

            let real_dir = dir.join("real");
            fs::create_dir_all(&real_dir).unwrap();
            let real_pack = real_dir.join(PACK_FILENAME);
            let blob = build_test_pack(&[("reference/a.png", b"png-bytes")]);
            fs::write(&real_pack, &blob).unwrap();
            assert!(ReferencePack::open(&real_pack).is_ok());
            assert_eq!(windows_reparse_tag(&real_dir), None);
            assert_eq!(windows_reparse_tag(&real_pack), None);

            // 1. A junction placed at `exe_dir/helper` MUST be rejected.
            let exe_dir_with_junction_helper = dir.join("exe-junction-helper");
            fs::create_dir_all(&exe_dir_with_junction_helper).unwrap();
            let helper_junction = exe_dir_with_junction_helper.join("helper");
            let status = std::process::Command::new("cmd")
                .args([
                    "/C",
                    "mklink",
                    "/J",
                    helper_junction.to_str().unwrap(),
                    real_dir.to_str().unwrap(),
                ])
                .status()
                .unwrap();
            if status.success() {
                assert_eq!(
                    windows_reparse_tag(&helper_junction),
                    Some(IO_REPARSE_TAG_MOUNT_POINT)
                );
                let through_junction = helper_junction.join(PACK_FILENAME);
                let jerr = ReferencePack::open_within(
                    Some(&exe_dir_with_junction_helper),
                    &through_junction,
                )
                .err()
                .unwrap();
                assert!(jerr.contains("reparse") || jerr.contains("symlink"), "got: {jerr}");
                assert!(
                    ReferencePack::open_near_exe_dir(&exe_dir_with_junction_helper).is_none(),
                    "open_near_exe_dir must reject a junction at exe_dir/helper"
                );
                let _ = fs::remove_dir(&helper_junction);
            }

            // 2. An ancestor junction ABOVE `exe_dir` (e.g. Scoop/OneDrive/mount-point layout)
            // MUST NOT break `open_near_exe_dir` or `open`.
            let real_parent = dir.join("real-parent");
            let real_app = real_parent.join("app");
            let real_helper = real_app.join("helper");
            fs::create_dir_all(&real_helper).unwrap();
            fs::write(real_helper.join(PACK_FILENAME), &blob).unwrap();

            let ancestor_junction = dir.join("ancestor-junction");
            let ancestor_status = std::process::Command::new("cmd")
                .args([
                    "/C",
                    "mklink",
                    "/J",
                    ancestor_junction.to_str().unwrap(),
                    real_parent.to_str().unwrap(),
                ])
                .status()
                .unwrap();
            if ancestor_status.success() {
                assert_eq!(
                    windows_reparse_tag(&ancestor_junction),
                    Some(IO_REPARSE_TAG_MOUNT_POINT)
                );
                let exe_dir_under_junction = ancestor_junction.join("app");
                let pack = ReferencePack::open_near_exe_dir(&exe_dir_under_junction)
                    .expect("ancestor junction above exe_dir must not break open_near_exe_dir");
                assert_eq!(pack.read("/reference/a.png").as_deref(), Some(&b"png-bytes"[..]));
                let pack_direct =
                    ReferencePack::open(&exe_dir_under_junction.join("helper").join(PACK_FILENAME))
                        .expect("ancestor junction above pack path must not break open()");
                assert_eq!(
                    pack_direct.read("/reference/a.png").as_deref(),
                    Some(&b"png-bytes"[..])
                );
                let _ = fs::remove_dir(&ancestor_junction);
            }
        }

        let _ = fs::remove_dir_all(&dir);
    }
}
