//! Product-wide ownership precedes all database/collector/WebView setup.
//! Acceptance profiles and copied EXEs must not create a second desktop app.
#[cfg(windows)]
mod platform {
    use std::path::{Path, PathBuf};
    use windows::{
        core::{w, HSTRING, PCWSTR, PWSTR},
        Win32::{
            Foundation::{
                CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, HANDLE, HWND, WAIT_ABANDONED,
                WAIT_OBJECT_0,
            },
            System::Threading::{
                CreateMutexW, OpenProcess, QueryFullProcessImageNameW, ReleaseMutex,
                TerminateProcess, WaitForSingleObject, PROCESS_NAME_WIN32,
                PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE,
            },
            UI::WindowsAndMessaging::{
                FindWindowW, GetWindowThreadProcessId, MessageBoxW, SetForegroundWindow,
                ShowWindowAsync, IDYES, MB_ICONERROR, MB_ICONQUESTION, MB_OK, MB_SETFOREGROUND,
                MB_TOPMOST, MB_YESNO, SW_RESTORE,
            },
        },
    };

    const MUTEX_NAME: PCWSTR = w!("Local\\TennoLedger.Desktop.Singleton.v1");
    const MAIN_WINDOW_TITLES: &[PCWSTR] = &[
        w!("TennoLedger · 天诺手账"),
        w!("TennoLedger · 天诺手账 [Pre]"),
        w!("TennoLedger · 天诺手账 [验收]"),
    ];

    pub struct Guard(HANDLE);
    impl Drop for Guard {
        fn drop(&mut self) {
            unsafe {
                let _ = ReleaseMutex(self.0);
                let _ = CloseHandle(self.0);
            }
        }
    }

    struct OwnedHandle(HANDLE);
    impl Drop for OwnedHandle {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }

    fn lock(name: PCWSTR) -> Result<Option<Guard>, String> {
        unsafe {
            let handle = CreateMutexW(None, true, name)
                .map_err(|_| "Cannot acquire TennoLedger instance lock")?;
            if GetLastError() != ERROR_ALREADY_EXISTS {
                return Ok(Some(Guard(handle)));
            }
            // Reopening during shutdown/crash must be able to take released/abandoned ownership.
            let result = WaitForSingleObject(handle, 0);
            if result == WAIT_OBJECT_0 || result == WAIT_ABANDONED {
                return Ok(Some(Guard(handle)));
            }
            let _ = CloseHandle(handle);
            Ok(None)
        }
    }

    // Explorer keeps same-title Windows.Internal.Shell.TabProxyWindow entries after
    // an app closes. They are not a desktop owner and must never block startup.
    fn main_window(title: PCWSTR) -> Option<HWND> {
        unsafe { FindWindowW(w!("Tauri Window"), title).ok() }
    }

    fn find_existing_main_window() -> Option<HWND> {
        MAIN_WINDOW_TITLES.iter().find_map(|&title| main_window(title))
    }

    fn normalize_exe_path(path: &Path) -> String {
        let normalized = path.to_string_lossy().replace('/', "\\");
        let lower = normalized.to_lowercase();
        if let Some(unc_tail) = lower.strip_prefix("\\\\?\\unc\\") {
            let orig_tail = &normalized["\\\\?\\unc\\".len()..];
            let _ = unc_tail;
            return format!("\\\\{}", orig_tail.to_lowercase());
        }
        if let Some(stripped) = normalized.strip_prefix("\\\\?\\") {
            return stripped.to_lowercase();
        }
        lower
    }

    fn is_different_executable(owner_exe: &Path, current_exe: &Path) -> bool {
        normalize_exe_path(owner_exe) != normalize_exe_path(current_exe)
    }

    fn allow_interactive_switch_for(
        args: &[String],
        has_update_ack: bool,
        has_e2e_endpoint: bool,
    ) -> bool {
        if has_update_ack || has_e2e_endpoint {
            return false;
        }
        !args.iter().any(|arg| arg == "--acceptance-profile")
    }

    fn allow_interactive_switch() -> bool {
        let args: Vec<String> = std::env::args().collect();
        allow_interactive_switch_for(
            &args,
            std::env::var_os("TENNOLEDGER_UPDATE_ACK").is_some(),
            std::env::var_os("TENNOLEDGER_UPDATE_E2E_ENDPOINT").is_some(),
        )
    }

    fn window_process_id(window: HWND) -> Option<u32> {
        let mut pid: u32 = 0;
        unsafe {
            GetWindowThreadProcessId(window, Some(&mut pid));
        }
        if pid == 0 || pid == std::process::id() {
            None
        } else {
            Some(pid)
        }
    }

    fn process_exe_path(pid: u32) -> Option<PathBuf> {
        let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()? };
        let _owned = OwnedHandle(handle);
        let mut buf = vec![0u16; 4096];
        let mut len = buf.len() as u32;
        unsafe {
            QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len)
                .ok()?;
        }
        if len == 0 {
            return None;
        }
        Some(PathBuf::from(String::from_utf16_lossy(&buf[..len as usize])))
    }

    fn prompt_switch_instance(owner_exe: &Path, current_exe: &Path) -> bool {
        let title = HSTRING::from("TennoLedger · 实例冲突");
        let body = HSTRING::from(format!(
            "检测到另一个版本的 TennoLedger 正在运行：\n{}\n\n当前尝试启动的版本：\n{}\n\n为避免两个版本同时读写本地数据库、WebView2 缓存与 Ordis 桌宠造成数据冲突，二者不能同时运行。\n\n是否关闭旧实例并启动当前版本？",
            owner_exe.display(),
            current_exe.display()
        ));
        let result = unsafe {
            MessageBoxW(
                None,
                &body,
                &title,
                MB_YESNO | MB_ICONQUESTION | MB_TOPMOST | MB_SETFOREGROUND,
            )
        };
        result == IDYES
    }

    fn show_switch_failed(owner_exe: &Path) {
        let title = HSTRING::from("TennoLedger · 切换实例失败");
        let body = HSTRING::from(format!(
            "无法自动关闭正在运行的旧实例：\n{}\n\n请先从系统托盘右键彻底退出旧版，再重新启动当前版本。",
            owner_exe.display()
        ));
        unsafe {
            let _ = MessageBoxW(
                None,
                &body,
                &title,
                MB_OK | MB_ICONERROR | MB_TOPMOST | MB_SETFOREGROUND,
            );
        }
    }

    fn terminate_process_and_wait(pid: u32) -> bool {
        let Ok(handle) =
            (unsafe { OpenProcess(PROCESS_TERMINATE | PROCESS_SYNCHRONIZE, false, pid) })
        else {
            return false;
        };
        let _owned = OwnedHandle(handle);
        if unsafe { TerminateProcess(handle, 0) }.is_err() {
            return false;
        }
        unsafe { WaitForSingleObject(handle, 5000) == WAIT_OBJECT_0 }
    }

    fn focus_existing_window(window: HWND) {
        unsafe {
            let _ = ShowWindowAsync(window, SW_RESTORE);
            let _ = SetForegroundWindow(window);
        }
    }

    fn handle_existing_window(window: HWND, owner_guard: Option<Guard>) -> Result<Option<Guard>, String> {
        let owner_pid = window_process_id(window);
        let owner_exe = owner_pid.and_then(process_exe_path);
        let current_exe = std::env::current_exe().ok();

        if let (Some(pid), Some(owner_path), Some(current_path)) =
            (owner_pid, owner_exe, current_exe)
        {
            if is_different_executable(&owner_path, &current_path) && allow_interactive_switch() {
                if !prompt_switch_instance(&owner_path, &current_path) {
                    return Ok(None);
                }
                if !terminate_process_and_wait(pid) {
                    show_switch_failed(&owner_path);
                    return Ok(None);
                }
                if owner_guard.is_some() {
                    return Ok(owner_guard);
                }
                for _ in 0..40 {
                    if let Some(guard) = lock(MUTEX_NAME)? {
                        return Ok(Some(guard));
                    }
                    std::thread::sleep(std::time::Duration::from_millis(50));
                }
                show_switch_failed(&owner_path);
                return Ok(None);
            }
        }

        focus_existing_window(window);
        Ok(None)
    }

    pub fn acquire() -> Result<Option<Guard>, String> {
        let owner = lock(MUTEX_NAME)?;
        if owner.is_some() {
            // Previous candidates predate the mutex. Respect their already-running main
            // window during migration instead of silently starting alongside them.
            if let Some(window) = find_existing_main_window() {
                return handle_existing_window(window, owner);
            }
            return Ok(owner);
        }
        // The first process may still be constructing its window. Never initialize a
        // second database/collector while waiting for that same owner.
        for _ in 0..100 {
            if let Some(window) = find_existing_main_window() {
                return handle_existing_window(window, None);
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        Ok(None)
    }

    pub fn is_running() -> bool {
        unsafe {
            let Ok(handle) = CreateMutexW(None, false, MUTEX_NAME) else {
                return false;
            };
            if GetLastError() != ERROR_ALREADY_EXISTS {
                let _ = CloseHandle(handle);
                return false;
            }
            let result = WaitForSingleObject(handle, 0);
            if result == WAIT_OBJECT_0 || result == WAIT_ABANDONED {
                let _ = ReleaseMutex(handle);
                let _ = CloseHandle(handle);
                return false;
            }
            let _ = CloseHandle(handle);
            true
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn same_title_non_tauri_window_cannot_block_desktop_startup() {
            use windows::Win32::UI::WindowsAndMessaging::{
                CreateWindowExW, DestroyWindow, WINDOW_EX_STYLE, WINDOW_STYLE,
            };
            let text: Vec<u16> = format!("TennoLedger.Test.Proxy.{}\0", std::process::id())
                .encode_utf16()
                .collect();
            let title = PCWSTR(text.as_ptr());
            unsafe {
                let window = CreateWindowExW(
                    WINDOW_EX_STYLE::default(),
                    w!("STATIC"),
                    title,
                    WINDOW_STYLE::default(),
                    0,
                    0,
                    1,
                    1,
                    None,
                    None,
                    None,
                    None,
                )
                .unwrap();
                assert!(FindWindowW(None, title).is_ok());
                assert!(main_window(title).is_none());
                DestroyWindow(window).unwrap();
            }
        }

        #[test]
        fn ownership_excludes_other_threads_and_is_reusable_after_close() {
            let text: Vec<u16> = format!("Local\\TennoLedger.Test.Singleton.{}\0", std::process::id())
                .encode_utf16()
                .collect();
            let guard = lock(PCWSTR(text.as_ptr())).unwrap().unwrap();
            let other = text.clone();
            assert!(
                std::thread::spawn(move || lock(PCWSTR(other.as_ptr())).unwrap().is_none())
                    .join()
                    .unwrap()
            );
            drop(guard);
            assert!(lock(PCWSTR(text.as_ptr())).unwrap().is_some());
        }

        #[test]
        fn normalize_and_compare_exe_paths() {
            let installed = Path::new(r"D:\TennoLedger\myframe-desktop.exe");
            let installed_variant = Path::new(r"\\?\d:/tennoledger/myframe-desktop.exe");
            let pre = Path::new(
                r"D:\TennoLedger-Releases\desktop\src-tauri\target\release\myframe-desktop.exe",
            );
            assert!(!is_different_executable(installed, installed_variant));
            assert!(is_different_executable(installed, pre));
            assert_eq!(
                normalize_exe_path(Path::new(r"\\?\UNC\Server\Share\App.exe")),
                r"\\server\share\app.exe"
            );
        }

        #[test]
        fn interactive_switch_disabled_in_automated_modes() {
            let normal = vec!["myframe-desktop.exe".to_string()];
            let acceptance = vec![
                "myframe-desktop.exe".to_string(),
                "--acceptance-profile".to_string(),
                "r6".to_string(),
            ];
            assert!(allow_interactive_switch_for(&normal, false, false));
            assert!(!allow_interactive_switch_for(&normal, true, false));
            assert!(!allow_interactive_switch_for(&normal, false, true));
            assert!(!allow_interactive_switch_for(&acceptance, false, false));
        }

        #[test]
        fn current_process_exe_path_is_readable() {
            let queried = process_exe_path(std::process::id()).expect("query current process exe");
            let current = std::env::current_exe().expect("std::env::current_exe");
            assert!(!is_different_executable(&queried, &current));
        }
    }
}

#[cfg(windows)]
pub use platform::{acquire, is_running};
#[cfg(not(windows))]
pub fn acquire() -> Result<Option<()>, String> {
    Ok(Some(()))
}
#[cfg(not(windows))]
pub fn is_running() -> bool {
    false
}
