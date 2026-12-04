//! Windows WASAPI audio session controller for TennoLedger:
//! - Softly attenuates (`duck`) `Warframe.x64.exe` / `Warframe.exe` render volume while Ordis speaks
//!   and cleanly restores original volume on stop or application exit.
//! - Detects active voice-chat sessions (Discord, TeamSpeak, KOOK, Mumble, etc. or active
//!   communications capture streams) so Ordis can auto-mute during squad comms.

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};

const DUCK_ATTENUATION: f32 = 0.35;
const MIN_DUCKED_VOLUME: f32 = 0.05;

#[derive(Default)]
struct DuckState {
    ducked: bool,
    saved: HashMap<u32, f32>,
}

impl DuckState {
    /// Volume to apply to one Warframe session, or None to leave it alone.
    fn session_target(&mut self, pid: u32, duck: bool, current: f32) -> Option<f32> {
        if duck {
            let orig = *self.saved.entry(pid).or_insert(current);
            Some(compute_ducked_volume(orig))
        } else {
            self.saved.get(&pid).map(|v| v.clamp(0.0, 1.0))
        }
    }

    fn finish(&mut self, duck: bool, touched: bool) {
        if duck {
            if touched {
                self.ducked = true;
            }
        } else {
            self.saved.clear();
            self.ducked = false;
        }
    }
}

static DUCK_STATE: OnceLock<Mutex<DuckState>> = OnceLock::new();

fn duck_state() -> &'static Mutex<DuckState> {
    DUCK_STATE.get_or_init(|| Mutex::new(DuckState::default()))
}

/// Pure helper computing attenuated session volume while preserving audibility.
pub fn compute_ducked_volume(original: f32) -> f32 {
    if !original.is_finite() || original <= 0.0 {
        return 0.0;
    }
    let clamped = original.clamp(0.0, 1.0);
    (clamped * DUCK_ATTENUATION).clamp(MIN_DUCKED_VOLUME.min(clamped), clamped)
}

/// Returns true if an executable basename belongs to a common squad voice-chat application.
pub fn is_known_vc_process_name(name: &str) -> bool {
    let lower = name.trim().to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "discord.exe"
            | "discordptb.exe"
            | "discordcanary.exe"
            | "ts3client_win64.exe"
            | "ts3client_win32.exe"
            | "ts5client_win64.exe"
            | "teamspeak.exe"
            | "mumble.exe"
            | "kook.exe"
            | "oopz.exe"
            | "yy.exe"
            | "teams.exe"
            | "ms-teams.exe"
            | "zoom.exe"
            | "ventrilo.exe"
            | "guilded.exe"
    )
}

#[cfg(windows)]
mod win_wasapi {
    use super::*;
    use std::ffi::c_void;
    use std::mem::{size_of, zeroed};
    use windows::core::Interface;
    use windows::Win32::Media::Audio::{
        eCapture, eCommunications, eConsole, eRender, AudioSessionStateActive,
        IAudioSessionControl2, IAudioSessionManager2, IMMDeviceEnumerator, ISimpleAudioVolume,
        MMDeviceEnumerator,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
    };

    struct ComGuard(bool);
    impl ComGuard {
        fn enter() -> Self {
            let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            // Call CoUninitialize only if CoInitializeEx returned S_OK or S_FALSE.
            Self(hr.is_ok())
        }
    }
    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.0 {
                unsafe {
                    CoUninitialize();
                }
            }
        }
    }

    fn process_map() -> HashMap<u32, String> {
        type Handle = *mut c_void;
        #[repr(C)]
        struct Entry {
            size: u32,
            usage: u32,
            pid: u32,
            heap: usize,
            module: u32,
            threads: u32,
            parent: u32,
            priority: i32,
            flags: u32,
            exe: [u16; 260],
        }
        #[link(name = "kernel32")]
        extern "system" {
            fn CreateToolhelp32Snapshot(flags: u32, pid: u32) -> Handle;
            fn Process32FirstW(h: Handle, e: *mut Entry) -> i32;
            fn Process32NextW(h: Handle, e: *mut Entry) -> i32;
            fn CloseHandle(h: Handle) -> i32;
        }
        let mut map = HashMap::new();
        unsafe {
            let snap = CreateToolhelp32Snapshot(2, 0);
            if snap as isize == -1 {
                return map;
            }
            let mut entry: Entry = zeroed();
            entry.size = size_of::<Entry>() as u32;
            let mut ok = Process32FirstW(snap, &mut entry);
            while ok != 0 {
                let len = entry.exe.iter().position(|c| *c == 0).unwrap_or(260);
                let name = String::from_utf16_lossy(&entry.exe[..len]);
                map.insert(entry.pid, name);
                ok = Process32NextW(snap, &mut entry);
            }
            CloseHandle(snap);
        }
        map
    }

    fn warframe_pids(procs: &HashMap<u32, String>) -> HashSet<u32> {
        procs
            .iter()
            .filter(|(_, name)| {
                name.eq_ignore_ascii_case("Warframe.x64.exe")
                    || name.eq_ignore_ascii_case("Warframe.exe")
            })
            .map(|(pid, _)| *pid)
            .collect()
    }

    pub fn duck_warframe(duck: bool) -> Result<bool, String> {
        let mut state = duck_state().lock().unwrap_or_else(|e| e.into_inner());
        if !duck && !state.ducked {
            return Ok(false);
        }

        let _com = ComGuard::enter();
        let wf_pids = warframe_pids(&process_map());
        if wf_pids.is_empty() {
            if !duck {
                state.finish(false, false);
            }
            return Ok(false);
        }

        unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| e.to_string())?;
            let device = enumerator
                .GetDefaultAudioEndpoint(eRender, eConsole)
                .map_err(|e| e.to_string())?;
            let manager: IAudioSessionManager2 = device
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| e.to_string())?;
            let session_enum = manager.GetSessionEnumerator().map_err(|e| e.to_string())?;
            let count = session_enum.GetCount().map_err(|e| e.to_string())?;

            let mut touched = false;

            for i in 0..count {
                let Ok(ctrl) = session_enum.GetSession(i) else {
                    continue;
                };
                let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() else {
                    continue;
                };
                let Ok(pid) = ctrl2.GetProcessId() else {
                    continue;
                };
                if !wf_pids.contains(&pid) {
                    continue;
                }
                let Ok(vol) = ctrl.cast::<ISimpleAudioVolume>() else {
                    continue;
                };
                let current = if duck {
                    vol.GetMasterVolume().unwrap_or(1.0)
                } else {
                    1.0
                };
                if let Some(target) = state.session_target(pid, duck, current) {
                    let _ = vol.SetMasterVolume(target, std::ptr::null());
                    touched = true;
                }
            }

            state.finish(duck, touched);
            Ok(touched)
        }
    }

    pub fn is_voice_chat_active() -> Result<bool, String> {
        let _com = ComGuard::enter();
        let procs = process_map();
        let self_pid = std::process::id();

        unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| e.to_string())?;

            // 1. Check active microphone capture sessions (Communications & Console endpoints).
            for role in [eCommunications, eConsole] {
                let Ok(device) = enumerator.GetDefaultAudioEndpoint(eCapture, role) else {
                    continue;
                };
                let Ok(manager) = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else {
                    continue;
                };
                let Ok(session_enum) = manager.GetSessionEnumerator() else {
                    continue;
                };
                let count = session_enum.GetCount().unwrap_or(0);
                for i in 0..count {
                    let Ok(ctrl) = session_enum.GetSession(i) else {
                        continue;
                    };
                    let Ok(state) = ctrl.GetState() else {
                        continue;
                    };
                    if state != AudioSessionStateActive {
                        continue;
                    }
                    let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() else {
                        continue;
                    };
                    let pid = ctrl2.GetProcessId().unwrap_or(0);
                    if pid == 0 || pid == self_pid {
                        continue;
                    }
                    if let Some(name) = procs.get(&pid) {
                        if is_known_vc_process_name(name) {
                            return Ok(true);
                        }
                    }
                    // Any active non-self process capturing on the default Communications mic counts.
                    if role == eCommunications {
                        return Ok(true);
                    }
                }
            }

            // 2. Also check active communications render sessions from known VC apps
            // (e.g., user is listening to Discord voice channel on push-to-talk).
            if let Ok(device) = enumerator.GetDefaultAudioEndpoint(eRender, eCommunications) {
                if let Ok(manager) = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) {
                    if let Ok(session_enum) = manager.GetSessionEnumerator() {
                        let count = session_enum.GetCount().unwrap_or(0);
                        for i in 0..count {
                            let Ok(ctrl) = session_enum.GetSession(i) else {
                                continue;
                            };
                            if ctrl.GetState().ok() != Some(AudioSessionStateActive) {
                                continue;
                            }
                            let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() else {
                                continue;
                            };
                            let pid = ctrl2.GetProcessId().unwrap_or(0);
                            if pid != 0 && pid != self_pid {
                                if let Some(name) = procs.get(&pid) {
                                    if is_known_vc_process_name(name) {
                                        return Ok(true);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        Ok(false)
    }
}

#[cfg(not(windows))]
mod win_wasapi {
    pub fn duck_warframe(_duck: bool) -> Result<bool, String> {
        Ok(false)
    }
    pub fn is_voice_chat_active() -> Result<bool, String> {
        Ok(false)
    }
}

pub fn restore_on_exit() {
    let _ = win_wasapi::duck_warframe(false);
}

#[tauri::command]
pub async fn audio_session_duck(duck: bool) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || win_wasapi::duck_warframe(duck))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn audio_session_vc_active() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(win_wasapi::is_voice_chat_active)
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ducked_volume_attenuates_smoothly_and_respects_bounds() {
        assert!((compute_ducked_volume(1.0) - 0.35).abs() < 1e-5);
        assert!((compute_ducked_volume(0.5) - 0.175).abs() < 1e-5);
        assert!((compute_ducked_volume(0.1) - 0.05).abs() < 1e-5);
        assert!((compute_ducked_volume(0.02) - 0.02).abs() < 1e-5);
        assert_eq!(compute_ducked_volume(0.0), 0.0);
        assert_eq!(compute_ducked_volume(f32::NAN), 0.0);
    }

    #[test]
    fn restore_applies_to_every_session_of_same_pid() {
        let mut state = DuckState::default();
        assert_eq!(state.session_target(7, true, 0.8), Some(compute_ducked_volume(0.8)));
        assert_eq!(state.session_target(7, true, 0.28), Some(compute_ducked_volume(0.8)));
        state.finish(true, true);
        assert!(state.ducked);

        assert_eq!(state.session_target(7, false, 1.0), Some(0.8));
        assert_eq!(state.session_target(7, false, 1.0), Some(0.8));
        assert_eq!(state.session_target(9, false, 1.0), None);
        state.finish(false, true);
        assert!(!state.ducked);
        assert!(state.saved.is_empty());
    }

    #[test]
    fn duck_without_sessions_does_not_mark_ducked() {
        let mut state = DuckState::default();
        state.finish(true, false);
        assert!(!state.ducked);
    }

    #[test]
    fn recognizes_known_voice_chat_executables() {
        for vc in [
            "Discord.exe",
            "DiscordPTB.exe",
            "ts3client_win64.exe",
            "KOOK.exe",
            "mumble.exe",
            "Oopz.exe",
        ] {
            assert!(is_known_vc_process_name(vc), "expected VC process {vc}");
        }
        for other in ["Warframe.x64.exe", "chrome.exe", "myframe-desktop.exe", ""] {
            assert!(!is_known_vc_process_name(other), "unexpected VC process {other}");
        }
    }
}
