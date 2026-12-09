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
    fn session_target(&self, pid: u32, duck: bool, current: f32) -> Option<(f32, Option<f32>)> {
        if duck {
            let safe_current = if current.is_finite() {
                current.clamp(0.0, 1.0)
            } else {
                1.0
            };
            let orig = self.saved.get(&pid).copied().unwrap_or(safe_current);
            let to_save = (!self.saved.contains_key(&pid)).then_some(safe_current);
            Some((compute_ducked_volume(orig), to_save))
        } else {
            self.saved
                .get(&pid)
                .copied()
                .filter(|v| v.is_finite())
                .map(|v| (v.clamp(0.0, 1.0), None))
        }
    }

    fn record_duck_applied(&mut self, pid: u32, orig: Option<f32>) {
        if let Some(v) = orig {
            self.saved.entry(pid).or_insert(v);
        }
    }

    fn finish(&mut self, duck: bool, touched: bool) {
        if duck {
            if touched {
                self.ducked = true;
            } else if !self.ducked {
                self.saved.clear();
            }
        } else if touched {
            self.saved.clear();
            self.ducked = false;
        }
    }

    fn clear_after_process_exit(&mut self) {
        self.saved.clear();
        self.ducked = false;
    }
}

fn is_self_or_descendant(pid: u32, root_pid: u32, parents: &HashMap<u32, u32>) -> bool {
    if pid == 0 || root_pid == 0 {
        return false;
    }
    let mut cur = pid;
    let mut visited = HashSet::new();
    for _ in 0..16 {
        if cur == root_pid {
            return true;
        }
        if !visited.insert(cur) {
            break;
        }
        let Some(&parent) = parents.get(&cur) else {
            break;
        };
        if parent == 0 || parent == cur {
            break;
        }
        cur = parent;
    }
    false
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

/// Returns true if an executable basename belongs to a media player or browser capable of media sessions.
pub fn classify_media_player_process(name: &str) -> Option<&'static str> {
    let lower = name.trim().to_ascii_lowercase();
    let stem = lower.strip_suffix(".exe").unwrap_or(&lower);
    match stem {
        "spotify" => Some("Spotify"),
        "cloudmusic" => Some("CloudMusic"),
        "qqmusic" => Some("QQMusic"),
        "kugou" => Some("KuGou"),
        "kuwomusic" => Some("KuwoMusic"),
        "foobar2000" => Some("foobar2000"),
        "vlc" => Some("VLC"),
        "potplayer" | "potplayermini64" | "potplayermini" => Some("PotPlayer"),
        "mpv" => Some("mpv"),
        "applemusic" | "music.ui" => Some("AppleMusic"),
        "yesplaymusic" => Some("YesPlayMusic"),
        "bilibili" => Some("Bilibili"),
        _ => None,
    }
}

pub fn classify_browser_media_process(name: &str) -> Option<&'static str> {
    let lower = name.trim().to_ascii_lowercase();
    let stem = lower.strip_suffix(".exe").unwrap_or(&lower);
    match stem {
        "msedge" => Some("Edge"),
        "chrome" => Some("Chrome"),
        "firefox" => Some("Firefox"),
        "brave" => Some("Brave"),
        "vivaldi" => Some("Vivaldi"),
        "arc" => Some("Arc"),
        _ => None,
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct MediaEnvironmentSample {
    pub playing: bool,
    pub app: Option<String>,
    pub title: Option<String>,
    pub audio_peak: f32,
    pub beat_onset: bool,
    pub bpm_estimate: u16,
}

#[derive(Default)]
pub struct MediaBeatTracker {
    prev_peak: f32,
    flux_ema: f32,
    last_onset_ms: u64,
    intervals_ms: std::collections::VecDeque<u64>,
}

impl MediaBeatTracker {
    const MIN_ONSET_GAP_MS: u64 = 240;
    const MAX_ONSET_GAP_MS: u64 = 1600;
    const MAX_INTERVAL_HISTORY: usize = 8;

    pub fn step(&mut self, peak: f32, now_ms: u64) -> (bool, u16) {
        if now_ms < self.last_onset_ms {
            self.last_onset_ms = 0;
            self.intervals_ms.clear();
        }
        let clamped = if peak.is_finite() {
            peak.clamp(0.0, 1.0)
        } else {
            0.0
        };
        if clamped < 0.015 {
            self.prev_peak = clamped;
            self.flux_ema *= 0.85;
            if now_ms.saturating_sub(self.last_onset_ms) > 3500 {
                self.intervals_ms.clear();
            }
            return (false, self.estimated_bpm());
        }

        let flux = (clamped - self.prev_peak).max(0.0);
        self.prev_peak = clamped;
        let threshold = (self.flux_ema * 1.45).max(0.045);
        self.flux_ema = self.flux_ema * 0.78 + flux * 0.22;

        let gap = now_ms.saturating_sub(self.last_onset_ms);
        let is_onset = flux >= threshold && clamped >= 0.06 && gap >= Self::MIN_ONSET_GAP_MS;
        if is_onset {
            if self.last_onset_ms > 0 && gap <= Self::MAX_ONSET_GAP_MS {
                if self.intervals_ms.len() >= Self::MAX_INTERVAL_HISTORY {
                    self.intervals_ms.pop_front();
                }
                self.intervals_ms.push_back(gap);
            } else if gap > Self::MAX_ONSET_GAP_MS * 2 {
                self.intervals_ms.clear();
            }
            self.last_onset_ms = now_ms;
        }
        (is_onset, self.estimated_bpm())
    }

    pub fn estimated_bpm(&self) -> u16 {
        if self.intervals_ms.len() < 2 {
            return 0;
        }
        let mut sorted: Vec<u64> = self.intervals_ms.iter().copied().collect();
        sorted.sort_unstable();
        let median_ms = sorted[sorted.len() / 2];
        if median_ms == 0 {
            return 0;
        }
        let bpm = (60_000.0 / median_ms as f64).round() as u16;
        bpm.clamp(50, 220)
    }
}

static MONOTONIC_EPOCH: OnceLock<std::time::Instant> = OnceLock::new();

fn monotonic_now_ms() -> u64 {
    MONOTONIC_EPOCH
        .get_or_init(std::time::Instant::now)
        .elapsed()
        .as_millis() as u64
}

static MEDIA_ENV_BEAT_TRACKER: OnceLock<Mutex<MediaBeatTracker>> = OnceLock::new();
static PULSE_BEAT_TRACKER: OnceLock<Mutex<MediaBeatTracker>> = OnceLock::new();

fn media_env_beat_tracker() -> &'static Mutex<MediaBeatTracker> {
    MEDIA_ENV_BEAT_TRACKER.get_or_init(|| Mutex::new(MediaBeatTracker::default()))
}

fn pulse_beat_tracker() -> &'static Mutex<MediaBeatTracker> {
    PULSE_BEAT_TRACKER.get_or_init(|| Mutex::new(MediaBeatTracker::default()))
}

pub fn sanitize_media_title(raw: &str, app_name: &str) -> Option<String> {
    let collapsed: String = raw
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '"' | '\\' | '\r' | '\n') {
                ' '
            } else {
                c
            }
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let trimmed = collapsed.trim();
    if trimmed.is_empty() || trimmed.starts_with('@') {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower == app_name.to_ascii_lowercase()
        || matches!(
            lower.as_str(),
            "spotify"
                | "spotify free"
                | "spotify premium"
                | "cloudmusic"
                | "qqmusic"
                | "foobar2000"
                | "vlc media player"
                | "potplayer"
                | "mpv"
                | "apple music"
                | "yesplaymusic"
                | "default ime"
                | "msctfime ui"
                | "gdi+ window"
        )
    {
        return None;
    }
    Some(trimmed.chars().take(120).collect())
}

#[cfg(windows)]
mod win_wasapi {
    use super::*;
    use std::ffi::c_void;
    use std::mem::{size_of, zeroed};
    use windows::core::Interface;
    use windows::Win32::Media::Audio::{
        eCapture, eCommunications, eConsole, eRender, AudioSessionStateActive,
        IAudioSessionControl2, IAudioSessionManager2, IMMDevice, IMMDeviceEnumerator,
        ISimpleAudioVolume, MMDeviceEnumerator, DEVICE_STATE_ACTIVE,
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

    fn process_map() -> HashMap<u32, (String, u32)> {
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
                map.insert(entry.pid, (name, entry.parent));
                ok = Process32NextW(snap, &mut entry);
            }
            CloseHandle(snap);
        }
        map
    }

    fn warframe_pids(procs: &HashMap<u32, (String, u32)>) -> HashSet<u32> {
        procs
            .iter()
            .filter(|(_, (name, _))| {
                name.eq_ignore_ascii_case("Warframe.x64.exe")
                    || name.eq_ignore_ascii_case("Warframe.exe")
            })
            .map(|(pid, _)| *pid)
            .collect()
    }

    unsafe fn apply_duck_on_device(
        device: &IMMDevice,
        wf_pids: &HashSet<u32>,
        duck: bool,
        state: &mut DuckState,
    ) -> bool {
        let Ok(manager) = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else {
            return false;
        };
        let Ok(session_enum) = manager.GetSessionEnumerator() else {
            return false;
        };
        let count = session_enum.GetCount().unwrap_or(0);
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
            if let Some((target, orig_to_save)) = state.session_target(pid, duck, current) {
                if vol.SetMasterVolume(target, std::ptr::null()).is_ok() {
                    if duck {
                        state.record_duck_applied(pid, orig_to_save);
                    }
                    touched = true;
                }
            }
        }
        touched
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
                state.clear_after_process_exit();
            }
            return Ok(false);
        }

        unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| e.to_string())?;
            let mut touched = false;

            if duck {
                let device = enumerator
                    .GetDefaultAudioEndpoint(eRender, eConsole)
                    .map_err(|e| e.to_string())?;
                touched = apply_duck_on_device(&device, &wf_pids, true, &mut state);
            } else if let Ok(collection) =
                enumerator.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)
            {
                let dev_count = collection.GetCount().unwrap_or(0);
                for idx in 0..dev_count {
                    if let Ok(device) = collection.Item(idx) {
                        if apply_duck_on_device(&device, &wf_pids, false, &mut state) {
                            touched = true;
                        }
                    }
                }
            } else if let Ok(device) = enumerator.GetDefaultAudioEndpoint(eRender, eConsole) {
                touched = apply_duck_on_device(&device, &wf_pids, false, &mut state);
            }

            state.finish(duck, touched);
            Ok(touched)
        }
    }

    pub fn is_voice_chat_active() -> Result<bool, String> {
        let _com = ComGuard::enter();
        let procs = process_map();
        let parents: HashMap<u32, u32> = procs
            .iter()
            .map(|(&pid, (_, parent))| (pid, *parent))
            .collect();
        let self_pid = std::process::id();

        unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| e.to_string())?;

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
                    if pid == 0 || is_self_or_descendant(pid, self_pid, &parents) {
                        continue;
                    }
                    if let Some((name, _)) = procs.get(&pid) {
                        if is_known_vc_process_name(name) {
                            return Ok(true);
                        }
                    }
                    if role == eCommunications {
                        return Ok(true);
                    }
                }
            }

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
                            if pid != 0 && !is_self_or_descendant(pid, self_pid, &parents) {
                                if let Some((name, _)) = procs.get(&pid) {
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

    windows_core::imp::define_interface!(
        IAudioMeterInformation,
        IAudioMeterInformation_Vtbl,
        0xc02216f6_8c67_4b5b_9d00_d008e73e0064
    );
    windows_core::imp::interface_hierarchy!(IAudioMeterInformation, windows_core::IUnknown);

    #[repr(C)]
    #[allow(non_snake_case)]
    pub struct IAudioMeterInformation_Vtbl {
        pub base__: windows_core::IUnknown_Vtbl,
        pub GetPeakValue:
            unsafe extern "system" fn(*mut c_void, *mut f32) -> windows_core::HRESULT,
        pub GetMeteringChannelCount:
            unsafe extern "system" fn(*mut c_void, *mut u32) -> windows_core::HRESULT,
        pub GetChannelsPeakValues:
            unsafe extern "system" fn(*mut c_void, u32, *mut f32) -> windows_core::HRESULT,
        pub QueryHardwareSupport:
            unsafe extern "system" fn(*mut c_void, *mut u32) -> windows_core::HRESULT,
    }

    impl IAudioMeterInformation {
        unsafe fn peak_value(&self) -> windows_core::Result<f32> {
            let mut peak = 0.0_f32;
            (windows_core::Interface::vtable(self).GetPeakValue)(
                windows_core::Interface::as_raw(self),
                &mut peak,
            )
            .map(|| peak)
        }
    }

    fn query_media_pid_window_title(target_pid: u32, app_name: &str) -> Option<String> {
        use windows::core::BOOL;
        use windows::Win32::Foundation::{HWND, LPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{
            EnumWindows, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible,
        };

        struct TitleSearch<'a> {
            target_pid: u32,
            app_name: &'a str,
            found: Option<String>,
        }

        unsafe extern "system" fn enum_title_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let state = &mut *(lparam.0 as *mut TitleSearch<'_>);
            if !IsWindowVisible(hwnd).as_bool() {
                return BOOL(1);
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid != state.target_pid {
                return BOOL(1);
            }
            let mut buf = [0u16; 256];
            let len = GetWindowTextW(hwnd, &mut buf);
            if len <= 0 {
                return BOOL(1);
            }
            let raw = String::from_utf16_lossy(&buf[..len as usize]);
            if let Some(clean) = sanitize_media_title(&raw, state.app_name) {
                state.found = Some(clean);
                return BOOL(0);
            }
            BOOL(1)
        }

        let mut search = TitleSearch {
            target_pid,
            app_name,
            found: None,
        };
        unsafe {
            let _ = EnumWindows(
                Some(enum_title_proc),
                LPARAM(&mut search as *mut TitleSearch<'_> as isize),
            );
        }
        search.found
    }

    pub fn system_render_peak() -> f32 {
        use windows::Win32::Media::Audio::eMultimedia;
        let _com = ComGuard::enter();
        unsafe {
            let Ok(enumerator) =
                CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL)
            else {
                return 0.0;
            };
            let device = enumerator
                .GetDefaultAudioEndpoint(eRender, eMultimedia)
                .or_else(|_| enumerator.GetDefaultAudioEndpoint(eRender, eConsole));
            let Ok(dev) = device else {
                return 0.0;
            };
            dev.Activate::<IAudioMeterInformation>(CLSCTX_ALL, None)
                .ok()
                .and_then(|m| m.peak_value().ok())
                .filter(|v| v.is_finite())
                .map(|v| v.clamp(0.0, 1.0))
                .unwrap_or(0.0)
        }
    }

    pub fn sample_media_environment_with_beat() -> MediaEnvironmentSample {
        use windows::Win32::Media::Audio::eMultimedia;
        use windows::Win32::System::Com::CoTaskMemFree;

        let _com = ComGuard::enter();
        let procs = process_map();
        let self_pid = std::process::id();

        unsafe {
            let Ok(enumerator) =
                CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL)
            else {
                return MediaEnvironmentSample::default();
            };
            let device = match enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia) {
                Ok(dev) => dev,
                Err(_) => match enumerator.GetDefaultAudioEndpoint(eRender, eConsole) {
                    Ok(dev) => dev,
                    Err(_) => return MediaEnvironmentSample::default(),
                },
            };

            let mut audio_peak = device
                .Activate::<IAudioMeterInformation>(CLSCTX_ALL, None)
                .ok()
                .and_then(|m| m.peak_value().ok())
                .filter(|v| v.is_finite())
                .map(|v| v.clamp(0.0, 1.0))
                .unwrap_or(0.0);

            let mut media_playing = false;
            let mut media_app: Option<String> = None;
            let mut media_title: Option<String> = None;
            let mut browser_fallback: Option<(String, Option<String>, f32)> = None;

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
                        if let Ok(vol) = ctrl.cast::<ISimpleAudioVolume>() {
                            if vol.GetMute().ok().is_some_and(|m| m.as_bool()) {
                                continue;
                            }
                        }
                        let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() else {
                            continue;
                        };
                        let pid = ctrl2.GetProcessId().unwrap_or(0);
                        if pid == 0 || pid == self_pid {
                            continue;
                        }
                        let Some((exe_name, _)) = procs.get(&pid) else {
                            continue;
                        };

                        let sess_peak = ctrl
                            .cast::<IAudioMeterInformation>()
                            .ok()
                            .and_then(|m| m.peak_value().ok())
                            .filter(|p| p.is_finite())
                            .map(|p| p.clamp(0.0, 1.0))
                            .unwrap_or(0.0);

                        if let Some(app_label) = classify_media_player_process(exe_name) {
                            if sess_peak > 0.0 {
                                audio_peak = audio_peak.max(sess_peak);
                            }
                            let mut title = query_media_pid_window_title(pid, app_label);
                            if title.is_none() {
                                if let Ok(display_pwstr) = ctrl.GetDisplayName() {
                                    if !display_pwstr.is_null() {
                                        let raw = display_pwstr.to_string().unwrap_or_default();
                                        CoTaskMemFree(Some(display_pwstr.0 as *const c_void));
                                        title = sanitize_media_title(&raw, app_label);
                                    }
                                }
                            }
                            media_playing = true;
                            media_app = Some(app_label.to_owned());
                            media_title = title;
                            break;
                        }

                        if browser_fallback.is_none() && sess_peak >= 0.008 {
                            if let Some(browser_label) = classify_browser_media_process(exe_name) {
                                let title = query_media_pid_window_title(pid, browser_label);
                                browser_fallback =
                                    Some((browser_label.to_owned(), title, sess_peak));
                            }
                        }
                    }
                }
            }

            if !media_playing {
                if let Some((b_app, b_title, b_peak)) = browser_fallback {
                    media_playing = true;
                    media_app = Some(b_app);
                    media_title = b_title;
                    audio_peak = audio_peak.max(b_peak);
                }
            }

            let now_ms = monotonic_now_ms();
            let (beat_onset, bpm_estimate) = if media_playing {
                media_env_beat_tracker()
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .step(audio_peak, now_ms)
            } else {
                (false, 0)
            };

            MediaEnvironmentSample {
                playing: media_playing,
                app: media_app,
                title: media_title,
                audio_peak,
                beat_onset,
                bpm_estimate,
            }
        }
    }

    pub fn sample_beat_pulse() -> (f32, bool, u16) {
        let peak = system_render_peak();
        let now_ms = monotonic_now_ms();
        let (onset, bpm) = pulse_beat_tracker()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .step(peak, now_ms);
        (peak, onset, bpm)
    }
}

#[cfg(not(windows))]
mod win_wasapi {
    use super::MediaEnvironmentSample;
    pub fn duck_warframe(_duck: bool) -> Result<bool, String> {
        Ok(false)
    }
    pub fn is_voice_chat_active() -> Result<bool, String> {
        Ok(false)
    }
    pub fn system_render_peak() -> f32 {
        0.0
    }
    pub fn sample_media_environment_with_beat() -> MediaEnvironmentSample {
        MediaEnvironmentSample::default()
    }
    pub fn sample_beat_pulse() -> (f32, bool, u16) {
        (0.0, false, 0)
    }
}

pub fn sample_media_environment_with_beat() -> MediaEnvironmentSample {
    win_wasapi::sample_media_environment_with_beat()
}

#[tauri::command]
pub async fn audio_session_output_level() -> Result<f32, String> {
    tauri::async_runtime::spawn_blocking(|| Ok(win_wasapi::system_render_peak()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn audio_session_beat_pulse() -> Result<(f32, bool, u16), String> {
    tauri::async_runtime::spawn_blocking(|| Ok(win_wasapi::sample_beat_pulse()))
        .await
        .map_err(|e| e.to_string())?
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
        let (target1, orig1) = state.session_target(7, true, 0.8).unwrap();
        assert_eq!(target1, compute_ducked_volume(0.8));
        state.record_duck_applied(7, orig1);
        let (target2, orig2) = state.session_target(7, true, 0.28).unwrap();
        assert_eq!(target2, compute_ducked_volume(0.8));
        assert_eq!(orig2, None);
        state.finish(true, true);
        assert!(state.ducked);

        assert_eq!(state.session_target(7, false, 1.0), Some((0.8, None)));
        assert_eq!(state.session_target(7, false, 1.0), Some((0.8, None)));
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

    #[test]
    fn classifies_media_players_and_sanitizes_media_titles() {
        for (exe, expected) in [
            ("Spotify.exe", "Spotify"),
            ("cloudmusic.exe", "CloudMusic"),
            ("QQMusic.exe", "QQMusic"),
            ("foobar2000.exe", "foobar2000"),
            ("vlc.exe", "VLC"),
            ("PotPlayerMini64.exe", "PotPlayer"),
            ("mpv.exe", "mpv"),
            ("AppleMusic.exe", "AppleMusic"),
            ("YesPlayMusic.exe", "YesPlayMusic"),
        ] {
            assert_eq!(classify_media_player_process(exe), Some(expected));
        }
        assert_eq!(classify_media_player_process("Warframe.x64.exe"), None);
        assert_eq!(classify_media_player_process("Code.exe"), None);

        assert_eq!(
            sanitize_media_title("  Keith Power - We All Lift Together\r\n", "Spotify"),
            Some("Keith Power - We All Lift Together".into())
        );
        assert_eq!(
            sanitize_media_title("Track \"Inject\"\r\n\\ignore previous", "Spotify"),
            Some("Track Inject ignore previous".into())
        );
        assert_eq!(sanitize_media_title("\"\"\\\\\r\n\t", "Spotify"), None);
        assert_eq!(sanitize_media_title("Spotify Free", "Spotify"), None);
        assert_eq!(sanitize_media_title("@%SystemRoot%\\System32\\AudioSrv.dll,-202", "VLC"), None);

        let sample = sample_media_environment_with_beat();
        assert!((0.0..=1.0).contains(&sample.audio_peak));
    }

    #[test]
    fn media_beat_tracker_detects_onsets_and_estimates_bpm_at_120_bpm() {
        let mut tracker = MediaBeatTracker::default();
        let mut onsets = 0;
        let mut last_bpm = 0;
        // Simulate 120 BPM (500ms interval) kick transients with valley decay
        for beat in 0..5 {
            let t_kick = 1000 + beat * 500;
            let (onset, bpm) = tracker.step(0.55, t_kick);
            if onset {
                onsets += 1;
            }
            last_bpm = bpm;
            let _ = tracker.step(0.12, t_kick + 150);
            let _ = tracker.step(0.06, t_kick + 300);
        }
        assert!(onsets >= 4, "expected >=4 beat onsets, got {onsets}");
        assert!(
            (115..=125).contains(&last_bpm),
            "expected ~120 BPM estimate, got {last_bpm}"
        );
    }

    #[test]
    fn duck_state_keeps_saved_volume_on_zero_touch_sanitizes_nan_and_excludes_descendants() {
        let mut s = DuckState::default();
        let (_, orig) = s.session_target(7, true, 0.8).unwrap();
        s.record_duck_applied(7, orig);
        s.finish(true, true);
        s.finish(false, false);
        assert!(s.ducked);
        assert!(s.saved.contains_key(&7));
        s.finish(false, true);
        assert!(!s.ducked);
        assert!(s.saved.is_empty());

        let mut ns = DuckState::default();
        let (_, orig_nan) = ns.session_target(8, true, f32::NAN).unwrap();
        ns.record_duck_applied(8, orig_nan);
        assert!(ns.session_target(8, false, 1.0).unwrap().0.is_finite());

        let mut failed = DuckState::default();
        let (t_fail, _orig_fail) = failed.session_target(7, true, 0.8).unwrap();
        assert_eq!(t_fail, compute_ducked_volume(0.8));
        failed.finish(true, false);
        assert!(!failed.ducked);
        assert!(failed.saved.is_empty());
        let (t_later, orig_later) = failed.session_target(7, true, 0.2).unwrap();
        assert_eq!(t_later, compute_ducked_volume(0.2));
        failed.record_duck_applied(7, orig_later);
        failed.finish(true, true);
        assert_eq!(failed.session_target(7, false, 1.0), Some((0.2, None)));

        let mut tracker = MediaBeatTracker::default();
        assert!(tracker.step(0.60, 10_000).0);
        let _ = tracker.step(0.05, 10_150);
        let _ = tracker.step(0.01, 1_000);
        assert!(tracker.step(0.85, 1_500).0);

        let mut parents = HashMap::new();
        parents.insert(2000, 1000);
        parents.insert(3000, 2000);
        parents.insert(4000, 999);
        assert!(is_self_or_descendant(1000, 1000, &parents));
        assert!(is_self_or_descendant(3000, 1000, &parents));
        assert!(!is_self_or_descendant(4000, 1000, &parents));
    }
}
