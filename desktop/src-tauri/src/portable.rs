//! Portable runtime mode detection, data-directory redirection, and safety checks.
//! When enabled (via an adjacent marker file or `--portable`), all application data
//! and WebView2 storage live under `<exe_dir>/data` without touching `%APPDATA%`,
//! `%LOCALAPPDATA%`, or `%USERPROFILE%\.myframe`.
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::OnceLock,
};
use tauri::Manager;

pub const MARKER_NAMES: &[&str] = &["portable", "portable.flag", "portable.txt", ".portable"];
pub const DATA_DIR_NAME: &str = "data";

static PORTABLE_DATA_DIR: OnceLock<Option<PathBuf>> = OnceLock::new();

fn is_link(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_type().is_symlink() || meta.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        meta.file_type().is_symlink()
    }
}

fn no_links(path: &Path) -> Result<(), String> {
    for ancestor in path.ancestors() {
        if let Ok(meta) = fs::symlink_metadata(ancestor) {
            if is_link(&meta) {
                return Err("便携版路径包含符号链接或挂载点，已拒绝启动".into());
            }
        }
    }
    Ok(())
}

pub fn has_portable_arg(args: &[String]) -> bool {
    args.iter().skip(1).any(|arg| arg == "--portable")
}

pub fn has_marker_file(exe_dir: &Path) -> Result<bool, String> {
    for name in MARKER_NAMES {
        let candidate = exe_dir.join(name);
        match fs::symlink_metadata(&candidate) {
            Ok(meta) => {
                if is_link(&meta) {
                    return Err(format!("便携标记文件不能是链接：{name}"));
                }
                if meta.file_type().is_file() {
                    return Ok(true);
                }
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => continue,
            Err(err) => return Err(format!("无法检查便携标记文件 {name}：{err}")),
        }
    }
    Ok(false)
}

pub fn resolve_portable_data_dir(
    exe_dir: &Path,
    isolated: bool,
    args: &[String],
) -> Result<Option<PathBuf>, String> {
    if isolated {
        return Ok(None);
    }
    if !has_portable_arg(args) && !has_marker_file(exe_dir)? {
        return Ok(None);
    }
    no_links(exe_dir)?;
    let data = exe_dir.join(DATA_DIR_NAME);
    ensure_writable_data_dir(&data)?;
    Ok(Some(data))
}

pub fn ensure_writable_data_dir(data_dir: &Path) -> Result<(), String> {
    no_links(data_dir)?;
    if let Ok(meta) = fs::symlink_metadata(data_dir) {
        if is_link(&meta) || !meta.is_dir() {
            return Err("便携版数据目录（data）不能是文件或链接".into());
        }
    } else {
        fs::create_dir_all(data_dir)
            .map_err(|_| "便携版数据目录不可写，请将程序解压到具有写入权限的文件夹".to_string())?;
    }
    no_links(data_dir)?;
    let probe = data_dir.join(format!(
        ".portable-write-probe-{}-{}",
        std::process::id(),
        chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
    ));
    let write_result = (|| -> std::io::Result<()> {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&probe)?;
        file.write_all(b"ok")?;
        file.flush()
    })();
    let _ = fs::remove_file(&probe);
    write_result
        .map_err(|_| "便携版数据目录不可写，请将程序解压到具有写入权限的文件夹".to_string())?;
    Ok(())
}

pub fn apply<R: tauri::Runtime>(
    context: &mut tauri::Context<R>,
    isolated: bool,
    args: &[String],
) -> Result<bool, String> {
    let exe = std::env::current_exe().map_err(|e| format!("无法获取程序路径：{e}"))?;
    let exe_dir = exe.parent().ok_or("无法定位程序所在目录")?;
    let portable_dir = resolve_portable_data_dir(exe_dir, isolated, args)?;
    if let Some(ref data_dir) = portable_dir {
        context.config_mut().app.app_directories_override =
            Some(tauri::utils::config::AppDirectoriesOverride::Root(data_dir.clone()));
    }
    let enabled = portable_dir.is_some();
    let _ = PORTABLE_DATA_DIR.set(portable_dir);
    Ok(enabled)
}

pub fn is_portable() -> bool {
    PORTABLE_DATA_DIR
        .get()
        .and_then(|value| value.as_ref())
        .is_some()
}

pub fn data_dir() -> Option<&'static Path> {
    PORTABLE_DATA_DIR.get().and_then(|value| value.as_deref())
}

pub fn catalog_cache_dir() -> Option<PathBuf> {
    data_dir().map(|dir| dir.join("catalog-cache"))
}

pub fn notifications_dir() -> Option<PathBuf> {
    data_dir().map(|dir| dir.join("notifications"))
}

#[cfg(windows)]
pub fn show_startup_error(message: &str) {
    use windows::{
        core::HSTRING,
        Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK},
    };
    let title = HSTRING::from("TennoLedger · 便携版启动失败");
    let body = HSTRING::from(message);
    unsafe {
        let _ = MessageBoxW(None, &body, &title, MB_OK | MB_ICONERROR);
    }
}

#[cfg(not(windows))]
pub fn show_startup_error(message: &str) {
    eprintln!("{message}");
}

#[tauri::command]
pub fn app_open_data_dir(app: tauri::AppHandle) -> Result<(), String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|_| "无法定位应用数据目录".to_string())?;
    if is_portable() {
        no_links(&directory)?;
    } else if let Ok(meta) = fs::symlink_metadata(&directory) {
        if is_link(&meta) {
            return Err("应用数据目录不能是链接".into());
        }
    }
    fs::create_dir_all(&directory).map_err(|_| "无法创建应用数据目录".to_string())?;
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg(&directory)
            .spawn()
            .map_err(|_| "无法打开数据目录".to_string())?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = directory;
        Err("当前平台不支持打开数据目录".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static SEQ: AtomicU64 = AtomicU64::new(1);

    fn temp_root(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "tennoledger-portable-{}-{}-{}",
            label,
            std::process::id(),
            SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn installed_mode_is_default_without_marker_or_flag() {
        let dir = temp_root("default");
        let args = vec!["myframe-desktop.exe".to_string()];
        assert_eq!(resolve_portable_data_dir(&dir, false, &args).unwrap(), None);
        assert!(!dir.join(DATA_DIR_NAME).exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn marker_file_and_cli_flag_enable_portable_mode_and_create_data_dir() {
        for marker in MARKER_NAMES {
            let dir = temp_root(&format!("marker-{}", marker.replace('.', "_")));
            fs::write(dir.join(marker), b"portable").unwrap();
            let args = vec!["myframe-desktop.exe".to_string()];
            let resolved = resolve_portable_data_dir(&dir, false, &args).unwrap();
            assert_eq!(resolved, Some(dir.join(DATA_DIR_NAME)));
            assert!(dir.join(DATA_DIR_NAME).is_dir());
            fs::remove_dir_all(&dir).unwrap();
        }

        let dir = temp_root("cli-flag");
        let args = vec!["myframe-desktop.exe".to_string(), "--portable".to_string()];
        let resolved = resolve_portable_data_dir(&dir, false, &args).unwrap();
        assert_eq!(resolved, Some(dir.join(DATA_DIR_NAME)));
        assert!(dir.join(DATA_DIR_NAME).is_dir());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn acceptance_profile_isolation_overrides_portable_marker_and_flag() {
        let dir = temp_root("isolated");
        fs::write(dir.join("portable"), b"portable").unwrap();
        let args = vec![
            "myframe-desktop.exe".to_string(),
            "--portable".to_string(),
            "--acceptance-profile".to_string(),
            "e2e".to_string(),
        ];
        assert_eq!(resolve_portable_data_dir(&dir, true, &args).unwrap(), None);
        assert!(!dir.join(DATA_DIR_NAME).exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_regular_file_blocking_data_directory() {
        let dir = temp_root("file-conflict");
        fs::write(dir.join("portable"), b"portable").unwrap();
        fs::write(dir.join(DATA_DIR_NAME), b"not-a-directory").unwrap();
        let args = vec!["myframe-desktop.exe".to_string()];
        assert!(resolve_portable_data_dir(&dir, false, &args).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn directory_named_portable_does_not_trigger_portable_mode() {
        let dir = temp_root("dir-marker");
        fs::create_dir(dir.join("portable")).unwrap();
        let args = vec!["myframe-desktop.exe".to_string()];
        assert_eq!(resolve_portable_data_dir(&dir, false, &args).unwrap(), None);
        fs::remove_dir_all(&dir).unwrap();
    }
}
