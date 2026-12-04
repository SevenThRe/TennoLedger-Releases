//! Windows-only transport to the Microsoft Toolkit host, embedded in the app.
use crate::{world::Notice, world_notify::ClientDiagnostics};
use std::{collections::HashMap, io::{BufRead, BufReader, Write}, os::windows::process::CommandExt,
    path::PathBuf, process::{Child, ChildStdin, Command, Stdio}, sync::{Arc, Mutex, OnceLock, atomic::{AtomicBool, Ordering}, mpsc}, time::Duration};
use tauri::{Emitter, Manager};
type Pending = Arc<Mutex<HashMap<String, mpsc::SyncSender<Result<(), String>>>>>;
struct LiveHost { child: Child, input: ChildStdin, pending: Pending, alive: Arc<AtomicBool> }
struct HostState { live: Mutex<Option<LiveHost>>, send_lock: Mutex<()>, shutting_down: AtomicBool }

#[cfg(feature = "pre-build")]
const EMBEDDED_HOST_EXE: &[u8] =
    include_bytes!(concat!(env!("OUT_DIR"), "/TennoLedger.Pre.Notifications.exe"));
#[cfg(not(feature = "pre-build"))]
const EMBEDDED_HOST_EXE: &[u8] =
    include_bytes!(concat!(env!("OUT_DIR"), "/TennoLedger.Notifications.exe"));

static CUSTOM_NOTIFICATIONS_DIR: OnceLock<PathBuf> = OnceLock::new();
static PROCESS_AUMID_APPLIED: OnceLock<()> = OnceLock::new();

pub fn set_notifications_dir(dir: PathBuf) {
    let _ = CUSTOM_NOTIFICATIONS_DIR.set(dir);
}

/// Assigns the channel-specific Windows AppUserModelID (`org.myframe.desktop` vs
/// `org.myframe.desktop.pre`) so Pre and Release keep separate taskbar/toast identities.
pub fn ensure_process_aumid() {
    PROCESS_AUMID_APPLIED.get_or_init(|| {
        let aumid = windows::core::HSTRING::from(crate::pre_build::current_toast_aumid());
        unsafe {
            let _ = windows::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID(&aumid);
        }
    });
}

fn install() -> Result<std::path::PathBuf, String> {
    // Portable builds keep the notification host inside `<exe_dir>/data/notifications`.
    // Pre builds override CUSTOM_NOTIFICATIONS_DIR (or fall back to `.myframe/notifications-pre`).
    // Installed Release builds use `%USERPROFILE%\.myframe\notifications` so packaged launchers
    // that virtualize LocalAppData do not break Toolkit's LocalServer32 click identity.
    let dir = if let Some(custom_dir) = CUSTOM_NOTIFICATIONS_DIR.get() {
        custom_dir.clone()
    } else {
        let userprofile = std::env::var_os("USERPROFILE")
            .ok_or_else(|| crate::i18n_error::code("TOAST_USERPROFILE_UNAVAILABLE"))?;
        std::path::PathBuf::from(userprofile)
            .join(crate::pre_build::notifications_user_subpath(crate::pre_build::is_pre_build()))
    };
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let host_exe_name = crate::pre_build::current_notification_host_exe_name();
    let files: &[(&str, &[u8])] = &[
        (host_exe_name, EMBEDDED_HOST_EXE),
        ("Microsoft.Toolkit.Uwp.Notifications.dll", include_bytes!("../notification-host/Microsoft.Toolkit.Uwp.Notifications.dll")),
        ("notification-app.png", include_bytes!("../icons/tenno-ledger.png")),
        ("notification-vitus.png", include_bytes!("../../public/reference/ui/Elitium.png")),
        ("notification-lith.png", include_bytes!("../../public/reference/ui/fissure-tier-lith.png")),
        ("notification-meso.png", include_bytes!("../../public/reference/ui/fissure-tier-meso.png")),
        ("notification-neo.png", include_bytes!("../../public/reference/ui/fissure-tier-neo.png")),
        ("notification-axi.png", include_bytes!("../../public/reference/ui/fissure-tier-axi.png")),
        ("notification-requiem.png", include_bytes!("../../public/reference/ui/fissure-tier-requiem.png")),
        ("notification-omnia.png", include_bytes!("../../public/reference/ui/multiRelic2.png")),
        ("TOOLKIT-LICENSE.md", include_bytes!("../notification-host/TOOLKIT-LICENSE.md")),
    ];
    for (name, bytes) in files {
        let path = dir.join(name);
        let same_size = std::fs::metadata(&path).map(|m| m.len() == bytes.len() as u64).unwrap_or(false);
        if !same_size || std::fs::read(&path).ok().as_deref() != Some(*bytes) {
            std::fs::write(&path, bytes).map_err(|e| {
                crate::i18n_error::with_params(
                    "TOAST_ASSET_WRITE_FAILED",
                    serde_json::json!({ "path": path.display().to_string(), "detail": e.to_string() }),
                )
            })?;
        }
    }
    Ok(dir.join(host_exe_name))
}
fn spawn_host(app: &tauri::AppHandle) -> Result<LiveHost, String> {
    ensure_process_aumid();
    let exe = install()?;
    let mut child = Command::new(exe)
        .args(["--parent-pid", &std::process::id().to_string()])
        .env("TENNOLEDGER_TOAST_AUMID", crate::pre_build::current_toast_aumid())
        .env("TENNOLEDGER_TOAST_APP_NAME", crate::pre_build::current_toast_app_name())
        .env("TENNOLEDGER_PRE_BUILD", if crate::pre_build::is_pre_build() { "1" } else { "0" })
        .creation_flags(0x08000000)
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn()
        .map_err(|e| crate::i18n_error::with_detail("TOAST_HOST_SPAWN_FAILED", e))?;
    let input = child
        .stdin
        .take()
        .ok_or_else(|| crate::i18n_error::code("TOAST_HOST_STDIN_UNAVAILABLE"))?;
    let output = child
        .stdout
        .take()
        .ok_or_else(|| crate::i18n_error::code("TOAST_HOST_STDOUT_UNAVAILABLE"))?;
    let pending: Pending = Arc::new(Mutex::new(HashMap::new()));
    let waiting = pending.clone();
    let alive = Arc::new(AtomicBool::new(true));
    let alive_flag = alive.clone();
    let handle = app.clone();
    let (ready_tx, ready_rx) = mpsc::sync_channel(1);
    std::thread::spawn(move || {
        for line in BufReader::new(output).lines() {
            let Ok(line) = line else { break };
            let Ok(event) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
            if let Some(d) = handle.try_state::<ClientDiagnostics>() { d.record(event.clone()); }
            let kind = event["kind"].as_str().unwrap_or("");
            let id = event["id"].as_str().unwrap_or("");
            match kind {
                "ready" => { let _ = ready_tx.try_send(Ok(())); }
                "fatal" => {
                    let err = match event["error"].as_str() {
                        Some(detail) if !detail.is_empty() => crate::i18n_error::with_detail("TOAST_HOST_FATAL", detail),
                        _ => crate::i18n_error::code("TOAST_HOST_FATAL"),
                    };
                    let _ = ready_tx.try_send(Err(err));
                }
                "accepted" | "failed" => {
                    let error = match event["error"].as_str() {
                        Some(detail) if !detail.is_empty() => crate::i18n_error::with_detail("TOAST_SEND_FAILED", detail),
                        _ => crate::i18n_error::code("TOAST_SEND_FAILED"),
                    };
                    if let Some(tx) = waiting.lock().unwrap_or_else(|e| e.into_inner()).remove(id) {
                        let _ = tx.send(if kind == "accepted" { Ok(()) } else { Err(error) });
                    } else if kind == "failed" {
                        if let Some(service) = handle.try_state::<Arc<crate::world::WorldService>>() {
                            if let Ok(notice) = service.notification_failure(id, error) {
                                let _ = handle.emit("world-notification-update", notice);
                            }
                        }
                    }
                }
                "activated" => if let Some(window) = handle.get_webview_window("main") {
                    let restored = window.unminimize().map_err(|e| e.to_string());
                    let shown = window.show().map_err(|e| e.to_string());
                    let focused = window.set_focus().map_err(|e| e.to_string());
                    if let Some(d) = handle.try_state::<ClientDiagnostics>() {
                        d.record(serde_json::json!({"stage":"notification-window-activate","restored":restored,"shown":shown,"focused":focused}));
                    }
                },
                _ => {}
            }
        }
        alive_flag.store(false, Ordering::Release);
        for (_, tx) in waiting.lock().unwrap_or_else(|e| e.into_inner()).drain() {
            let _ = tx.send(Err(crate::i18n_error::code("TOAST_HOST_EXITED")));
        }
    });
    let result = ready_rx
        .recv_timeout(Duration::from_secs(10))
        .map_err(|e| crate::i18n_error::with_detail("TOAST_INIT_FAILED", e))
        .and_then(|r| r);
    if let Err(error) = result {
        alive.store(false, Ordering::Release);
        let _ = child.kill();
        let _ = child.wait();
        return Err(error);
    }
    Ok(LiveHost { child, input, pending, alive })
}
pub fn register(app: &tauri::AppHandle) -> Result<(), String> {
    if let Some(state) = app.try_state::<HostState>() {
        let is_alive = {
            let mut guard = state.live.lock().unwrap_or_else(|e| e.into_inner());
            guard.as_mut().is_some_and(|h| {
                h.alive.load(Ordering::Acquire) && h.child.try_wait().map(|s| s.is_none()).unwrap_or(false)
            })
        };
        if is_alive || state.shutting_down.load(Ordering::Acquire) { return Ok(()); }
        let live = spawn_host(app)?;
        let mut guard = state.live.lock().unwrap_or_else(|e| e.into_inner());
        if state.shutting_down.load(Ordering::Acquire) {
            let mut live = live;
            live.alive.store(false, Ordering::Release);
            drop(live.input);
            let _ = live.child.kill();
            let _ = live.child.wait();
            return Ok(());
        }
        if let Some(mut old) = guard.replace(live) {
            old.alive.store(false, Ordering::Release);
            drop(old.input);
            let _ = old.child.kill();
            let _ = old.child.wait();
        }
        return Ok(());
    }
    let live = spawn_host(app)?;
    app.manage(HostState { live: Mutex::new(Some(live)), send_lock: Mutex::new(()), shutting_down: AtomicBool::new(false) });
    Ok(())
}
fn build_host_payload(notice: &Notice, sound: bool, icon: &str) -> serde_json::Value {
    serde_json::json!({"id":notice.id,"title":notice.title,"body":notice.body,"icon":icon,"silent":!sound})
}

pub fn send(app: &tauri::AppHandle, notice: &Notice) -> Result<(), String> {send_with_sound(app,notice,true,crate::world_notify::notice_icon(notice))}
pub fn send_with_sound(app: &tauri::AppHandle, notice: &Notice,sound:bool,icon:&str) -> Result<(), String> {
    let state = app
        .try_state::<HostState>()
        .ok_or_else(|| crate::i18n_error::code("TOAST_HOST_NOT_READY"))?;
    let _send_guard = state.send_lock.lock().unwrap_or_else(|e| e.into_inner());
    if state.shutting_down.load(Ordering::Acquire) {
        return Err(crate::i18n_error::code("TOAST_HOST_SHUTTING_DOWN"));
    }
    let needs_respawn = {
        let mut guard = state.live.lock().unwrap_or_else(|e| e.into_inner());
        let alive = guard.as_mut().is_some_and(|h| {
            h.alive.load(Ordering::Acquire) && h.child.try_wait().map(|s| s.is_none()).unwrap_or(false)
        });
        if !alive {
            if let Some(mut old) = guard.take() {
                old.alive.store(false, Ordering::Release);
                drop(old.input);
                let _ = old.child.kill();
                let _ = old.child.wait();
            }
            true
        } else {
            false
        }
    };
    if needs_respawn {
        let new_live = spawn_host(app)?;
        let mut guard = state.live.lock().unwrap_or_else(|e| e.into_inner());
        if state.shutting_down.load(Ordering::Acquire) {
            let mut new_live = new_live;
            new_live.alive.store(false, Ordering::Release);
            drop(new_live.input);
            let _ = new_live.child.kill();
            let _ = new_live.child.wait();
            return Err(crate::i18n_error::code("TOAST_HOST_SHUTTING_DOWN"));
        }
        *guard = Some(new_live);
    }
    let (tx, rx) = mpsc::sync_channel(1);
    let payload = build_host_payload(notice, sound, icon);
    let (pending, write_res) = {
        let mut guard = state.live.lock().unwrap_or_else(|e| e.into_inner());
        let Some(live) = guard.as_mut() else {
            return Err(crate::i18n_error::code("TOAST_HOST_NOT_READY"));
        };
        let pending = Arc::clone(&live.pending);
        pending.lock().unwrap_or_else(|e| e.into_inner()).insert(notice.id.clone(), tx);
        let write_res = writeln!(live.input, "{payload}")
            .map_err(|e| crate::i18n_error::with_detail("TOAST_HOST_IO_FAILED", e));
        if write_res.is_err() {
            live.alive.store(false, Ordering::Release);
        }
        (pending, write_res)
    };
    let result = write_res
        .and_then(|_| {
            rx.recv_timeout(Duration::from_secs(5))
                .map_err(|e| crate::i18n_error::with_detail("TOAST_ACK_TIMEOUT", e))
        })
        .and_then(|r| r);
    pending.lock().unwrap_or_else(|e| e.into_inner()).remove(&notice.id);
    result
}
pub fn shutdown(app: &tauri::AppHandle) {
    if let Some(state) = app.try_state::<HostState>() {
        state.shutting_down.store(true, Ordering::Release);
        let mut guard = state.live.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(mut live) = guard.take() {
            live.alive.store(false, Ordering::Release);
            drop(live.input);
            let _ = live.child.kill();
            let _ = live.child.wait();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{build_host_payload, EMBEDDED_HOST_EXE};
    use crate::world::Notice;

    fn contains_subslice(haystack: &[u8], needle: &[u8]) -> bool {
        !needle.is_empty() && haystack.windows(needle.len()).any(|w| w == needle)
    }

    #[test]
    fn embedded_notification_host_matches_channel_assembly_identity() {
        // .NET PE metadata stores AssemblyName/AssemblyTitle/AssemblyProduct as UTF-8 strings.
        if crate::pre_build::is_pre_build() {
            assert!(contains_subslice(
                EMBEDDED_HOST_EXE,
                b"TennoLedger.Pre.Notifications"
            ));
            assert!(contains_subslice(EMBEDDED_HOST_EXE, b" [Pre]"));
            assert!(contains_subslice(EMBEDDED_HOST_EXE, b"TennoLedger Pre"));
        } else {
            assert!(contains_subslice(
                EMBEDDED_HOST_EXE,
                b"TennoLedger.Notifications"
            ));
            assert!(!contains_subslice(
                EMBEDDED_HOST_EXE,
                b"TennoLedger.Pre.Notifications"
            ));
            assert!(!contains_subslice(EMBEDDED_HOST_EXE, b" [Pre]"));
        }
    }

    #[test]
    fn host_payload_inverts_sound_into_silent_and_preserves_fields() {
        let notice = Notice {
            id: "notice-42".into(),
            title: "Arbitration Alert".into(),
            body: "Defense on Hyf".into(),
            created_at: "2026-11-01T00:00:00Z".into(),
            kind: "arbitration".into(),
            delivery_error: None,
            system_state: None,
        };
        let audible = build_host_payload(&notice, true, "vitus");
        assert_eq!(audible["id"], "notice-42");
        assert_eq!(audible["title"], "Arbitration Alert");
        assert_eq!(audible["body"], "Defense on Hyf");
        assert_eq!(audible["icon"], "vitus");
        assert_eq!(audible["silent"], false);

        let muted = build_host_payload(&notice, false, "axi");
        assert_eq!(muted["icon"], "axi");
        assert_eq!(muted["silent"], true);
    }
}
