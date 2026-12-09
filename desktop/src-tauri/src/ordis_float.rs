//! Always-on-top transparent desktop floating companion window (`ordis-float`).
//! Allows Cephalon Ordis to float freely across the entire virtual desktop (all monitors),
//! independent of the main TennoLedger window bounds or minimized state.

use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicIsize, AtomicU32, AtomicU64, AtomicU8, Ordering};
use tauri::{Emitter, Manager};

pub const ORDIS_WINDOW_LABEL: &str = "ordis-float";
const DEFAULT_COMPACT_LOGICAL_SIZE: f64 = 162.0;
const MIN_WINDOW_PHYS_SIZE: u32 = 64;
const MAX_WINDOW_PHYS_SIZE: u32 = 8192;
const DEFAULT_EDGE_MARGIN_LOGICAL: f64 = 16.0;
const MIN_DESKTOP_WINDOW_WIDTH: i32 = 200;
const MIN_DESKTOP_WINDOW_HEIGHT: i32 = 120;
const MAX_DESKTOP_WINDOW_EDGES: usize = 12;
const OFFSCREEN_COORD_LIMIT: i32 = 16_000;

const SHORTCUT_OFF: u8 = 0;
const SHORTCUT_DOUBLE_SHIFT: u8 = 1;
const SHORTCUT_ALT_SPACE: u8 = 2;
const SHORTCUT_CTRL_SHIFT_SPACE: u8 = 3;

const DEFAULT_PTT_SHORTCUT: &str = "Alt+V";
const PTT_FLAG_ENABLED: u32 = 1 << 31;
const PTT_FLAG_ALT: u32 = 1 << 30;
const PTT_FLAG_CTRL: u32 = 1 << 29;
const PTT_FLAG_SHIFT: u32 = 1 << 28;
const PTT_VK_MASK: u32 = 0xFFFF;
const DEFAULT_PTT_PACKED: u32 = PTT_FLAG_ENABLED | PTT_FLAG_ALT | (b'V' as u32);

static QUICK_ASK_SHORTCUT: AtomicU8 = AtomicU8::new(SHORTCUT_ALT_SPACE);
static PTT_SHORTCUT_PACKED: AtomicU32 = AtomicU32::new(DEFAULT_PTT_PACKED);
static PTT_SHORTCUT_LABEL: std::sync::OnceLock<std::sync::Mutex<String>> =
    std::sync::OnceLock::new();
static NOTIFICATION_TAKEOVER_ENABLED: AtomicBool = AtomicBool::new(true);
static HOOK_INITIALIZED: AtomicBool = AtomicBool::new(false);
static HOOK_SHUTDOWN: AtomicBool = AtomicBool::new(false);
static KEY_HOOK_THREAD_ID: AtomicU32 = AtomicU32::new(0);
static OBSERVER_THREAD_ID: AtomicU32 = AtomicU32::new(0);
static KEY_EVENTS_WAKE_PENDING: AtomicBool = AtomicBool::new(false);
static KEY_EVENTS_OVERFLOWED: AtomicBool = AtomicBool::new(false);
static KEY_EVENTS_PENDING_PTT_RELEASE: AtomicBool = AtomicBool::new(false);
static CAPTURE_ALL_ACTIVE: AtomicBool = AtomicBool::new(false);
#[cfg(windows)]
static HOOK_THREADS: std::sync::OnceLock<std::sync::Mutex<HookThreadHandles>> =
    std::sync::OnceLock::new();
static WINDOW_OP_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
static BOUNDS_SEQ: AtomicU64 = AtomicU64::new(0);
const MONITOR_CACHE_TTL: std::time::Duration = std::time::Duration::from_secs(2);
struct CachedMonitors {
    monitors: Vec<OrdisMonitorInfo>,
    fetched_at: std::time::Instant,
}
static MONITOR_CACHE: std::sync::Mutex<Option<CachedMonitors>> = std::sync::Mutex::new(None);
static LAST_APPLIED_SIZE: std::sync::Mutex<Option<(u32, u32)>> = std::sync::Mutex::new(None);
static PERCHED_TARGET_HWND: AtomicIsize = AtomicIsize::new(0);
static PERCHED_REL_WIN_X: AtomicI32 = AtomicI32::new(0);
static PERCHED_REL_WIN_Y: AtomicI32 = AtomicI32::new(-96);
static PERCHED_PET_WIDTH: AtomicI32 = AtomicI32::new(116);
static PERCHED_LAST_EMIT_MS: AtomicU64 = AtomicU64::new(0);
static ORDIS_FLOAT_HWND: AtomicIsize = AtomicIsize::new(0);
#[derive(Clone, Copy, Debug, Default)]
struct ClickThroughState {
    initialized: bool,
    ignore: bool,
    applied_gen: u64,
}
static CLICK_THROUGH_STATE: std::sync::Mutex<ClickThroughState> =
    std::sync::Mutex::new(ClickThroughState {
        initialized: false,
        ignore: false,
        applied_gen: 0,
    });
static HIT_TEST_GEN: AtomicU64 = AtomicU64::new(1);

fn reset_click_through_state() {
    {
        let mut st = CLICK_THROUGH_STATE
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        st.initialized = false;
        st.applied_gen = 0;
    }
    bump_hit_test_gen(&HIT_TEST_GEN);
}

fn try_commit_click_through(
    state: &mut ClickThroughState,
    should_ignore: bool,
    snapshot_gen: u64,
    current_gen: u64,
) -> Option<bool> {
    if snapshot_gen < current_gen || snapshot_gen < state.applied_gen {
        return None;
    }
    if state.initialized && state.ignore == should_ignore && state.applied_gen == snapshot_gen {
        return None;
    }
    let emit_leave = state.initialized && !state.ignore && should_ignore;
    state.initialized = true;
    state.ignore = should_ignore;
    state.applied_gen = snapshot_gen;
    Some(emit_leave)
}
static HIT_TEST_STATE: std::sync::OnceLock<std::sync::Mutex<HitTestState>> =
    std::sync::OnceLock::new();

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct HitTestSnapshot {
    cursor_x: i32,
    cursor_y: i32,
    win_left: i32,
    win_top: i32,
    win_right: i32,
    win_bottom: i32,
    gen: u64,
}

#[derive(Default, Debug)]
struct HitTestDirtyCache {
    last: Option<HitTestSnapshot>,
}

impl HitTestDirtyCache {
    fn is_dirty(&self, next: HitTestSnapshot) -> bool {
        self.last != Some(next)
    }

    fn record(&mut self, snapshot: HitTestSnapshot) {
        self.last = Some(snapshot);
    }
}

fn bump_hit_test_gen(counter: &AtomicU64) -> u64 {
    counter.fetch_add(1, Ordering::AcqRel) + 1
}

#[cfg(windows)]
thread_local! {
    static LAST_HIT_TEST_SNAPSHOT: std::cell::RefCell<HitTestDirtyCache> =
        std::cell::RefCell::new(HitTestDirtyCache::default());
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum OrdisHitRegion {
    Rect {
        x: f64,
        y: f64,
        width: f64,
        height: f64,
    },
    Ellipse {
        cx: f64,
        cy: f64,
        rx: f64,
        ry: f64,
    },
}

#[derive(Clone, Debug)]
struct HitTestState {
    capture_all: bool,
    scale_factor: f64,
    regions: Vec<OrdisHitRegion>,
}

impl Default for HitTestState {
    fn default() -> Self {
        Self {
            capture_all: false,
            scale_factor: 1.0,
            regions: Vec::new(),
        }
    }
}

#[cfg(windows)]
#[derive(Default)]
struct HookThreadHandles {
    key_hook: Option<std::thread::JoinHandle<()>>,
    observer: Option<std::thread::JoinHandle<()>>,
}

#[cfg(windows)]
fn hook_threads_store() -> &'static std::sync::Mutex<HookThreadHandles> {
    HOOK_THREADS.get_or_init(|| std::sync::Mutex::new(HookThreadHandles::default()))
}

fn should_poll_click_through(float_hwnd: isize, capture_all: bool) -> bool {
    float_hwnd != 0 && !capture_all
}

fn should_poll_click_through_now() -> bool {
    should_poll_click_through(
        ORDIS_FLOAT_HWND.load(Ordering::SeqCst),
        CAPTURE_ALL_ACTIVE.load(Ordering::SeqCst),
    )
}

#[cfg(windows)]
fn notify_click_through_timer_sync() {
    let tid = OBSERVER_THREAD_ID.load(Ordering::SeqCst);
    if tid != 0 {
        unsafe {
            let _ = windows::Win32::UI::WindowsAndMessaging::PostThreadMessageW(
                tid,
                WM_ORDIS_CLICK_THROUGH_TIMER_SYNC,
                windows::Win32::Foundation::WPARAM(0),
                windows::Win32::Foundation::LPARAM(0),
            );
        }
    }
}

pub fn clear_float_hwnd() {
    ORDIS_FLOAT_HWND.store(0, Ordering::SeqCst);
    PERCHED_TARGET_HWND.store(0, Ordering::SeqCst);
    reset_click_through_state();
    #[cfg(windows)]
    notify_click_through_timer_sync();
}

fn hit_test_store() -> &'static std::sync::Mutex<HitTestState> {
    HIT_TEST_STATE.get_or_init(|| std::sync::Mutex::new(HitTestState::default()))
}

fn point_in_hit_regions(local_x: f64, local_y: f64, state: &HitTestState) -> bool {
    if state.capture_all {
        return true;
    }
    if !local_x.is_finite() || !local_y.is_finite() {
        return false;
    }
    for region in &state.regions {
        match *region {
            OrdisHitRegion::Rect {
                x,
                y,
                width,
                height,
            } => {
                if width > 0.0
                    && height > 0.0
                    && local_x >= x
                    && local_x <= x + width
                    && local_y >= y
                    && local_y <= y + height
                {
                    return true;
                }
            }
            OrdisHitRegion::Ellipse { cx, cy, rx, ry } => {
                if rx > 0.0 && ry > 0.0 {
                    let dx = (local_x - cx) / rx;
                    let dy = (local_y - cy) / ry;
                    if dx * dx + dy * dy <= 1.0 {
                        return true;
                    }
                }
            }
        }
    }
    false
}

fn should_ignore_cursor_at(
    cursor_x: i32,
    cursor_y: i32,
    win_left: i32,
    win_top: i32,
    win_right: i32,
    win_bottom: i32,
    state: &HitTestState,
) -> bool {
    if state.capture_all {
        return false;
    }
    if cursor_x < win_left || cursor_x >= win_right || cursor_y < win_top || cursor_y >= win_bottom
    {
        return true;
    }
    let scale = if state.scale_factor.is_finite() && state.scale_factor > 0.0 {
        state.scale_factor
    } else {
        1.0
    };
    let local_x = f64::from(cursor_x - win_left) / scale;
    let local_y = f64::from(cursor_y - win_top) / scale;
    !point_in_hit_regions(local_x, local_y, state)
}

fn apply_ordis_click_through(
    app: &tauri::AppHandle,
    should_ignore: bool,
    snapshot_gen: u64,
) -> bool {
    if HOOK_SHUTDOWN.load(Ordering::SeqCst) {
        return false;
    }
    let emit_leave = {
        let mut st = CLICK_THROUGH_STATE
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let current_gen = HIT_TEST_GEN.load(Ordering::Acquire);
        if snapshot_gen < current_gen {
            return false;
        }
        let Some(emit_leave) =
            try_commit_click_through(&mut st, should_ignore, snapshot_gen, current_gen)
        else {
            return true;
        };
        emit_leave
    };
    let app_main = app.clone();
    let _ = app.run_on_main_thread(move || {
        if HOOK_SHUTDOWN.load(Ordering::SeqCst) {
            return;
        }
        let authoritative_ignore = {
            let st = CLICK_THROUGH_STATE
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            if !st.initialized || st.applied_gen < snapshot_gen {
                return;
            }
            st.ignore
        };
        if let Some(window) = app_main.get_webview_window(ORDIS_WINDOW_LABEL) {
            let _ = window.set_ignore_cursor_events(authoritative_ignore);
        }
        if emit_leave && authoritative_ignore {
            let _ = app_main.emit_to(ORDIS_WINDOW_LABEL, "ordis-float-pointer-leave", ());
        }
    });
    true
}

#[cfg(windows)]
fn sync_ordis_click_through(app: &tauri::AppHandle) {
    use windows::Win32::Foundation::{HWND, POINT, RECT};
    use windows::Win32::UI::WindowsAndMessaging::{GetCursorPos, GetWindowRect, IsWindowVisible};

    let hwnd_val = ORDIS_FLOAT_HWND.load(Ordering::Relaxed);
    if hwnd_val == 0 {
        return;
    }
    let hwnd = HWND(hwnd_val as *mut std::ffi::c_void);
    if !unsafe { IsWindowVisible(hwnd) }.as_bool() {
        return;
    }
    let mut rect = RECT::default();
    let mut pt = POINT::default();
    unsafe {
        if GetWindowRect(hwnd, &mut rect).is_err() || GetCursorPos(&mut pt).is_err() {
            return;
        }
    }
    let (should_ignore, gen) = {
        let guard = hit_test_store().lock().unwrap_or_else(|e| e.into_inner());
        let gen = HIT_TEST_GEN.load(Ordering::Acquire);
        let ignore = if guard.capture_all {
            false
        } else {
            should_ignore_cursor_at(
                pt.x,
                pt.y,
                rect.left,
                rect.top,
                rect.right,
                rect.bottom,
                &guard,
            )
        };
        (ignore, gen)
    };
    let snapshot = HitTestSnapshot {
        cursor_x: pt.x,
        cursor_y: pt.y,
        win_left: rect.left,
        win_top: rect.top,
        win_right: rect.right,
        win_bottom: rect.bottom,
        gen,
    };
    let dirty = LAST_HIT_TEST_SNAPSHOT.with(|cache| cache.borrow().is_dirty(snapshot));
    if !dirty {
        return;
    }
    if apply_ordis_click_through(app, should_ignore, snapshot.gen) {
        LAST_HIT_TEST_SNAPSHOT.with(|cache| cache.borrow_mut().record(snapshot));
    }
}

#[cfg(not(windows))]
fn sync_ordis_click_through(_app: &tauri::AppHandle) {}

pub fn compute_perched_window_origin(
    target_left: i32,
    target_top: i32,
    target_width: i32,
    rel_win_x: i32,
    rel_win_y: i32,
    pet_width: i32,
) -> Option<(i32, i32)> {
    if target_width < MIN_DESKTOP_WINDOW_WIDTH {
        return None;
    }
    let max_rel_x = (target_width - pet_width.max(64) - 120).max(16);
    let clamped_rel_x = rel_win_x.clamp(-64, max_rel_x);
    Some((
        target_left.saturating_add(clamped_rel_x),
        target_top.saturating_add(rel_win_y),
    ))
}

fn ptt_label_store() -> &'static std::sync::Mutex<String> {
    PTT_SHORTCUT_LABEL.get_or_init(|| std::sync::Mutex::new(DEFAULT_PTT_SHORTCUT.into()))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct PttBinding {
    enabled: bool,
    alt: bool,
    ctrl: bool,
    shift: bool,
    vk: u16,
}

impl PttBinding {
    fn pack(self) -> u32 {
        if !self.enabled || self.vk == 0 {
            return 0;
        }
        let mut bits = PTT_FLAG_ENABLED | u32::from(self.vk);
        if self.alt {
            bits |= PTT_FLAG_ALT;
        }
        if self.ctrl {
            bits |= PTT_FLAG_CTRL;
        }
        if self.shift {
            bits |= PTT_FLAG_SHIFT;
        }
        bits
    }

    fn unpack(bits: u32) -> Self {
        Self {
            enabled: (bits & PTT_FLAG_ENABLED) != 0,
            alt: (bits & PTT_FLAG_ALT) != 0,
            ctrl: (bits & PTT_FLAG_CTRL) != 0,
            shift: (bits & PTT_FLAG_SHIFT) != 0,
            vk: (bits & PTT_VK_MASK) as u16,
        }
    }
}

#[derive(Default, Debug)]
struct PttDetector {
    active: bool,
}

impl PttDetector {
    fn on_key_event(
        &mut self,
        binding: PttBinding,
        vk: u16,
        is_down: bool,
        is_up: bool,
        alt_down: bool,
        ctrl_down: bool,
        shift_down: bool,
        win_down: bool,
    ) -> Option<bool> {
        if !binding.enabled || binding.vk == 0 {
            if self.active {
                self.active = false;
                return Some(false);
            }
            return None;
        }

        let is_alt_key = matches!(vk, 0x12 | 0xA4 | 0xA5);
        let is_ctrl_key = matches!(vk, 0x11 | 0xA2 | 0xA3);
        let is_shift_key = matches!(vk, 0x10 | 0xA0 | 0xA1);

        if is_down && vk == binding.vk {
            let modifiers_match = alt_down == binding.alt
                && ctrl_down == binding.ctrl
                && shift_down == binding.shift
                && !win_down;
            if modifiers_match && !self.active {
                self.active = true;
                return Some(true);
            }
            return None;
        }

        if is_up && self.active {
            let released_trigger = vk == binding.vk;
            let released_required_mod = (binding.alt && is_alt_key)
                || (binding.ctrl && is_ctrl_key)
                || (binding.shift && is_shift_key);
            if released_trigger || released_required_mod {
                self.active = false;
                return Some(false);
            }
        }

        None
    }
}

fn parse_ptt_shortcut(raw: &str) -> Result<(PttBinding, String), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("off")
        || trimmed.eq_ignore_ascii_case("none")
        || trimmed.eq_ignore_ascii_case("disabled")
    {
        return Ok((
            PttBinding {
                enabled: false,
                alt: false,
                ctrl: false,
                shift: false,
                vk: 0,
            },
            "off".into(),
        ));
    }

    let mut alt = false;
    let mut ctrl = false;
    let mut shift = false;
    let mut key: Option<(String, u16)> = None;

    for part in trimmed.split('+').map(str::trim).filter(|p| !p.is_empty()) {
        let lower = part.to_ascii_lowercase();
        match lower.as_str() {
            "alt" => alt = true,
            "ctrl" | "control" => ctrl = true,
            "shift" => shift = true,
            _ => {
                if key.is_some() {
                    return Err(crate::i18n_error::with_params(
                        "ORDIS_PTT_SHORTCUT_INVALID",
                        serde_json::json!({ "shortcut": trimmed }),
                    ));
                }
                let parsed = parse_ptt_vk(&lower).ok_or_else(|| {
                    crate::i18n_error::with_params(
                        "ORDIS_PTT_SHORTCUT_INVALID",
                        serde_json::json!({ "shortcut": trimmed }),
                    )
                })?;
                key = Some(parsed);
            }
        }
    }

    let Some((label, vk)) = key else {
        return Err(crate::i18n_error::with_params(
            "ORDIS_PTT_SHORTCUT_INVALID",
            serde_json::json!({ "shortcut": trimmed }),
        ));
    };

    let standalone_ok = matches!(vk, 0x14 | 0x70..=0x7B | 0xC0); // CapsLock, F1-F12, Backquote
    if !alt && !ctrl && !shift && !standalone_ok {
        return Err(crate::i18n_error::with_params(
            "ORDIS_PTT_MODIFIER_REQUIRED",
            serde_json::json!({ "shortcut": trimmed }),
        ));
    }

    let mut parts = Vec::with_capacity(4);
    if ctrl {
        parts.push("Ctrl".to_string());
    }
    if alt {
        parts.push("Alt".to_string());
    }
    if shift {
        parts.push("Shift".to_string());
    }
    parts.push(label);

    Ok((
        PttBinding {
            enabled: true,
            alt,
            ctrl,
            shift,
            vk,
        },
        parts.join("+"),
    ))
}

fn parse_ptt_vk(token: &str) -> Option<(String, u16)> {
    if token.len() == 1 {
        let b = token.as_bytes()[0];
        if b.is_ascii_alphabetic() {
            let upper = b.to_ascii_uppercase();
            return Some(((upper as char).to_string(), u16::from(upper)));
        }
        if b.is_ascii_digit() {
            return Some(((b as char).to_string(), u16::from(b)));
        }
    }
    match token {
        "space" => Some(("Space".into(), 0x20)),
        "capslock" | "caps" => Some(("CapsLock".into(), 0x14)),
        "backquote" | "`" | "tilde" => Some(("Backquote".into(), 0xC0)),
        "f1" => Some(("F1".into(), 0x70)),
        "f2" => Some(("F2".into(), 0x71)),
        "f3" => Some(("F3".into(), 0x72)),
        "f4" => Some(("F4".into(), 0x73)),
        "f5" => Some(("F5".into(), 0x74)),
        "f6" => Some(("F6".into(), 0x75)),
        "f7" => Some(("F7".into(), 0x76)),
        "f8" => Some(("F8".into(), 0x77)),
        "f9" => Some(("F9".into(), 0x78)),
        "f10" => Some(("F10".into(), 0x79)),
        "f11" => Some(("F11".into(), 0x7A)),
        "f12" => Some(("F12".into(), 0x7B)),
        _ => None,
    }
}

fn shortcut_mode_name(mode: u8) -> &'static str {
    match mode {
        SHORTCUT_OFF => "off",
        SHORTCUT_DOUBLE_SHIFT => "double_shift",
        SHORTCUT_CTRL_SHIFT_SPACE => "ctrl_shift_space",
        _ => "alt_space",
    }
}

fn next_bounds_seq(counter: &AtomicU64) -> u64 {
    counter.fetch_add(1, Ordering::AcqRel) + 1
}

fn is_bounds_seq_current(seq: u64, counter: &AtomicU64) -> bool {
    seq == counter.load(Ordering::Acquire)
}

#[derive(Default, Debug)]
struct DoubleShiftDetector {
    shift_down_at: Option<u32>,
    interrupted: bool,
    last_clean_tap_at: Option<u32>,
    last_fired_at: Option<u32>,
}

impl DoubleShiftDetector {
    const MAX_SINGLE_TAP_MS: u32 = 260;
    const MAX_DOUBLE_TAP_GAP_MS: u32 = 380;
    const MIN_RETRIGGER_COOLDOWN_MS: u32 = 450;

    fn reset(&mut self) {
        self.shift_down_at = None;
        self.interrupted = false;
        self.last_clean_tap_at = None;
    }

    fn on_shift_down(&mut self, now_ms: u32) {
        if self.shift_down_at.is_some() {
            // Ignore OS key auto-repeat while Shift is held down.
            return;
        }
        self.shift_down_at = Some(now_ms);
        self.interrupted = false;
    }

    fn on_other_key_down(&mut self) {
        self.interrupted = true;
        self.last_clean_tap_at = None;
    }

    fn on_shift_up(&mut self, now_ms: u32) -> bool {
        let Some(down_at) = self.shift_down_at.take() else {
            return false;
        };
        let was_interrupted = self.interrupted;
        self.interrupted = false;

        let hold_ms = now_ms.wrapping_sub(down_at);
        if was_interrupted || hold_ms > Self::MAX_SINGLE_TAP_MS {
            self.last_clean_tap_at = None;
            return false;
        }

        if let Some(prev_tap) = self.last_clean_tap_at {
            if now_ms.wrapping_sub(prev_tap) <= Self::MAX_DOUBLE_TAP_GAP_MS {
                self.last_clean_tap_at = None;
                let cooled_down = self
                    .last_fired_at
                    .map_or(true, |last| {
                        now_ms.wrapping_sub(last) >= Self::MIN_RETRIGGER_COOLDOWN_MS
                    });
                if cooled_down {
                    self.last_fired_at = Some(now_ms);
                    return true;
                }
                return false;
            }
        }

        self.last_clean_tap_at = Some(now_ms);
        false
    }
}

#[derive(Default, Debug)]
struct ComboCooldown {
    last_fired_at: Option<u32>,
}

impl ComboCooldown {
    const MIN_INTERVAL_MS: u32 = 350;

    fn try_fire(&mut self, now_ms: u32) -> bool {
        let ready = self
            .last_fired_at
            .map_or(true, |prev| now_ms.wrapping_sub(prev) >= Self::MIN_INTERVAL_MS);
        if ready {
            self.last_fired_at = Some(now_ms);
            true
        } else {
            false
        }
    }
}

fn is_alt_vk(vk: u16) -> bool {
    matches!(vk, 0x12 | 0xA4 | 0xA5)
}

fn is_ctrl_vk(vk: u16) -> bool {
    matches!(vk, 0x11 | 0xA2 | 0xA3)
}

fn is_shift_vk(vk: u16) -> bool {
    matches!(vk, 0x10 | 0xA0 | 0xA1)
}

fn is_ptt_release_vk(binding: PttBinding, vk: u16) -> bool {
    binding.enabled
        && binding.vk != 0
        && (vk == binding.vk
            || (binding.alt && is_alt_vk(vk))
            || (binding.ctrl && is_ctrl_vk(vk))
            || (binding.shift && is_shift_vk(vk)))
}

fn is_relevant_key_event(
    mode: u8,
    ptt_binding: PttBinding,
    vk: u16,
    is_down: bool,
    is_up: bool,
) -> bool {
    if ptt_binding.enabled
        && ptt_binding.vk != 0
        && ((is_down && vk == ptt_binding.vk) || (is_up && is_ptt_release_vk(ptt_binding, vk)))
    {
        return true;
    }
    match mode {
        SHORTCUT_DOUBLE_SHIFT => {
            if is_shift_vk(vk) {
                is_down || is_up
            } else {
                is_down
            }
        }
        SHORTCUT_ALT_SPACE | SHORTCUT_CTRL_SHIFT_SPACE => is_down && vk == 0x20,
        _ => false,
    }
}

fn enqueue_key_event_to_channel(
    tx: &std::sync::mpsc::SyncSender<KeyHookEvent>,
    evt: KeyHookEvent,
    ptt_binding: PttBinding,
    overflow_flag: &AtomicBool,
    pending_ptt_release_flag: &AtomicBool,
) -> bool {
    match tx.try_send(evt) {
        Ok(()) => true,
        Err(std::sync::mpsc::TrySendError::Full(dropped)) => {
            if dropped.is_up && is_ptt_release_vk(ptt_binding, dropped.vk) {
                pending_ptt_release_flag.store(true, Ordering::SeqCst);
            }
            overflow_flag.store(true, Ordering::SeqCst);
            true
        }
        Err(std::sync::mpsc::TrySendError::Disconnected(_)) => false,
    }
}

fn should_dispatch_quick_ask_shortcut(shutdown: bool, float_hwnd: isize) -> bool {
    !shutdown && float_hwnd != 0
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct KeyHookEvent {
    vk: u16,
    now_ms: u32,
    is_down: bool,
    is_up: bool,
    alt_down: bool,
    ctrl_down: bool,
    shift_down: bool,
    win_down: bool,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct KeyHookActions {
    ptt_state: Option<bool>,
    trigger_quick_ask: bool,
}

#[derive(Default, Debug)]
struct KeyHookEventProcessor {
    double_shift: DoubleShiftDetector,
    combo_cooldown: ComboCooldown,
    ptt: PttDetector,
}

impl KeyHookEventProcessor {
    fn process_event(
        &mut self,
        mode: u8,
        ptt_binding: PttBinding,
        evt: KeyHookEvent,
    ) -> KeyHookActions {
        let ptt_state = self.ptt.on_key_event(
            ptt_binding,
            evt.vk,
            evt.is_down,
            evt.is_up,
            evt.alt_down,
            evt.ctrl_down,
            evt.shift_down,
            evt.win_down,
        );

        let mut trigger_quick_ask = false;
        if mode != SHORTCUT_OFF {
            if mode == SHORTCUT_DOUBLE_SHIFT {
                if is_shift_vk(evt.vk) {
                    if evt.is_down {
                        self.double_shift.on_shift_down(evt.now_ms);
                    } else if evt.is_up && self.double_shift.on_shift_up(evt.now_ms) {
                        trigger_quick_ask = true;
                    }
                } else if evt.is_down {
                    self.double_shift.on_other_key_down();
                }
            } else if evt.is_down && evt.vk == 0x20 {
                let matched = match mode {
                    SHORTCUT_ALT_SPACE => {
                        evt.alt_down && !evt.ctrl_down && !evt.shift_down && !evt.win_down
                    }
                    SHORTCUT_CTRL_SHIFT_SPACE => {
                        evt.ctrl_down && evt.shift_down && !evt.alt_down && !evt.win_down
                    }
                    _ => false,
                };
                if matched && self.combo_cooldown.try_fire(evt.now_ms) {
                    trigger_quick_ask = true;
                }
            } else if evt.is_down {
                self.double_shift.reset();
            }
        } else {
            self.double_shift.reset();
        }

        KeyHookActions {
            ptt_state,
            trigger_quick_ask,
        }
    }

    fn reconcile_after_overflow<F>(
        &mut self,
        ptt_binding: PttBinding,
        pending_ptt_release: bool,
        is_key_down: F,
    ) -> Option<bool>
    where
        F: Fn(u16) -> bool,
    {
        self.double_shift.reset();
        if !self.ptt.active {
            return None;
        }
        let alt_down = is_key_down(0x12) || is_key_down(0xA4) || is_key_down(0xA5);
        let ctrl_down = is_key_down(0x11) || is_key_down(0xA2) || is_key_down(0xA3);
        let shift_down = is_key_down(0x10) || is_key_down(0xA0) || is_key_down(0xA1);
        let live_ptt_held = ptt_binding.enabled
            && ptt_binding.vk != 0
            && is_key_down(ptt_binding.vk)
            && (!ptt_binding.alt || alt_down)
            && (!ptt_binding.ctrl || ctrl_down)
            && (!ptt_binding.shift || shift_down);
        if pending_ptt_release || !live_ptt_held {
            self.ptt.active = false;
            return Some(false);
        }
        None
    }
}

fn drain_and_reconcile_key_events<F, EmitPtt, EmitQuickAsk>(
    key_rx: &std::sync::mpsc::Receiver<KeyHookEvent>,
    processor: &mut KeyHookEventProcessor,
    mode: u8,
    ptt_binding: PttBinding,
    overflow_flag: &AtomicBool,
    pending_ptt_release_flag: &AtomicBool,
    is_key_down: F,
    mut on_ptt_state: EmitPtt,
    mut on_quick_ask: EmitQuickAsk,
) where
    F: Fn(u16) -> bool,
    EmitPtt: FnMut(bool),
    EmitQuickAsk: FnMut(),
{
    while let Ok(evt) = key_rx.try_recv() {
        let actions = processor.process_event(mode, ptt_binding, evt);
        if let Some(active) = actions.ptt_state {
            on_ptt_state(active);
        }
        if actions.trigger_quick_ask {
            on_quick_ask();
        }
    }
    let pending_ptt_release = pending_ptt_release_flag.swap(false, Ordering::SeqCst);
    let overflowed = overflow_flag.swap(false, Ordering::SeqCst);
    if pending_ptt_release || overflowed {
        if let Some(active) =
            processor.reconcile_after_overflow(ptt_binding, pending_ptt_release, is_key_down)
        {
            on_ptt_state(active);
        }
    }
}

fn parse_shortcut_mode(mode: &str) -> u8 {
    match mode.trim().to_ascii_lowercase().as_str() {
        "off" | "none" | "disabled" => SHORTCUT_OFF,
        "double_shift" | "double+shift" => SHORTCUT_DOUBLE_SHIFT,
        "ctrl_shift_space" | "ctrl+shift+space" => SHORTCUT_CTRL_SHIFT_SPACE,
        "alt_space" | "alt+space" | _ => SHORTCUT_ALT_SPACE,
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OrdisMonitorInfo {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
    pub primary: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OrdisWindowGeometry {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
    pub monitors: Vec<OrdisMonitorInfo>,
}

pub use crate::world_notify::query_os_idle_ms;

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopWindowRect {
    pub hwnd: isize,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub is_foreground: bool,
    pub category: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrackedWindowBounds {
    pub hwnd: isize,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub minimized: bool,
    pub visible: bool,
    pub category: String,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopEnvironmentSnapshot {
    pub os_idle_ms: u64,
    pub tracked_window: Option<TrackedWindowBounds>,
    pub media_playing: bool,
    pub media_app: Option<String>,
    pub media_title: Option<String>,
    pub audio_peak: f32,
    pub beat_onset: bool,
    pub bpm_estimate: u16,
}

pub fn is_valid_desktop_window_rect(x: i32, y: i32, width: i32, height: i32) -> bool {
    if width < MIN_DESKTOP_WINDOW_WIDTH || height < MIN_DESKTOP_WINDOW_HEIGHT {
        return false;
    }
    if x <= -OFFSCREEN_COORD_LIMIT
        || y <= -OFFSCREEN_COORD_LIMIT
        || x >= OFFSCREEN_COORD_LIMIT * 2
        || y >= OFFSCREEN_COORD_LIMIT * 2
    {
        return false;
    }
    x.saturating_add(width) > -OFFSCREEN_COORD_LIMIT
        && y.saturating_add(height) > -OFFSCREEN_COORD_LIMIT
}

pub fn classify_desktop_window_category(exe_name: Option<&str>) -> &'static str {
    let Some(raw) = exe_name else {
        return "other";
    };
    let lower = raw.trim().to_ascii_lowercase();
    let stem = lower.strip_suffix(".exe").unwrap_or(&lower);
    if stem.is_empty() {
        return "other";
    }
    if stem == "warframe"
        || stem == "warframe.x64"
        || stem.starts_with("warframe.")
        || stem.starts_with("warframe-")
    {
        return "warframe";
    }
    match stem {
        "chrome"
        | "msedge"
        | "firefox"
        | "brave"
        | "opera"
        | "vivaldi"
        | "arc"
        | "waterfox"
        | "zen"
        | "chromium"
        | "floorp"
        | "qqbrowser"
        | "360chrome"
        | "360se" => "browser",
        "code"
        | "code - insiders"
        | "cursor"
        | "windsurf"
        | "devenv"
        | "idea64"
        | "pycharm64"
        | "clion64"
        | "rustrover64"
        | "webstorm64"
        | "goland64"
        | "rider64"
        | "notepad++"
        | "notepad"
        | "sublime_text"
        | "zed"
        | "antigravity"
        | "winword"
        | "excel"
        | "powerpnt"
        | "obsidian"
        | "notion"
        | "typora"
        | "figma"
        | "photoshop" => "editor",
        "vlc"
        | "mpv"
        | "potplayermini64"
        | "potplayermini"
        | "potplayer"
        | "mpc-hc64"
        | "mpc-hc"
        | "mpc-be64"
        | "mpc-be"
        | "spotify"
        | "music.ui"
        | "video.ui"
        | "netflix"
        | "bilibili"
        | "cloudmusic"
        | "qqmusic"
        | "kugou"
        | "foobar2000"
        | "obs64"
        | "obs32"
        | "wmplayer" => "media",
        "discord"
        | "discordptb"
        | "discordcanary"
        | "wechat"
        | "weixin"
        | "qq"
        | "tim"
        | "telegram"
        | "slack"
        | "teams"
        | "ms-teams"
        | "kook"
        | "oopz"
        | "ts3client_win64"
        | "ts5client"
        | "teamspeak"
        | "element"
        | "feishu"
        | "lark"
        | "dingtalk" => "chat",
        _ => "other",
    }
}

pub fn filter_desktop_window_rects(candidates: Vec<DesktopWindowRect>) -> Vec<DesktopWindowRect> {
    candidates
        .into_iter()
        .filter(|w| is_valid_desktop_window_rect(w.x, w.y, w.width, w.height))
        .take(MAX_DESKTOP_WINDOW_EDGES)
        .collect()
}

pub fn is_perch_anchor_occluded(
    seen_opaque_rects: &[(i32, i32, i32, i32)],
    left: i32,
    top: i32,
    width: i32,
) -> bool {
    let anchor_x = left.saturating_add(width / 2);
    let anchor_y = top.saturating_add(8);
    seen_opaque_rects
        .iter()
        .any(|&(rx1, ry1, rx2, ry2)| {
            anchor_x >= rx1 && anchor_x < rx2 && anchor_y >= ry1 && anchor_y < ry2
        })
}

pub fn cull_occluded_desktop_windows(
    candidates: Vec<DesktopWindowRect>,
) -> Vec<DesktopWindowRect> {
    let mut seen_opaque_rects: Vec<(i32, i32, i32, i32)> = Vec::with_capacity(candidates.len());
    let mut results = Vec::with_capacity(MAX_DESKTOP_WINDOW_EDGES);
    for w in candidates {
        if !is_valid_desktop_window_rect(w.x, w.y, w.width, w.height) {
            continue;
        }
        let occluded = is_perch_anchor_occluded(&seen_opaque_rects, w.x, w.y, w.width);
        seen_opaque_rects.push((
            w.x,
            w.y,
            w.x.saturating_add(w.width),
            w.y.saturating_add(w.height),
        ));
        if !occluded {
            results.push(w);
            if results.len() >= MAX_DESKTOP_WINDOW_EDGES {
                break;
            }
        }
    }
    results
}

#[cfg(windows)]
fn query_pid_basename(pid: u32) -> Option<String> {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };

    struct OwnedHandle(HANDLE);
    impl Drop for OwnedHandle {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }

    if pid == 0 {
        return None;
    }
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()? };
    let _owned = OwnedHandle(handle);
    let mut buf = vec![0u16; 1024];
    let mut len = buf.len() as u32;
    unsafe {
        QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len)
            .ok()?;
    }
    if len == 0 || (len as usize) > buf.len() {
        return None;
    }
    let full_path = String::from_utf16_lossy(&buf[..len as usize]);
    std::path::Path::new(&full_path)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
}

#[cfg(windows)]
fn enumerate_visible_desktop_windows() -> Vec<DesktopWindowRect> {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM, RECT};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetForegroundWindow, GetWindowLongW, GetWindowRect,
        GetWindowThreadProcessId, IsIconic, IsWindowVisible, GWL_EXSTYLE, WS_EX_TOOLWINDOW,
    };

    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmGetWindowAttribute(
            hwnd: HWND,
            dw_attribute: u32,
            pv_attribute: *mut std::ffi::c_void,
            cb_attribute: u32,
        ) -> i32;
    }

    struct EnumState {
        self_pid: u32,
        game_pid: Option<u32>,
        fg_hwnd: HWND,
        seen_opaque_rects: Vec<(i32, i32, i32, i32)>,
        out: Vec<DesktopWindowRect>,
    }

    unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let state = &mut *(lparam.0 as *mut EnumState);
        if state.out.len() >= MAX_DESKTOP_WINDOW_EDGES || state.seen_opaque_rects.len() >= 64 {
            return BOOL(0);
        }
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return BOOL(1);
        }

        let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        if (ex_style & WS_EX_TOOLWINDOW.0) != 0 {
            return BOOL(1);
        }

        const DWMWA_CLOAKED: u32 = 14;
        let mut cloaked: u32 = 0;
        if DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            (&mut cloaked as *mut u32).cast(),
            std::mem::size_of::<u32>() as u32,
        ) == 0
            && cloaked != 0
        {
            return BOOL(1);
        }

        let mut win_pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut win_pid));
        if win_pid == 0 || win_pid == state.self_pid {
            return BOOL(1);
        }

        let mut class_buf = [0u16; 64];
        let class_len = GetClassNameW(hwnd, &mut class_buf);
        if class_len > 0 {
            let class_name = String::from_utf16_lossy(&class_buf[..class_len as usize]);
            if matches!(
                class_name.as_str(),
                "Progman"
                    | "WorkerW"
                    | "Shell_TrayWnd"
                    | "Shell_SecondaryTrayWnd"
                    | "Windows.UI.Core.CoreWindow"
            ) {
                return BOOL(1);
            }
        }

        let mut rect = RECT::default();
        if GetWindowRect(hwnd, &mut rect).is_err() {
            return BOOL(1);
        }
        let width = rect.right - rect.left;
        let height = rect.bottom - rect.top;
        if !is_valid_desktop_window_rect(rect.left, rect.top, width, height) {
            return BOOL(1);
        }

        let occluded =
            is_perch_anchor_occluded(&state.seen_opaque_rects, rect.left, rect.top, width);
        state
            .seen_opaque_rects
            .push((rect.left, rect.top, rect.right, rect.bottom));
        if occluded {
            return BOOL(1);
        }

        let category = if state.game_pid == Some(win_pid) {
            "warframe"
        } else {
            classify_desktop_window_category(query_pid_basename(win_pid).as_deref())
        };

        state.out.push(DesktopWindowRect {
            hwnd: hwnd.0 as isize,
            x: rect.left,
            y: rect.top,
            width,
            height,
            is_foreground: hwnd == state.fg_hwnd,
            category: category.to_string(),
        });

        if state.out.len() >= MAX_DESKTOP_WINDOW_EDGES {
            BOOL(0)
        } else {
            BOOL(1)
        }
    }

    let mut state = EnumState {
        self_pid: std::process::id(),
        game_pid: crate::helper_inventory::game_pid(),
        fg_hwnd: unsafe { GetForegroundWindow() },
        seen_opaque_rects: Vec::with_capacity(24),
        out: Vec::with_capacity(MAX_DESKTOP_WINDOW_EDGES),
    };
    unsafe {
        let _ = EnumWindows(Some(enum_proc), LPARAM(&mut state as *mut EnumState as isize));
    }
    state.out
}

#[cfg(windows)]
pub fn inspect_tracked_window_bounds(hwnd_val: isize) -> Option<TrackedWindowBounds> {
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible,
    };

    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmGetWindowAttribute(
            hwnd: HWND,
            dw_attribute: u32,
            pv_attribute: *mut std::ffi::c_void,
            cb_attribute: u32,
        ) -> i32;
    }

    if hwnd_val == 0 {
        return None;
    }
    let hwnd = HWND(hwnd_val as *mut std::ffi::c_void);
    if !unsafe { IsWindow(Some(hwnd)) }.as_bool() {
        return None;
    }
    let mut win_pid = 0u32;
    unsafe {
        GetWindowThreadProcessId(hwnd, Some(&mut win_pid));
    }
    if win_pid == 0 || win_pid == std::process::id() {
        return None;
    }

    let minimized = unsafe { IsIconic(hwnd) }.as_bool();
    const DWMWA_CLOAKED: u32 = 14;
    let mut cloaked: u32 = 0;
    let is_cloaked = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            (&mut cloaked as *mut u32).cast(),
            std::mem::size_of::<u32>() as u32,
        ) == 0
            && cloaked != 0
    };
    let visible = unsafe { IsWindowVisible(hwnd) }.as_bool() && !is_cloaked;

    let mut rect = RECT::default();
    if unsafe { GetWindowRect(hwnd, &mut rect) }.is_err() {
        return None;
    }
    let width = (rect.right - rect.left).max(0);
    let height = (rect.bottom - rect.top).max(0);
    let category = if crate::helper_inventory::game_pid() == Some(win_pid) {
        "warframe"
    } else {
        classify_desktop_window_category(query_pid_basename(win_pid).as_deref())
    };

    Some(TrackedWindowBounds {
        hwnd: hwnd_val,
        x: rect.left,
        y: rect.top,
        width,
        height,
        minimized,
        visible,
        category: category.to_owned(),
    })
}

#[cfg(not(windows))]
pub fn inspect_tracked_window_bounds(_hwnd_val: isize) -> Option<TrackedWindowBounds> {
    None
}

#[cfg(not(windows))]
fn enumerate_visible_desktop_windows() -> Vec<DesktopWindowRect> {
    Vec::new()
}

#[tauri::command]
pub fn ordis_float_list_window_edges() -> Vec<DesktopWindowRect> {
    filter_desktop_window_rects(enumerate_visible_desktop_windows())
}

#[tauri::command]
pub async fn ordis_environment_snapshot(
    include_window_perch: bool,
    include_media: bool,
    tracked_hwnd: Option<isize>,
) -> Result<DesktopEnvironmentSnapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let os_idle_ms = query_os_idle_ms();
        let tracked_window = if include_window_perch {
            if let Some(hwnd_val) = tracked_hwnd.filter(|&h| h != 0) {
                inspect_tracked_window_bounds(hwnd_val)
            } else {
                let visible = enumerate_visible_desktop_windows();
                visible
                    .iter()
                    .find(|w| w.is_foreground)
                    .or_else(|| visible.first())
                    .map(|w| TrackedWindowBounds {
                        hwnd: w.hwnd,
                        x: w.x,
                        y: w.y,
                        width: w.width,
                        height: w.height,
                        minimized: false,
                        visible: true,
                        category: w.category.clone(),
                    })
            }
        } else {
            None
        };

        let media_sample = if include_media {
            crate::audio_session::sample_media_environment_with_beat()
        } else {
            crate::audio_session::MediaEnvironmentSample::default()
        };

        Ok(DesktopEnvironmentSnapshot {
            os_idle_ms,
            tracked_window,
            media_playing: media_sample.playing,
            media_app: media_sample.app,
            media_title: media_sample.title,
            audio_peak: media_sample.audio_peak,
            beat_onset: media_sample.beat_onset,
            bpm_estimate: media_sample.bpm_estimate,
        })
    })
    .await
    .map_err(|_| crate::i18n_error::code("ORDIS_ENV_TASK_FAILED"))?
}

fn collect_monitors(app: &tauri::AppHandle) -> Vec<OrdisMonitorInfo> {
    let primary_pos = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| (m.position().x, m.position().y));

    let Ok(list) = app.available_monitors() else {
        return Vec::new();
    };

    list.into_iter()
        .filter_map(|m| {
            let work = m.work_area();
            if work.size.width == 0 || work.size.height == 0 {
                return None;
            }
            let pos = m.position();
            let scale = m.scale_factor();
            Some(OrdisMonitorInfo {
                x: work.position.x,
                y: work.position.y,
                width: work.size.width,
                height: work.size.height,
                scale_factor: if scale.is_finite() && scale > 0.0 {
                    scale
                } else {
                    1.0
                },
                primary: primary_pos == Some((pos.x, pos.y)),
            })
        })
        .collect()
}

fn refresh_monitors_cache(app: &tauri::AppHandle) -> Vec<OrdisMonitorInfo> {
    let monitors = collect_monitors(app);
    if let Ok(mut cache) = MONITOR_CACHE.lock() {
        *cache = Some(CachedMonitors {
            monitors: monitors.clone(),
            fetched_at: std::time::Instant::now(),
        });
    }
    monitors
}

fn cached_monitors(app: &tauri::AppHandle) -> Vec<OrdisMonitorInfo> {
    if let Ok(cache) = MONITOR_CACHE.lock() {
        if let Some(entry) = cache.as_ref() {
            if !entry.monitors.is_empty() && entry.fetched_at.elapsed() < MONITOR_CACHE_TTL {
                return entry.monitors.clone();
            }
        }
    }
    refresh_monitors_cache(app)
}

fn invalidate_monitors_cache() {
    if let Ok(mut cache) = MONITOR_CACHE.lock() {
        *cache = None;
    }
}

/// Clamps a physical window origin `(x, y)` of size `(width, height)` to the monitor
/// containing its center (or nearest monitor if outside all monitors).
pub fn clamp_bounds_to_monitors(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    monitors: &[OrdisMonitorInfo],
) -> (i32, i32) {
    clamp_bounds_to_monitors_with_mode(x, y, width, height, monitors, false)
}

pub fn clamp_bounds_to_monitors_with_mode(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    monitors: &[OrdisMonitorInfo],
    allow_straddle: bool,
) -> (i32, i32) {
    if monitors.is_empty() {
        return (x, y);
    }

    let w_i = width.min(i32::MAX as u32) as i32;
    let h_i = height.min(i32::MAX as u32) as i32;
    let cx = x.saturating_add(w_i / 2);
    let cy = y.saturating_add(h_i / 2);

    let mut best = &monitors[0];
    let mut best_dist = i64::MAX;
    for m in monitors {
        let right = m.x.saturating_add(m.width.min(i32::MAX as u32) as i32);
        let bottom = m.y.saturating_add(m.height.min(i32::MAX as u32) as i32);
        if cx >= m.x && cx < right && cy >= m.y && cy < bottom {
            best = m;
            break;
        }
        let max_cx = right.saturating_sub(1).max(m.x);
        let max_cy = bottom.saturating_sub(1).max(m.y);
        let clamped_x = cx.clamp(m.x, max_cx);
        let clamped_y = cy.clamp(m.y, max_cy);
        let dx = (cx as i64) - (clamped_x as i64);
        let dy = (cy as i64) - (clamped_y as i64);
        let dist = dx.saturating_mul(dx).saturating_add(dy.saturating_mul(dy));
        if dist < best_dist {
            best_dist = dist;
            best = m;
        }
    }

    let mw = best.width.min(i32::MAX as u32) as i32;
    let mh = best.height.min(i32::MAX as u32) as i32;
    if allow_straddle {
        let max_cx = best.x.saturating_add(mw).saturating_sub(1).max(best.x);
        let max_cy = best.y.saturating_add(mh).saturating_sub(1).max(best.y);
        let clamped_cx = cx.clamp(best.x, max_cx);
        let clamped_cy = cy.clamp(best.y, max_cy);
        return (
            clamped_cx.saturating_sub(w_i / 2),
            clamped_cy.saturating_sub(h_i / 2),
        );
    }

    let max_x = best.x.saturating_add((mw - w_i).max(0));
    let max_y = best.y.saturating_add((mh - h_i).max(0));
    (x.clamp(best.x, max_x), y.clamp(best.y, max_y))
}

fn default_initial_bounds(monitors: &[OrdisMonitorInfo]) -> (i32, i32, f64) {
    let target = monitors
        .iter()
        .find(|m| m.primary)
        .or_else(|| monitors.first());
    let Some(m) = target else {
        return (1100, 720, 1.0);
    };
    let scale = m.scale_factor;
    let win_phys = (DEFAULT_COMPACT_LOGICAL_SIZE * scale).round() as i32;
    let margin = (DEFAULT_EDGE_MARGIN_LOGICAL * scale).round() as i32;
    let mw = m.width.min(i32::MAX as u32) as i32;
    let mh = m.height.min(i32::MAX as u32) as i32;
    let x = m.x.saturating_add((mw - win_phys - margin).max(0));
    let y = m.y.saturating_add((mh - win_phys - margin * 2).max(0));
    (x, y, scale)
}

#[cfg(windows)]
fn apply_bounds_atomic(
    app: Option<&tauri::AppHandle>,
    window: &tauri::WebviewWindow,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
) -> Result<(), String> {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_TOPMOST, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOOWNERZORDER,
        SWP_NOSIZE,
    };

    let hwnd_raw = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    let size_unchanged = LAST_APPLIED_SIZE
        .lock()
        .map(|g| *g == Some((width, height)))
        .unwrap_or(false);

    if size_unchanged {
        unsafe {
            SetWindowPos(
                HWND(hwnd_raw as *mut _),
                Some(HWND_TOPMOST),
                x,
                y,
                width as i32,
                height as i32,
                SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_NOSIZE | SWP_ASYNCWINDOWPOS,
            )
            .map_err(|e| e.to_string())?;
        }
        return Ok(());
    }

    if let Some(handle) = app {
        let (tx, rx) = std::sync::mpsc::sync_channel::<Result<(), String>>(1);
        let dispatch_res = handle.run_on_main_thread(move || {
            let res = unsafe {
                SetWindowPos(
                    HWND(hwnd_raw as *mut _),
                    Some(HWND_TOPMOST),
                    x,
                    y,
                    width as i32,
                    height as i32,
                    SWP_NOACTIVATE | SWP_NOOWNERZORDER,
                )
                .map_err(|e| e.to_string())
            };
            let _ = tx.send(res);
        });
        if dispatch_res.is_ok() {
            if let Ok(res) = rx.recv_timeout(std::time::Duration::from_millis(250)) {
                res?;
                if let Ok(mut sz) = LAST_APPLIED_SIZE.lock() {
                    *sz = Some((width, height));
                }
                return Ok(());
            }
        }
    }

    unsafe {
        SetWindowPos(
            HWND(hwnd_raw as *mut _),
            Some(HWND_TOPMOST),
            x,
            y,
            width as i32,
            height as i32,
            SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_ASYNCWINDOWPOS,
        )
        .map_err(|e| e.to_string())?;
    }
    if let Ok(mut sz) = LAST_APPLIED_SIZE.lock() {
        *sz = Some((width, height));
    }
    Ok(())
}

#[cfg(not(windows))]
fn apply_bounds_atomic(
    _app: Option<&tauri::AppHandle>,
    window: &tauri::WebviewWindow,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
) -> Result<(), String> {
    window
        .set_position(tauri::PhysicalPosition::new(x, y))
        .map_err(|e| e.to_string())?;
    window
        .set_size(tauri::PhysicalSize::new(width, height))
        .map_err(|e| e.to_string())?;
    if let Ok(mut sz) = LAST_APPLIED_SIZE.lock() {
        *sz = Some((width, height));
    }
    Ok(())
}

#[cfg(windows)]
fn read_cursor_pos() -> Result<(i32, i32), String> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;

    let mut pt = POINT::default();
    unsafe {
        GetCursorPos(&mut pt).map_err(|e| e.to_string())?;
    }
    Ok((pt.x, pt.y))
}

#[cfg(not(windows))]
fn read_cursor_pos() -> Result<(i32, i32), String> {
    Err(crate::i18n_error::code("ORDIS_FLOAT_CURSOR_UNSUPPORTED"))
}

fn emit_state(app: &tauri::AppHandle, hidden: bool) {
    let _ = app.emit("ordis-float-state", serde_json::json!({ "hidden": hidden }));
}

pub fn show_window(app: &tauri::AppHandle) -> Result<(), String> {
    let _guard = WINDOW_OP_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(w) = app.get_webview_window(ORDIS_WINDOW_LABEL) {
        if w.is_minimized().unwrap_or(false) {
            let _ = w.unminimize();
        }
        w.show().map_err(|e| e.to_string())?;
        let _ = w.set_always_on_top(true);
        #[cfg(windows)]
        if let Ok(hwnd) = w.hwnd() {
            ORDIS_FLOAT_HWND.store(hwnd.0 as isize, Ordering::SeqCst);
            notify_click_through_timer_sync();
        }
        reset_click_through_state();
        refresh_monitors_cache(app);
        if let Ok(mut sz) = LAST_APPLIED_SIZE.lock() {
            *sz = None;
        }
        sync_ordis_click_through(app);
        emit_state(app, false);
        return Ok(());
    }

    let monitors = refresh_monitors_cache(app);
    let (init_x, init_y, scale) = default_initial_bounds(&monitors);
    let init_phys = (DEFAULT_COMPACT_LOGICAL_SIZE * scale).round().max(64.0) as u32;

    let window = tauri::WebviewWindowBuilder::new(
        app,
        ORDIS_WINDOW_LABEL,
        tauri::WebviewUrl::App("index.html?ordisFloat=1".into()),
    )
    .title("TennoLedger · Ordis")
    .inner_size(DEFAULT_COMPACT_LOGICAL_SIZE, DEFAULT_COMPACT_LOGICAL_SIZE)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .focused(false)
    .visible(false)
    .build()
    .map_err(|e| e.to_string())?;

    if let Ok(mut sz) = LAST_APPLIED_SIZE.lock() {
        *sz = None;
    }
    let _ = apply_bounds_atomic(Some(app), &window, init_x, init_y, init_phys, init_phys);
    window.show().map_err(|e| e.to_string())?;
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        ORDIS_FLOAT_HWND.store(hwnd.0 as isize, Ordering::SeqCst);
        notify_click_through_timer_sync();
    }
    reset_click_through_state();
    sync_ordis_click_through(app);
    emit_state(app, false);
    Ok(())
}

pub fn hide_window(app: &tauri::AppHandle) -> Result<(), String> {
    let _guard = WINDOW_OP_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    clear_float_hwnd();
    invalidate_monitors_cache();
    if let Ok(mut sz) = LAST_APPLIED_SIZE.lock() {
        *sz = None;
    }
    if let Some(w) = app.get_webview_window(ORDIS_WINDOW_LABEL) {
        w.hide().map_err(|e| e.to_string())?;
    }
    emit_state(app, true);
    Ok(())
}

// On Windows WebView2 (Tauri 2), WebviewWindowBuilder::build() MUST NOT execute on
// the main UI thread (synchronous #[tauri::command]) or CreateCoreWebView2Controller
// deadlocks waiting for the blocked UI message pump. Keep all window commands async
// on spawn_blocking, matching todo_hud.rs and arbitration_capture.rs.
#[tauri::command]
pub async fn ordis_float_show(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || show_window(&app))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ordis_float_hide(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || hide_window(&app))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ordis_float_geometry(app: tauri::AppHandle) -> Result<OrdisWindowGeometry, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let monitors = refresh_monitors_cache(&app);
        let Some(w) = app.get_webview_window(ORDIS_WINDOW_LABEL) else {
            let (x, y, scale_factor) = default_initial_bounds(&monitors);
            let size = (DEFAULT_COMPACT_LOGICAL_SIZE * scale_factor).round().max(64.0) as u32;
            return Ok(OrdisWindowGeometry {
                x,
                y,
                width: size,
                height: size,
                scale_factor,
                monitors,
            });
        };

        let pos = w.outer_position().map_err(|e| e.to_string())?;
        let size = w.outer_size().map_err(|e| e.to_string())?;
        let scale = w.scale_factor().unwrap_or(1.0);
        Ok(OrdisWindowGeometry {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
            scale_factor: if scale.is_finite() && scale > 0.0 {
                scale
            } else {
                1.0
            },
            monitors,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ordis_float_set_bounds(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    dragging: Option<bool>,
    allow_straddle: Option<bool>,
    app: tauri::AppHandle,
) -> Result<(i32, i32), String> {
    let seq = next_bounds_seq(&BOUNDS_SEQ);
    let straddle = dragging.unwrap_or(false) || allow_straddle.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = WINDOW_OP_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let w_clamped = width.clamp(MIN_WINDOW_PHYS_SIZE, MAX_WINDOW_PHYS_SIZE);
        let h_clamped = height.clamp(MIN_WINDOW_PHYS_SIZE, MAX_WINDOW_PHYS_SIZE);
        let Some(window) = app.get_webview_window(ORDIS_WINDOW_LABEL) else {
            return Err(crate::i18n_error::code("ORDIS_FLOAT_NOT_INITIALIZED"));
        };
        let monitors = cached_monitors(&app);
        let (cx, cy) = clamp_bounds_to_monitors_with_mode(
            x,
            y,
            w_clamped,
            h_clamped,
            &monitors,
            straddle,
        );
        if !is_bounds_seq_current(seq, &BOUNDS_SEQ) {
            return Ok((cx, cy));
        }
        apply_bounds_atomic(Some(&app), &window, cx, cy, w_clamped, h_clamped)?;
        Ok((cx, cy))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn ordis_float_set_perched_target(
    hwnd: Option<isize>,
    rel_win_x: Option<i32>,
    rel_win_y: Option<i32>,
    pet_width: Option<i32>,
) -> Result<bool, String> {
    let target = hwnd.unwrap_or(0);
    if target == 0 {
        PERCHED_TARGET_HWND.store(0, Ordering::SeqCst);
        return Ok(false);
    }
    PERCHED_REL_WIN_X.store(rel_win_x.unwrap_or(24), Ordering::Relaxed);
    PERCHED_REL_WIN_Y.store(rel_win_y.unwrap_or(-96), Ordering::Relaxed);
    PERCHED_PET_WIDTH.store(pet_width.unwrap_or(116).clamp(64, 320), Ordering::Relaxed);
    PERCHED_TARGET_HWND.store(target, Ordering::SeqCst);
    Ok(true)
}

#[tauri::command]
pub fn ordis_float_cursor_pos() -> Result<(i32, i32), String> {
    read_cursor_pos()
}

#[tauri::command]
pub fn ordis_float_set_hit_regions(
    regions: Vec<OrdisHitRegion>,
    capture_all: bool,
    scale_factor: Option<f64>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    {
        let mut guard = hit_test_store().lock().unwrap_or_else(|e| e.into_inner());
        guard.capture_all = capture_all;
        if let Some(s) = scale_factor {
            if s.is_finite() && s > 0.0 {
                guard.scale_factor = s;
            }
        }
        guard.regions = regions.into_iter().take(24).collect();
        bump_hit_test_gen(&HIT_TEST_GEN);
        CAPTURE_ALL_ACTIVE.store(capture_all, Ordering::SeqCst);
    }
    sync_ordis_click_through(&app);
    #[cfg(windows)]
    notify_click_through_timer_sync();
    Ok(())
}

#[tauri::command]
pub async fn ordis_float_focus(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(window) = app.get_webview_window(ORDIS_WINDOW_LABEL) {
            let _ = window.set_focus();
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn normalize_open_assistant_tab(tab: Option<&str>) -> &'static str {
    match tab.map(str::trim) {
        Some("todo") => "todo",
        Some("routine") => "routine",
        Some("settings") => "settings",
        _ => "copilot",
    }
}

#[tauri::command]
pub async fn ordis_open_assistant(
    tab: Option<String>,
    prompt: Option<String>,
    auto_send: Option<bool>,
    session_id: Option<String>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(main) = app.get_webview_window("main") {
            crate::app_preferences::reveal_main_window(&main);
        }
        if tab.as_deref().map(str::trim) == Some("reveal") {
            return Ok(());
        }
        let normalized_tab = normalize_open_assistant_tab(tab.as_deref());
        let clean_prompt = prompt
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let clean_session_id = session_id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let _ = app.emit_to(
            "main",
            "ordis-open-assistant",
            serde_json::json!({
                "tab": normalized_tab,
                "prompt": clean_prompt,
                "autoSend": auto_send.unwrap_or(true),
                "sessionId": clean_session_id,
            }),
        );
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ordis_open_notice_target(kind: String, app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let clean_kind = kind.trim().to_string();
        if let Some(main) = app.get_webview_window("main") {
            crate::app_preferences::reveal_main_window(&main);
        }
        let _ = app.emit_to(
            "main",
            "ordis-open-notice",
            serde_json::json!({ "kind": clean_kind }),
        );
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn is_notification_takeover_active(app: &tauri::AppHandle) -> bool {
    NOTIFICATION_TAKEOVER_ENABLED.load(Ordering::Relaxed)
        && app
            .get_webview_window(ORDIS_WINDOW_LABEL)
            .is_some_and(|w| w.is_visible().unwrap_or(false))
}

#[tauri::command]
pub fn ordis_set_notification_takeover(enabled: bool) {
    NOTIFICATION_TAKEOVER_ENABLED.store(enabled, Ordering::Relaxed);
}

#[tauri::command]
pub fn ordis_float_set_shortcut(mode: String) -> Result<(), String> {
    QUICK_ASK_SHORTCUT.store(parse_shortcut_mode(&mode), Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub fn ordis_float_set_ptt_shortcut(shortcut: String) -> Result<String, String> {
    let (binding, label) = parse_ptt_shortcut(&shortcut)?;
    PTT_SHORTCUT_PACKED.store(binding.pack(), Ordering::SeqCst);
    *ptt_label_store().lock().unwrap_or_else(|e| e.into_inner()) = label.clone();
    KEY_EVENTS_OVERFLOWED.store(true, Ordering::SeqCst);
    #[cfg(windows)]
    wake_observer_for_key_events();
    Ok(label)
}

#[tauri::command]
pub fn ordis_float_get_shortcuts() -> serde_json::Value {
    let quick_ask = shortcut_mode_name(QUICK_ASK_SHORTCUT.load(Ordering::Relaxed));
    let ptt = ptt_label_store()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    serde_json::json!({
        "quickAsk": quick_ask,
        "ptt": ptt,
    })
}

/// Starts the isolated low-level keyboard hook thread and the observer/click-through
/// thread for global Quick-Ask, Push-to-Talk, perched-window tracking, and hit-testing.
pub fn initialize(app: &tauri::AppHandle) {
    #[cfg(windows)]
    {
        let mut handles = hook_threads_store()
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if HOOK_INITIALIZED.swap(true, Ordering::SeqCst) {
            return;
        }
        HOOK_SHUTDOWN.store(false, Ordering::SeqCst);
        KEY_EVENTS_WAKE_PENDING.store(false, Ordering::SeqCst);
        KEY_EVENTS_OVERFLOWED.store(false, Ordering::SeqCst);
        KEY_EVENTS_PENDING_PTT_RELEASE.store(false, Ordering::SeqCst);

        let (key_tx, key_rx) = std::sync::mpsc::sync_channel::<KeyHookEvent>(KEY_EVENT_CHANNEL_CAPACITY);
        let observer_app = app.clone();
        handles.observer = std::thread::Builder::new()
            .name("ordis-float-observer".into())
            .spawn(move || run_windows_observer_thread(observer_app, key_rx))
            .ok();
        handles.key_hook = std::thread::Builder::new()
            .name("ordis-key-hook".into())
            .spawn(move || run_windows_key_hook_thread(key_tx))
            .ok();
    }
    #[cfg(not(windows))]
    {
        let _ = app;
    }
}

#[cfg(windows)]
fn post_wm_quit(tid: u32) {
    if tid != 0 {
        unsafe {
            let _ = ::windows::Win32::UI::WindowsAndMessaging::PostThreadMessageW(
                tid,
                ::windows::Win32::UI::WindowsAndMessaging::WM_QUIT,
                ::windows::Win32::Foundation::WPARAM(0),
                ::windows::Win32::Foundation::LPARAM(0),
            );
        }
    }
}

pub fn shutdown() {
    #[cfg(windows)]
    {
        let (key_handle, observer_handle) = {
            let mut handles = hook_threads_store()
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            HOOK_SHUTDOWN.store(true, Ordering::SeqCst);
            (handles.key_hook.take(), handles.observer.take())
        };

        post_wm_quit(KEY_HOOK_THREAD_ID.swap(0, Ordering::SeqCst));
        post_wm_quit(OBSERVER_THREAD_ID.swap(0, Ordering::SeqCst));

        let current_id = std::thread::current().id();
        if let Some(handle) = key_handle {
            if handle.thread().id() != current_id {
                let _ = handle.join();
            }
        }
        if let Some(handle) = observer_handle {
            if handle.thread().id() != current_id {
                let _ = handle.join();
            }
        }

        KEY_HOOK_THREAD_ID.store(0, Ordering::SeqCst);
        OBSERVER_THREAD_ID.store(0, Ordering::SeqCst);
        KEY_EVENTS_WAKE_PENDING.store(false, Ordering::SeqCst);
        KEY_EVENTS_OVERFLOWED.store(false, Ordering::SeqCst);
        KEY_EVENTS_PENDING_PTT_RELEASE.store(false, Ordering::SeqCst);
        HOOK_INITIALIZED.store(false, Ordering::SeqCst);
    }
}

const KEY_EVENT_CHANNEL_CAPACITY: usize = 64;
#[cfg(windows)]
const WM_ORDIS_PERCH_SYNC: u32 = 0x8004;
#[cfg(windows)]
const WM_ORDIS_PERCH_DETACHED: u32 = 0x8005;
#[cfg(windows)]
const WM_ORDIS_CLICK_THROUGH_TIMER_SYNC: u32 = 0x8006;
#[cfg(windows)]
const WM_ORDIS_KEY_EVENTS_READY: u32 = 0x8007;

#[cfg(windows)]
mod win_event_ffi {
    use std::ffi::c_void;
    use windows::Win32::Foundation::HWND;

    pub type HWINEVENTHOOK = *mut c_void;
    pub type WinEventProc = unsafe extern "system" fn(
        h_win_event_hook: HWINEVENTHOOK,
        event: u32,
        hwnd: HWND,
        id_object: i32,
        id_child: i32,
        id_event_thread: u32,
        dwms_event_time: u32,
    );

    pub const EVENT_SYSTEM_MINIMIZESTART: u32 = 0x0016;
    pub const EVENT_OBJECT_DESTROY: u32 = 0x8001;
    pub const EVENT_OBJECT_HIDE: u32 = 0x8003;
    pub const EVENT_OBJECT_LOCATIONCHANGE: u32 = 0x800B;
    pub const WINEVENT_OUTOFCONTEXT: u32 = 0x0000;
    pub const WINEVENT_SKIPOWNPROCESS: u32 = 0x0002;

    #[link(name = "user32")]
    extern "system" {
        pub fn SetWinEventHook(
            event_min: u32,
            event_max: u32,
            hmod_win_event_proc: *mut c_void,
            pfn_win_event_proc: Option<WinEventProc>,
            id_process: u32,
            id_thread: u32,
            dw_flags: u32,
        ) -> HWINEVENTHOOK;
        pub fn UnhookWinEvent(h_win_event_hook: HWINEVENTHOOK) -> i32;
    }
}

#[cfg(windows)]
unsafe extern "system" fn perched_win_event_proc(
    _hook: win_event_ffi::HWINEVENTHOOK,
    event: u32,
    hwnd: windows::Win32::Foundation::HWND,
    id_object: i32,
    id_child: i32,
    _id_event_thread: u32,
    dwms_event_time: u32,
) {
    use windows::Win32::Foundation::{LPARAM, RECT, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowRect, IsIconic, IsWindowVisible, PostThreadMessageW,
    };

    if id_object != 0 || id_child != 0 {
        return;
    }
    let tracked = PERCHED_TARGET_HWND.load(Ordering::Relaxed);
    if tracked == 0 || hwnd.0 as isize != tracked {
        return;
    }

    let tid = OBSERVER_THREAD_ID.load(Ordering::Relaxed);
    if event == win_event_ffi::EVENT_SYSTEM_MINIMIZESTART
        || event == win_event_ffi::EVENT_OBJECT_DESTROY
        || event == win_event_ffi::EVENT_OBJECT_HIDE
        || IsIconic(hwnd).as_bool()
        || !IsWindowVisible(hwnd).as_bool()
    {
        PERCHED_TARGET_HWND.store(0, Ordering::SeqCst);
        if tid != 0 {
            let _ = PostThreadMessageW(
                tid,
                WM_ORDIS_PERCH_DETACHED,
                WPARAM(tracked as usize),
                LPARAM(0),
            );
        }
        return;
    }

    if event != win_event_ffi::EVENT_OBJECT_LOCATIONCHANGE {
        return;
    }

    let mut rect = RECT::default();
    if GetWindowRect(hwnd, &mut rect).is_err() {
        return;
    }
    let width = rect.right - rect.left;
    let rel_x = PERCHED_REL_WIN_X.load(Ordering::Relaxed);
    let rel_y = PERCHED_REL_WIN_Y.load(Ordering::Relaxed);
    let pet_w = PERCHED_PET_WIDTH.load(Ordering::Relaxed);

    if compute_perched_window_origin(rect.left, rect.top, width, rel_x, rel_y, pet_w).is_none() {
        PERCHED_TARGET_HWND.store(0, Ordering::SeqCst);
        if tid != 0 {
            let _ = PostThreadMessageW(
                tid,
                WM_ORDIS_PERCH_DETACHED,
                WPARAM(tracked as usize),
                LPARAM(0),
            );
        }
        return;
    }

    let now_u64 = u64::from(dwms_event_time);
    let prev_emit = PERCHED_LAST_EMIT_MS.load(Ordering::Relaxed);
    if now_u64.wrapping_sub(prev_emit) >= 16 && tid != 0 {
        PERCHED_LAST_EMIT_MS.store(now_u64, Ordering::Relaxed);
        let packed_xy = ((i64::from(rect.left) & 0xFFFF_FFFF) | (i64::from(rect.top) << 32)) as isize;
        let _ = PostThreadMessageW(
            tid,
            WM_ORDIS_PERCH_SYNC,
            WPARAM(tracked as usize),
            LPARAM(packed_xy),
        );
    }
}

#[cfg(windows)]
std::thread_local! {
    static KEY_EVENT_TX: std::cell::RefCell<Option<std::sync::mpsc::SyncSender<KeyHookEvent>>> =
        const { std::cell::RefCell::new(None) };
}

#[cfg(windows)]
struct KeyEventTxGuard;

#[cfg(windows)]
impl Drop for KeyEventTxGuard {
    fn drop(&mut self) {
        KEY_EVENT_TX.with(|cell| {
            *cell.borrow_mut() = None;
        });
    }
}

#[cfg(windows)]
fn wake_observer_for_key_events() {
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::PostThreadMessageW;

    if !KEY_EVENTS_WAKE_PENDING.swap(true, Ordering::SeqCst) {
        let obs_tid = OBSERVER_THREAD_ID.load(Ordering::SeqCst);
        if obs_tid == 0
            || unsafe {
                PostThreadMessageW(obs_tid, WM_ORDIS_KEY_EVENTS_READY, WPARAM(0), LPARAM(0))
            }
            .is_err()
        {
            KEY_EVENTS_WAKE_PENDING.store(false, Ordering::SeqCst);
        }
    }
}

#[cfg(windows)]
unsafe extern "system" fn low_level_keyboard_proc(
    code: i32,
    wparam: windows::Win32::Foundation::WPARAM,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::Win32::Foundation::LRESULT {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, VK_CONTROL, VK_LCONTROL, VK_LMENU, VK_LSHIFT, VK_LWIN, VK_MENU,
        VK_RCONTROL, VK_RMENU, VK_RSHIFT, VK_RWIN, VK_SHIFT,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, KBDLLHOOKSTRUCT, LLKHF_INJECTED, WM_KEYDOWN, WM_KEYUP, WM_SYSKEYDOWN,
        WM_SYSKEYUP,
    };

    if code >= 0 && lparam.0 != 0 {
        let mode = QUICK_ASK_SHORTCUT.load(Ordering::Relaxed);
        let ptt_binding = PttBinding::unpack(PTT_SHORTCUT_PACKED.load(Ordering::Relaxed));
        if mode != SHORTCUT_OFF || ptt_binding.enabled {
            let kb = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
            let injected = (kb.flags.0 & LLKHF_INJECTED.0) != 0;
            if !injected {
                let msg = wparam.0 as u32;
                let is_down = msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN;
                let is_up = msg == WM_KEYUP || msg == WM_SYSKEYUP;
                let vk = kb.vkCode as u16;
                if (is_down || is_up)
                    && is_relevant_key_event(mode, ptt_binding, vk, is_down, is_up)
                {
                    let alt_down = GetAsyncKeyState(i32::from(VK_MENU.0)) < 0
                        || GetAsyncKeyState(i32::from(VK_LMENU.0)) < 0
                        || GetAsyncKeyState(i32::from(VK_RMENU.0)) < 0;
                    let ctrl_down = GetAsyncKeyState(i32::from(VK_CONTROL.0)) < 0
                        || GetAsyncKeyState(i32::from(VK_LCONTROL.0)) < 0
                        || GetAsyncKeyState(i32::from(VK_RCONTROL.0)) < 0;
                    let shift_down = GetAsyncKeyState(i32::from(VK_SHIFT.0)) < 0
                        || GetAsyncKeyState(i32::from(VK_LSHIFT.0)) < 0
                        || GetAsyncKeyState(i32::from(VK_RSHIFT.0)) < 0;
                    let win_down = GetAsyncKeyState(i32::from(VK_LWIN.0)) < 0
                        || GetAsyncKeyState(i32::from(VK_RWIN.0)) < 0;

                    let evt = KeyHookEvent {
                        vk,
                        now_ms: kb.time,
                        is_down,
                        is_up,
                        alt_down,
                        ctrl_down,
                        shift_down,
                        win_down,
                    };

                    let should_wake = KEY_EVENT_TX.with(|cell| {
                        cell.borrow().as_ref().is_some_and(|tx| {
                            enqueue_key_event_to_channel(
                                tx,
                                evt,
                                ptt_binding,
                                &KEY_EVENTS_OVERFLOWED,
                                &KEY_EVENTS_PENDING_PTT_RELEASE,
                            )
                        })
                    });
                    if should_wake {
                        wake_observer_for_key_events();
                    }
                }
            }
        }
    }

    CallNextHookEx(None, code, wparam, lparam)
}

#[cfg(windows)]
fn run_windows_key_hook_thread(tx: std::sync::mpsc::SyncSender<KeyHookEvent>) {
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetMessageW, PeekMessageW, SetWindowsHookExW, UnhookWindowsHookEx, MSG, PM_NOREMOVE,
        WH_KEYBOARD_LL,
    };

    let mut msg = MSG::default();
    unsafe {
        let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
    }

    let tid = unsafe { GetCurrentThreadId() };
    KEY_HOOK_THREAD_ID.store(tid, Ordering::SeqCst);
    if HOOK_SHUTDOWN.load(Ordering::SeqCst) {
        KEY_HOOK_THREAD_ID.store(0, Ordering::SeqCst);
        return;
    }

    KEY_EVENT_TX.with(|cell| {
        *cell.borrow_mut() = Some(tx);
    });
    let _tx_guard = KeyEventTxGuard;

    let hook = unsafe { SetWindowsHookExW(WH_KEYBOARD_LL, Some(low_level_keyboard_proc), None, 0) };
    let Ok(hook_handle) = hook else {
        KEY_HOOK_THREAD_ID.store(0, Ordering::SeqCst);
        return;
    };

    if !HOOK_SHUTDOWN.load(Ordering::SeqCst) {
        loop {
            let status = unsafe { GetMessageW(&mut msg, None, 0, 0) };
            if status.0 <= 0 {
                break;
            }
        }
    }

    unsafe {
        let _ = UnhookWindowsHookEx(hook_handle);
    }
    KEY_HOOK_THREAD_ID.store(0, Ordering::SeqCst);
}

#[cfg(windows)]
fn reconcile_click_through_timer(hit_timer: &mut usize) {
    use windows::Win32::UI::WindowsAndMessaging::{KillTimer, SetTimer};

    let desired = should_poll_click_through_now();
    if desired && *hit_timer == 0 {
        *hit_timer = unsafe { SetTimer(None, 0, 20, None) };
    } else if !desired && *hit_timer != 0 {
        unsafe {
            let _ = KillTimer(None, *hit_timer);
        }
        *hit_timer = 0;
    }
}

#[cfg(windows)]
fn dispatch_quick_ask_shortcut(app: &tauri::AppHandle) {
    if !should_dispatch_quick_ask_shortcut(
        HOOK_SHUTDOWN.load(Ordering::SeqCst),
        ORDIS_FLOAT_HWND.load(Ordering::SeqCst),
    ) {
        return;
    }
    if crate::world_notify::notification_game_foreground() {
        return;
    }
    let app_main = app.clone();
    let _ = app.run_on_main_thread(move || {
        if !should_dispatch_quick_ask_shortcut(
            HOOK_SHUTDOWN.load(Ordering::SeqCst),
            ORDIS_FLOAT_HWND.load(Ordering::SeqCst),
        ) {
            return;
        }
        if let Some(window) = app_main.get_webview_window(ORDIS_WINDOW_LABEL) {
            if window.is_visible().unwrap_or(false) {
                let _ = app_main.emit_to(
                    ORDIS_WINDOW_LABEL,
                    "ordis-float-quick-ask",
                    serde_json::json!({ "source": "shortcut" }),
                );
                let _ = window.set_focus();
            }
        }
    });
}

#[cfg(windows)]
fn drain_key_events(
    app: &tauri::AppHandle,
    key_rx: &std::sync::mpsc::Receiver<KeyHookEvent>,
    processor: &mut KeyHookEventProcessor,
) {
    use windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;

    KEY_EVENTS_WAKE_PENDING.store(false, Ordering::SeqCst);
    let mode = QUICK_ASK_SHORTCUT.load(Ordering::Relaxed);
    let ptt_binding = PttBinding::unpack(PTT_SHORTCUT_PACKED.load(Ordering::Relaxed));
    drain_and_reconcile_key_events(
        key_rx,
        processor,
        mode,
        ptt_binding,
        &KEY_EVENTS_OVERFLOWED,
        &KEY_EVENTS_PENDING_PTT_RELEASE,
        |vk| unsafe { GetAsyncKeyState(i32::from(vk)) < 0 },
        |active| {
            let shortcut = ptt_label_store()
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clone();
            let _ = app.emit(
                "ordis-ptt-state",
                serde_json::json!({
                    "active": active,
                    "shortcut": shortcut,
                }),
            );
        },
        || dispatch_quick_ask_shortcut(app),
    );
}

#[cfg(windows)]
fn run_windows_observer_thread(
    app: tauri::AppHandle,
    key_rx: std::sync::mpsc::Receiver<KeyHookEvent>,
) {
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetMessageW, KillTimer, PeekMessageW, MSG, PM_NOREMOVE, WM_TIMER,
    };

    let mut msg = MSG::default();
    unsafe {
        let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
    }

    let tid = unsafe { GetCurrentThreadId() };
    OBSERVER_THREAD_ID.store(tid, Ordering::SeqCst);
    if HOOK_SHUTDOWN.load(Ordering::SeqCst) {
        OBSERVER_THREAD_ID.store(0, Ordering::SeqCst);
        return;
    }

    let win_event_flags =
        win_event_ffi::WINEVENT_OUTOFCONTEXT | win_event_ffi::WINEVENT_SKIPOWNPROCESS;
    let sys_event_hook = unsafe {
        win_event_ffi::SetWinEventHook(
            win_event_ffi::EVENT_SYSTEM_MINIMIZESTART,
            win_event_ffi::EVENT_SYSTEM_MINIMIZESTART,
            std::ptr::null_mut(),
            Some(perched_win_event_proc),
            0,
            0,
            win_event_flags,
        )
    };
    let obj_event_hook = unsafe {
        win_event_ffi::SetWinEventHook(
            win_event_ffi::EVENT_OBJECT_DESTROY,
            win_event_ffi::EVENT_OBJECT_LOCATIONCHANGE,
            std::ptr::null_mut(),
            Some(perched_win_event_proc),
            0,
            0,
            win_event_flags,
        )
    };

    let mut processor = KeyHookEventProcessor::default();
    let mut hit_timer: usize = 0;
    reconcile_click_through_timer(&mut hit_timer);
    drain_key_events(&app, &key_rx, &mut processor);

    if !HOOK_SHUTDOWN.load(Ordering::SeqCst) {
        loop {
            let status = unsafe { GetMessageW(&mut msg, None, 0, 0) };
            if status.0 <= 0 {
                break;
            }
            if msg.message == WM_ORDIS_CLICK_THROUGH_TIMER_SYNC {
                reconcile_click_through_timer(&mut hit_timer);
            } else if msg.message == WM_TIMER {
                reconcile_click_through_timer(&mut hit_timer);
                if hit_timer != 0 {
                    sync_ordis_click_through(&app);
                }
            } else if msg.message == WM_ORDIS_KEY_EVENTS_READY {
                drain_key_events(&app, &key_rx, &mut processor);
            } else if msg.message == WM_ORDIS_PERCH_SYNC {
                let tracked_hwnd = msg.wParam.0 as isize;
                let packed = msg.lParam.0 as i64;
                let win_x = (packed & 0xFFFF_FFFF) as i32;
                let win_y = (packed >> 32) as i32;
                let bounds = inspect_tracked_window_bounds(tracked_hwnd);
                let _ = app.emit_to(
                    ORDIS_WINDOW_LABEL,
                    "ordis-perched-window-sync",
                    serde_json::json!({
                        "hwnd": tracked_hwnd,
                        "winX": win_x,
                        "winY": win_y,
                        "detached": false,
                        "trackedWindow": bounds,
                    }),
                );
            } else if msg.message == WM_ORDIS_PERCH_DETACHED {
                let tracked_hwnd = msg.wParam.0 as isize;
                let _ = app.emit_to(
                    ORDIS_WINDOW_LABEL,
                    "ordis-perched-window-sync",
                    serde_json::json!({
                        "hwnd": tracked_hwnd,
                        "detached": true,
                    }),
                );
            }
        }
    }

    unsafe {
        if hit_timer != 0 {
            let _ = KillTimer(None, hit_timer);
        }
        if !sys_event_hook.is_null() {
            let _ = win_event_ffi::UnhookWinEvent(sys_event_hook);
        }
        if !obj_event_hook.is_null() {
            let _ = win_event_ffi::UnhookWinEvent(obj_event_hook);
        }
    }
    OBSERVER_THREAD_ID.store(0, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dual_monitors() -> Vec<OrdisMonitorInfo> {
        vec![
            OrdisMonitorInfo {
                x: -1920,
                y: 0,
                width: 1920,
                height: 1040,
                scale_factor: 1.0,
                primary: false,
            },
            OrdisMonitorInfo {
                x: 0,
                y: 0,
                width: 2560,
                height: 1400,
                scale_factor: 1.25,
                primary: true,
            },
        ]
    }

    #[test]
    fn clamp_bounds_supports_negative_secondary_monitor() {
        let monitors = dual_monitors();
        assert_eq!(
            clamp_bounds_to_monitors(-1500, 300, 116, 116, &monitors),
            (-1500, 300)
        );
        // Far past left edge of left monitor clamps to -1920.
        assert_eq!(
            clamp_bounds_to_monitors(-2400, 300, 116, 116, &monitors),
            (-1920, 300)
        );
    }

    #[test]
    fn clamp_bounds_recovers_window_off_disconnected_monitor() {
        let single = vec![OrdisMonitorInfo {
            x: 0,
            y: 0,
            width: 1920,
            height: 1040,
            scale_factor: 1.0,
            primary: true,
        }];
        assert_eq!(
            clamp_bounds_to_monitors(3100, 1300, 116, 116, &single),
            (1920 - 116, 1040 - 116)
        );
    }

    #[test]
    fn default_initial_bounds_uses_primary_monitor_bottom_right() {
        let monitors = dual_monitors();
        let (x, y, scale) = default_initial_bounds(&monitors);
        assert_eq!(scale, 1.25);
        assert!(x > 2000 && x < 2560);
        assert!(y > 1000 && y < 1400);
    }

    #[test]
    fn double_shift_detector_triggers_only_on_clean_fast_double_tap() {
        let mut det = DoubleShiftDetector::default();

        // Clean double tap (with simulated key auto-repeat on first hold ignored)
        det.on_shift_down(1000);
        det.on_shift_down(1040); // auto-repeat ignored
        assert!(!det.on_shift_up(1090));
        det.on_shift_down(1210);
        assert!(det.on_shift_up(1280));

        // Immediate third tap within cooldown must NOT fire twice
        det.on_shift_down(1350);
        assert!(!det.on_shift_up(1410));

        // Long Shift hold (e.g. Warframe sprinting) must NOT count as a tap
        det.on_shift_down(3000);
        assert!(!det.on_shift_up(3400));
        det.on_shift_down(3480);
        assert!(!det.on_shift_up(3550));

        // Shift + other key (e.g. Shift+W or capital letter) must NOT trigger
        det.on_shift_down(5000);
        assert!(!det.on_shift_up(5080));
        det.on_other_key_down();
        det.on_shift_down(5150);
        assert!(!det.on_shift_up(5220));

        // Too slow (>380ms gap) must NOT trigger
        det.on_shift_down(7000);
        assert!(!det.on_shift_up(7080));
        det.on_shift_down(7520);
        assert!(!det.on_shift_up(7590));
    }

    #[test]
    fn parse_shortcut_mode_defaults_to_alt_space_and_preserves_double_shift() {
        assert_eq!(parse_shortcut_mode(""), SHORTCUT_ALT_SPACE);
        assert_eq!(parse_shortcut_mode("alt_space"), SHORTCUT_ALT_SPACE);
        assert_eq!(parse_shortcut_mode("Alt+Space"), SHORTCUT_ALT_SPACE);
        assert_eq!(parse_shortcut_mode("double_shift"), SHORTCUT_DOUBLE_SHIFT);
        assert_eq!(parse_shortcut_mode("ctrl_shift_space"), SHORTCUT_CTRL_SHIFT_SPACE);
        assert_eq!(parse_shortcut_mode("off"), SHORTCUT_OFF);
    }

    #[test]
    fn ptt_binding_pack_parse_and_detector_handle_hold_and_release() {
        let (binding, label) = parse_ptt_shortcut("Alt+V").unwrap();
        assert_eq!(label, "Alt+V");
        assert!(binding.enabled && binding.alt && !binding.ctrl && !binding.shift);
        assert_eq!(binding.vk, u16::from(b'V'));
        assert_eq!(PttBinding::unpack(binding.pack()), binding);

        let (off_binding, off_label) = parse_ptt_shortcut("off").unwrap();
        assert!(!off_binding.enabled);
        assert_eq!(off_label, "off");
        assert!(parse_ptt_shortcut("V").is_err(), "letter without modifier rejected");
        assert!(parse_ptt_shortcut("F8").is_ok());

        let mut det = PttDetector::default();
        // Press V without Alt -> ignored
        assert_eq!(det.on_key_event(binding, u16::from(b'V'), true, false, false, false, false, false), None);
        // Press Alt+V -> activates
        assert_eq!(det.on_key_event(binding, u16::from(b'V'), true, false, true, false, false, false), Some(true));
        // Auto-repeat while held -> no duplicate emit
        assert_eq!(det.on_key_event(binding, u16::from(b'V'), true, false, true, false, false, false), None);
        // Release Alt while V still held -> deactivates
        assert_eq!(det.on_key_event(binding, 0xA4, false, true, false, false, false, false), Some(false));
        // Subsequent release of V -> already inactive
        assert_eq!(det.on_key_event(binding, u16::from(b'V'), false, true, false, false, false, false), None);
    }

    #[test]
    fn notification_takeover_defaults_enabled_and_toggles_atomically() {
        assert!(NOTIFICATION_TAKEOVER_ENABLED.load(Ordering::Relaxed));
        ordis_set_notification_takeover(false);
        assert!(!NOTIFICATION_TAKEOVER_ENABLED.load(Ordering::Relaxed));
        ordis_set_notification_takeover(true);
        assert!(NOTIFICATION_TAKEOVER_ENABLED.load(Ordering::Relaxed));
    }

    #[test]
    fn bounds_seq_rejects_stale_updates_and_accepts_latest() {
        let counter = AtomicU64::new(0);
        let seq1 = next_bounds_seq(&counter);
        let seq2 = next_bounds_seq(&counter);
        let seq3 = next_bounds_seq(&counter);
        assert_eq!((seq1, seq2, seq3), (1, 2, 3));
        assert!(!is_bounds_seq_current(seq1, &counter));
        assert!(!is_bounds_seq_current(seq2, &counter));
        assert!(is_bounds_seq_current(seq3, &counter));
    }

    #[test]
    fn double_shift_and_combo_cooldown_handle_u32_tick_wraparound() {
        // 49.7-day KBDLLHOOKSTRUCT::time u32 wraparound during double-tap gap.
        let mut det = DoubleShiftDetector::default();
        det.on_shift_down(u32::MAX - 100);
        assert!(!det.on_shift_up(u32::MAX - 20)); // 80ms hold
        det.on_shift_down(40);
        assert!(det.on_shift_up(100)); // 60ms hold, 121ms gap across wraparound

        // Cooldown immediately after wraparound must still block rapid re-trigger.
        det.on_shift_down(150);
        assert!(!det.on_shift_up(200));
        det.on_shift_down(250);
        assert!(!det.on_shift_up(300)); // 200ms since last fire (<450ms)

        // Long Shift hold spanning u32::MAX must NOT be misclassified as a 0ms short tap.
        let mut hold_det = DoubleShiftDetector::default();
        hold_det.on_shift_down(u32::MAX - 200);
        assert!(!hold_det.on_shift_up(200)); // 401ms hold (>260ms)
        hold_det.on_shift_down(250);
        assert!(!hold_det.on_shift_up(300)); // no prior clean tap

        // Cooldown spanning u32::MAX must unblock once >=450ms has elapsed after wrap.
        let mut cool_det = DoubleShiftDetector::default();
        cool_det.on_shift_down(u32::MAX - 250);
        assert!(!cool_det.on_shift_up(u32::MAX - 200));
        cool_det.on_shift_down(u32::MAX - 150);
        assert!(cool_det.on_shift_up(u32::MAX - 100)); // fired at u32::MAX - 100
        cool_det.on_shift_down(50);
        assert!(!cool_det.on_shift_up(100));
        cool_det.on_shift_down(150);
        assert!(!cool_det.on_shift_up(200)); // 301ms elapsed (<450ms) -> blocked
        cool_det.on_shift_down(360);
        assert!(!cool_det.on_shift_up(400));
        cool_det.on_shift_down(440);
        assert!(cool_det.on_shift_up(480)); // 581ms elapsed (>=450ms) -> fires

        // Combo shortcut cooldown handles initial t=0 and u32::MAX wraparound.
        let mut combo = ComboCooldown::default();
        assert!(combo.try_fire(0)); // first fire works even at tick 0
        assert!(!combo.try_fire(349));
        assert!(combo.try_fire(u32::MAX - 100));
        assert!(!combo.try_fire(100)); // 201ms elapsed (<350ms)
        assert!(combo.try_fire(250)); // 351ms elapsed (>=350ms)
    }

    #[test]
    fn normalize_open_assistant_tab_preserves_settings_todo_routine_and_defaults_copilot() {
        assert_eq!(normalize_open_assistant_tab(Some("settings")), "settings");
        assert_eq!(normalize_open_assistant_tab(Some("  settings  ")), "settings");
        assert_eq!(normalize_open_assistant_tab(Some("todo")), "todo");
        assert_eq!(normalize_open_assistant_tab(Some("routine")), "routine");
        assert_eq!(normalize_open_assistant_tab(Some("copilot")), "copilot");
        assert_eq!(normalize_open_assistant_tab(Some("unknown")), "copilot");
        assert_eq!(normalize_open_assistant_tab(None), "copilot");
    }

    #[test]
    fn desktop_window_rect_filtering_caps_z_order_and_rejects_tiny_or_offscreen() {
        assert!(is_valid_desktop_window_rect(0, 0, 1280, 720));
        assert!(is_valid_desktop_window_rect(-1920, 40, 1920, 1040));
        assert!(!is_valid_desktop_window_rect(0, 0, 199, 300));
        assert!(!is_valid_desktop_window_rect(0, 0, 400, 119));
        assert!(!is_valid_desktop_window_rect(-32000, -32000, 800, 600));

        let mut candidates = Vec::new();
        candidates.push(DesktopWindowRect {
            hwnd: 101,
            x: 10,
            y: 10,
            width: 100,
            height: 80,
            is_foreground: false,
            category: "other".into(),
        });
        candidates.push(DesktopWindowRect {
            hwnd: 102,
            x: -32000,
            y: -32000,
            width: 1200,
            height: 800,
            is_foreground: false,
            category: "browser".into(),
        });
        for idx in 0..15 {
            candidates.push(DesktopWindowRect {
                hwnd: 200 + idx as isize,
                x: idx * 40,
                y: idx * 20,
                width: 800,
                height: 600,
                is_foreground: idx == 0,
                category: "editor".into(),
            });
        }

        let filtered = filter_desktop_window_rects(candidates);
        assert_eq!(filtered.len(), MAX_DESKTOP_WINDOW_EDGES);
        assert!(filtered[0].is_foreground);
        assert_eq!(filtered[0].x, 0);
        assert!(!filtered[1].is_foreground);

        let serialized = serde_json::to_value(&filtered[0]).unwrap();
        assert_eq!(serialized["hwnd"], 200);
        assert_eq!(serialized["isForeground"], true);
        assert_eq!(serialized["category"], "editor");
        assert_eq!(serialized["width"], 800);
        assert_eq!(serialized["height"], 600);
    }

    #[test]
    fn z_order_culling_skips_windows_whose_top_perch_anchor_is_occluded() {
        let z_ordered = vec![
            DesktopWindowRect {
                hwnd: 1001,
                x: 100,
                y: 50,
                width: 800,
                height: 600,
                is_foreground: true,
                category: "editor".into(),
            },
            DesktopWindowRect {
                hwnd: 1002,
                x: 200,
                y: 120,
                width: 800,
                height: 600,
                is_foreground: false,
                category: "browser".into(),
            },
            DesktopWindowRect {
                hwnd: 1003,
                x: 600,
                y: 400,
                width: 600,
                height: 500,
                is_foreground: false,
                category: "chat".into(),
            },
            DesktopWindowRect {
                hwnd: 1004,
                x: 1050,
                y: 60,
                width: 800,
                height: 600,
                is_foreground: false,
                category: "media".into(),
            },
            DesktopWindowRect {
                hwnd: 1005,
                x: 150,
                y: 10,
                width: 800,
                height: 600,
                is_foreground: false,
                category: "warframe".into(),
            },
        ];

        let culled = cull_occluded_desktop_windows(z_ordered);
        let hwnds: Vec<isize> = culled.iter().map(|w| w.hwnd).collect();
        assert_eq!(hwnds, vec![1001, 1004, 1005]);

        assert_eq!(inspect_tracked_window_bounds(0), None);
        let snap = DesktopEnvironmentSnapshot {
            os_idle_ms: 4200,
            tracked_window: Some(TrackedWindowBounds {
                hwnd: 1001,
                x: 100,
                y: 50,
                width: 800,
                height: 600,
                minimized: false,
                visible: true,
                category: "editor".into(),
            }),
            media_playing: true,
            media_app: Some("Spotify".into()),
            media_title: Some("Sleeping in the Cold Below".into()),
            audio_peak: 0.62,
            beat_onset: true,
            bpm_estimate: 118,
        };
        let json = serde_json::to_value(&snap).unwrap();
        assert_eq!(json["osIdleMs"], 4200);
        assert_eq!(json["trackedWindow"]["hwnd"], 1001);
        assert_eq!(json["trackedWindow"]["minimized"], false);
        assert_eq!(json["trackedWindow"]["visible"], true);
        assert_eq!(json["mediaPlaying"], true);
        assert_eq!(json["mediaApp"], "Spotify");
        assert_eq!(json["mediaTitle"], "Sleeping in the Cold Below");
        assert!((json["audioPeak"].as_f64().unwrap() - 0.62).abs() < 1e-4);
        assert_eq!(json["beatOnset"], true);
        assert_eq!(json["bpmEstimate"], 118);

        assert_eq!(
            compute_perched_window_origin(200, 140, 900, 40, -96, 116),
            Some((240, 44))
        );
        // Secondary monitor above primary (negative top coordinate) remains supported
        assert_eq!(
            compute_perched_window_origin(100, -500, 1280, 40, -96, 116),
            Some((140, -596))
        );
        // Narrow tool window (< MIN_DESKTOP_WINDOW_WIDTH) detaches cleanly
        assert_eq!(
            compute_perched_window_origin(100, 100, 120, 40, -96, 116),
            None
        );
    }

    #[test]
    fn desktop_window_category_classifies_known_apps_safely() {
        assert_eq!(classify_desktop_window_category(Some("Warframe.x64.exe")), "warframe");
        assert_eq!(classify_desktop_window_category(Some("firefox.exe")), "browser");
        assert_eq!(classify_desktop_window_category(Some("Code.exe")), "editor");
        assert_eq!(classify_desktop_window_category(Some("Spotify.exe")), "media");
        assert_eq!(classify_desktop_window_category(Some("Discord.exe")), "chat");
        assert_eq!(classify_desktop_window_category(Some("custom-app.exe")), "other");
        assert_eq!(classify_desktop_window_category(None), "other");
    }

    #[test]
    fn hit_regions_click_through_transparent_margin_and_square_corners() {
        let state = HitTestState {
            capture_all: false,
            scale_factor: 1.5,
            regions: vec![
                OrdisHitRegion::Ellipse {
                    cx: 81.0,
                    cy: 81.0,
                    rx: 44.0,
                    ry: 44.0,
                },
                OrdisHitRegion::Rect {
                    x: 140.0,
                    y: 60.0,
                    width: 180.0,
                    height: 36.0,
                },
            ],
        };

        let win_left = 1000;
        let win_top = 500;
        let win_right = 1000 + 500;
        let win_bottom = 500 + 260;

        // Center of Ordis at logical (81, 81) -> physical (1000 + 121, 500 + 121): interactive
        assert!(!should_ignore_cursor_at(
            1121, 621, win_left, win_top, win_right, win_bottom, &state
        ));
        // Transparent margin at logical (10, 81) -> physical (1015, 621): click-through
        assert!(should_ignore_cursor_at(
            1015, 621, win_left, win_top, win_right, win_bottom, &state
        ));
        // Square corner of pet box at logical (40, 40) -> physical (1060, 560): click-through
        assert!(should_ignore_cursor_at(
            1060, 560, win_left, win_top, win_right, win_bottom, &state
        ));
        // Inside popup rect at logical (200, 78) -> physical (1300, 617): interactive
        assert!(!should_ignore_cursor_at(
            1300, 617, win_left, win_top, win_right, win_bottom, &state
        ));
        // Transparent space above popup at logical (200, 16) -> physical (1300, 524): click-through
        assert!(should_ignore_cursor_at(
            1300, 524, win_left, win_top, win_right, win_bottom, &state
        ));
        // Outside window bounds: click-through
        assert!(should_ignore_cursor_at(
            900, 621, win_left, win_top, win_right, win_bottom, &state
        ));

        let drag_state = HitTestState {
            capture_all: true,
            ..state
        };
        assert!(!should_ignore_cursor_at(
            900, 621, win_left, win_top, win_right, win_bottom, &drag_state
        ));
    }

    #[test]
    fn key_hook_channel_and_processor_handle_shortcuts_ptt_and_backpressure() {
        let (tx, rx) = std::sync::mpsc::sync_channel::<KeyHookEvent>(2);
        let ptt_binding = PttBinding::unpack(DEFAULT_PTT_PACKED);

        let evt_alt_space = KeyHookEvent {
            vk: 0x20,
            now_ms: 1000,
            is_down: true,
            is_up: false,
            alt_down: true,
            ctrl_down: false,
            shift_down: false,
            win_down: false,
        };
        let evt_ptt_down = KeyHookEvent {
            vk: u16::from(b'V'),
            now_ms: 1100,
            is_down: true,
            is_up: false,
            alt_down: true,
            ctrl_down: false,
            shift_down: false,
            win_down: false,
        };
        let evt_overflow = KeyHookEvent {
            vk: u16::from(b'A'),
            now_ms: 1200,
            is_down: true,
            is_up: false,
            alt_down: false,
            ctrl_down: false,
            shift_down: false,
            win_down: false,
        };

        assert!(tx.try_send(evt_alt_space).is_ok());
        assert!(tx.try_send(evt_ptt_down).is_ok());
        assert!(matches!(
            tx.try_send(evt_overflow),
            Err(std::sync::mpsc::TrySendError::Full(_))
        ));

        let mut proc = KeyHookEventProcessor::default();
        let a1 = proc.process_event(SHORTCUT_ALT_SPACE, ptt_binding, rx.try_recv().unwrap());
        assert!(a1.trigger_quick_ask);
        assert_eq!(a1.ptt_state, None);

        let a2 = proc.process_event(SHORTCUT_ALT_SPACE, ptt_binding, rx.try_recv().unwrap());
        assert!(!a2.trigger_quick_ask);
        assert_eq!(a2.ptt_state, Some(true));

        let a3 = proc.process_event(
            SHORTCUT_ALT_SPACE,
            ptt_binding,
            KeyHookEvent {
                vk: u16::from(b'V'),
                now_ms: 1400,
                is_down: false,
                is_up: true,
                alt_down: true,
                ctrl_down: false,
                shift_down: false,
                win_down: false,
            },
        );
        assert_eq!(a3.ptt_state, Some(false));

        let shift_down = |t| KeyHookEvent {
            vk: 0xA0,
            now_ms: t,
            is_down: true,
            is_up: false,
            alt_down: false,
            ctrl_down: false,
            shift_down: true,
            win_down: false,
        };
        let shift_up = |t| KeyHookEvent {
            vk: 0xA0,
            now_ms: t,
            is_down: false,
            is_up: true,
            alt_down: false,
            ctrl_down: false,
            shift_down: false,
            win_down: false,
        };
        assert!(
            !proc
                .process_event(SHORTCUT_DOUBLE_SHIFT, ptt_binding, shift_down(u32::MAX - 80))
                .trigger_quick_ask
        );
        assert!(
            !proc
                .process_event(SHORTCUT_DOUBLE_SHIFT, ptt_binding, shift_up(u32::MAX - 20))
                .trigger_quick_ask
        );
        assert!(
            !proc
                .process_event(SHORTCUT_DOUBLE_SHIFT, ptt_binding, shift_down(30))
                .trigger_quick_ask
        );
        assert!(
            proc.process_event(SHORTCUT_DOUBLE_SHIFT, ptt_binding, shift_up(80))
                .trigger_quick_ask
        );
    }

    #[test]
    fn click_through_timer_gating_and_clear_float_hwnd_pause_polling() {
        static TEST_HWND_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _lock = TEST_HWND_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let prev_hwnd = ORDIS_FLOAT_HWND.load(Ordering::Acquire);
        let prev_capture = CAPTURE_ALL_ACTIVE.load(Ordering::Acquire);

        assert!(!should_poll_click_through(0, false));
        assert!(!should_poll_click_through(0, true));
        assert!(should_poll_click_through(12345, false));
        assert!(!should_poll_click_through(12345, true));

        ORDIS_FLOAT_HWND.store(4242, Ordering::SeqCst);
        CAPTURE_ALL_ACTIVE.store(false, Ordering::SeqCst);
        assert!(should_poll_click_through_now());

        CAPTURE_ALL_ACTIVE.store(true, Ordering::SeqCst);
        assert!(!should_poll_click_through_now());

        CAPTURE_ALL_ACTIVE.store(false, Ordering::SeqCst);
        PERCHED_TARGET_HWND.store(0x1234, Ordering::SeqCst);
        clear_float_hwnd();
        assert_eq!(ORDIS_FLOAT_HWND.load(Ordering::Acquire), 0);
        assert_eq!(PERCHED_TARGET_HWND.load(Ordering::Acquire), 0);
        assert!(!should_poll_click_through_now());

        ORDIS_FLOAT_HWND.store(prev_hwnd, Ordering::SeqCst);
        CAPTURE_ALL_ACTIVE.store(prev_capture, Ordering::SeqCst);
    }

    #[cfg(windows)]
    #[test]
    fn key_hook_thread_exits_and_joins_deterministically_on_shutdown() {
        static TEST_THREAD_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _lock = TEST_THREAD_LOCK.lock().unwrap_or_else(|e| e.into_inner());

        shutdown();
        HOOK_SHUTDOWN.store(false, Ordering::SeqCst);
        let (tx, _rx) = std::sync::mpsc::sync_channel::<KeyHookEvent>(KEY_EVENT_CHANNEL_CAPACITY);
        let handle = std::thread::Builder::new()
            .name("ordis-key-hook-test".into())
            .spawn(move || run_windows_key_hook_thread(tx))
            .unwrap();
        {
            let mut handles = hook_threads_store()
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            handles.key_hook = Some(handle);
        }

        let start = std::time::Instant::now();
        while KEY_HOOK_THREAD_ID.load(Ordering::Acquire) == 0
            && start.elapsed() < std::time::Duration::from_secs(2)
        {
            std::thread::sleep(std::time::Duration::from_millis(5));
        }

        let quit_start = std::time::Instant::now();
        shutdown();
        assert!(quit_start.elapsed() < std::time::Duration::from_secs(3));
        assert_eq!(KEY_HOOK_THREAD_ID.load(Ordering::Acquire), 0);
        assert!(!HOOK_INITIALIZED.load(Ordering::Acquire));
    }

    #[test]
    fn hit_test_dirty_cache_skips_unchanged_snapshots_and_invalidates_on_coord_or_gen_change() {
        let gen_counter = AtomicU64::new(1);
        let mut cache = HitTestDirtyCache::default();
        let base = HitTestSnapshot {
            cursor_x: 1120,
            cursor_y: 620,
            win_left: 1000,
            win_top: 500,
            win_right: 1500,
            win_bottom: 760,
            gen: gen_counter.load(Ordering::Acquire),
        };

        assert!(cache.is_dirty(base));
        cache.record(base);
        assert!(!cache.is_dirty(base));

        assert!(cache.is_dirty(HitTestSnapshot {
            cursor_x: 1121,
            ..base
        }));
        assert!(cache.is_dirty(HitTestSnapshot {
            win_top: 502,
            ..base
        }));

        let next_gen = bump_hit_test_gen(&gen_counter);
        assert_eq!(next_gen, 2);
        let updated = HitTestSnapshot {
            gen: next_gen,
            ..base
        };
        assert!(cache.is_dirty(updated));
        cache.record(updated);
        assert!(!cache.is_dirty(updated));
    }

    #[test]
    fn bounded_channel_saturation_never_drops_ptt_release_or_sticks_double_shift() {
        let ptt_binding = PttBinding::unpack(DEFAULT_PTT_PACKED);

        assert!(!is_relevant_key_event(
            SHORTCUT_ALT_SPACE,
            ptt_binding,
            u16::from(b'A'),
            true,
            false
        ));
        assert!(!is_relevant_key_event(
            SHORTCUT_ALT_SPACE,
            ptt_binding,
            u16::from(b'A'),
            false,
            true
        ));
        assert!(is_relevant_key_event(
            SHORTCUT_ALT_SPACE,
            ptt_binding,
            0x20,
            true,
            false
        ));
        assert!(is_relevant_key_event(
            SHORTCUT_ALT_SPACE,
            ptt_binding,
            u16::from(b'V'),
            true,
            false
        ));
        assert!(is_relevant_key_event(
            SHORTCUT_ALT_SPACE,
            ptt_binding,
            u16::from(b'V'),
            false,
            true
        ));
        assert!(is_relevant_key_event(
            SHORTCUT_ALT_SPACE,
            ptt_binding,
            0xA4,
            false,
            true
        ));
        assert!(is_relevant_key_event(
            SHORTCUT_DOUBLE_SHIFT,
            ptt_binding,
            0xA0,
            false,
            true
        ));

        let (tx, rx) = std::sync::mpsc::sync_channel::<KeyHookEvent>(2);
        let overflow = AtomicBool::new(false);
        let pending_ptt_release = AtomicBool::new(false);
        let mut proc = KeyHookEventProcessor::default();
        let mut ptt_events = Vec::new();
        let mut quick_asks = 0usize;

        let ptt_down = KeyHookEvent {
            vk: u16::from(b'V'),
            now_ms: 1000,
            is_down: true,
            is_up: false,
            alt_down: true,
            ctrl_down: false,
            shift_down: false,
            win_down: false,
        };
        let shift_down = KeyHookEvent {
            vk: 0xA0,
            now_ms: 1050,
            is_down: true,
            is_up: false,
            alt_down: false,
            ctrl_down: false,
            shift_down: true,
            win_down: false,
        };
        assert!(enqueue_key_event_to_channel(
            &tx,
            ptt_down,
            ptt_binding,
            &overflow,
            &pending_ptt_release
        ));
        assert!(enqueue_key_event_to_channel(
            &tx,
            shift_down,
            ptt_binding,
            &overflow,
            &pending_ptt_release
        ));
        drain_and_reconcile_key_events(
            &rx,
            &mut proc,
            SHORTCUT_DOUBLE_SHIFT,
            ptt_binding,
            &overflow,
            &pending_ptt_release,
            |_| true,
            |active| ptt_events.push(active),
            || quick_asks += 1,
        );
        assert_eq!(ptt_events, vec![true]);
        assert!(proc.ptt.active);
        assert!(proc.double_shift.shift_down_at.is_some());

        let filler = KeyHookEvent {
            vk: u16::from(b'X'),
            now_ms: 1080,
            is_down: true,
            is_up: false,
            alt_down: true,
            ctrl_down: false,
            shift_down: false,
            win_down: false,
        };
        assert!(enqueue_key_event_to_channel(
            &tx,
            filler,
            ptt_binding,
            &overflow,
            &pending_ptt_release
        ));
        assert!(enqueue_key_event_to_channel(
            &tx,
            filler,
            ptt_binding,
            &overflow,
            &pending_ptt_release
        ));

        let ptt_up = KeyHookEvent {
            vk: u16::from(b'V'),
            now_ms: 1120,
            is_down: false,
            is_up: true,
            alt_down: true,
            ctrl_down: false,
            shift_down: false,
            win_down: false,
        };
        let shift_up = KeyHookEvent {
            vk: 0xA0,
            now_ms: 1130,
            is_down: false,
            is_up: true,
            alt_down: false,
            ctrl_down: false,
            shift_down: false,
            win_down: false,
        };
        assert!(enqueue_key_event_to_channel(
            &tx,
            ptt_up,
            ptt_binding,
            &overflow,
            &pending_ptt_release
        ));
        assert!(enqueue_key_event_to_channel(
            &tx,
            shift_up,
            ptt_binding,
            &overflow,
            &pending_ptt_release
        ));
        assert!(overflow.load(Ordering::SeqCst));
        assert!(pending_ptt_release.load(Ordering::SeqCst));

        drain_and_reconcile_key_events(
            &rx,
            &mut proc,
            SHORTCUT_DOUBLE_SHIFT,
            ptt_binding,
            &overflow,
            &pending_ptt_release,
            |_| false,
            |active| ptt_events.push(active),
            || quick_asks += 1,
        );
        assert_eq!(ptt_events, vec![true, false]);
        assert!(!proc.ptt.active);
        assert_eq!(proc.double_shift.shift_down_at, None);
        assert!(!overflow.load(Ordering::SeqCst));
        assert!(!pending_ptt_release.load(Ordering::SeqCst));

        // Subsequent clean double-Shift tap recovers immediately after overflow reset.
        for (t, is_down) in [(2000, true), (2050, false), (2120, true), (2170, false)] {
            let evt = KeyHookEvent {
                vk: 0xA0,
                now_ms: t,
                is_down,
                is_up: !is_down,
                alt_down: false,
                ctrl_down: false,
                shift_down: is_down,
                win_down: false,
            };
            assert!(enqueue_key_event_to_channel(
                &tx,
                evt,
                ptt_binding,
                &overflow,
                &pending_ptt_release
            ));
            drain_and_reconcile_key_events(
                &rx,
                &mut proc,
                SHORTCUT_DOUBLE_SHIFT,
                ptt_binding,
                &overflow,
                &pending_ptt_release,
                |_| false,
                |active| ptt_events.push(active),
                || quick_asks += 1,
            );
        }
        assert_eq!(quick_asks, 1);

        // Dropped Alt modifier release under saturation also reconciles PTT off even if V is still held.
        assert!(enqueue_key_event_to_channel(
            &tx,
            ptt_down,
            ptt_binding,
            &overflow,
            &pending_ptt_release
        ));
        assert!(enqueue_key_event_to_channel(
            &tx,
            filler,
            ptt_binding,
            &overflow,
            &pending_ptt_release
        ));
        let alt_up = KeyHookEvent {
            vk: 0xA4,
            now_ms: 2500,
            is_down: false,
            is_up: true,
            alt_down: false,
            ctrl_down: false,
            shift_down: false,
            win_down: false,
        };
        assert!(enqueue_key_event_to_channel(
            &tx,
            alt_up,
            ptt_binding,
            &overflow,
            &pending_ptt_release
        ));
        drain_and_reconcile_key_events(
            &rx,
            &mut proc,
            SHORTCUT_ALT_SPACE,
            ptt_binding,
            &overflow,
            &pending_ptt_release,
            |vk| vk == u16::from(b'V'),
            |active| ptt_events.push(active),
            || quick_asks += 1,
        );
        assert_eq!(ptt_events, vec![true, false, true, false]);
        assert!(!proc.ptt.active);

        // Live key state check reconciles stuck PTT off on overflow even without pending_ptt_release.
        proc.ptt.active = true;
        overflow.store(true, Ordering::SeqCst);
        drain_and_reconcile_key_events(
            &rx,
            &mut proc,
            SHORTCUT_ALT_SPACE,
            ptt_binding,
            &overflow,
            &pending_ptt_release,
            |_| false,
            |active| ptt_events.push(active),
            || quick_asks += 1,
        );
        assert_eq!(ptt_events, vec![true, false, true, false, false]);
        assert!(!proc.ptt.active);
    }

    #[test]
    fn quick_ask_dispatch_gate_blocks_during_shutdown_or_hidden_float() {
        assert!(!should_dispatch_quick_ask_shortcut(true, 12345));
        assert!(!should_dispatch_quick_ask_shortcut(true, 0));
        assert!(!should_dispatch_quick_ask_shortcut(false, 0));
        assert!(should_dispatch_quick_ask_shortcut(false, 12345));
    }

    #[test]
    fn stale_click_through_gen_does_not_override_newer_capture_all() {
        let mut st = ClickThroughState::default();
        assert_eq!(try_commit_click_through(&mut st, false, 2, 2), Some(false));
        assert_eq!(try_commit_click_through(&mut st, true, 1, 2), None);
        assert!(!st.ignore);
        assert_eq!(st.applied_gen, 2);
    }

    #[test]
    fn clamp_bounds_uses_half_open_right_seam_and_supports_drag_straddling() {
        let monitors = vec![
            OrdisMonitorInfo {
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
                scale_factor: 1.0,
                primary: true,
            },
            OrdisMonitorInfo {
                x: 1920,
                y: 0,
                width: 1920,
                height: 1080,
                scale_factor: 1.0,
                primary: false,
            },
        ];
        // At exact seam cx == 1920 (x = 1868, w = 104), half-open < selects monitor 2.
        assert_eq!(
            clamp_bounds_to_monitors(1868, 300, 104, 104, &monitors),
            (1920, 300)
        );
        // During active drag (allow_straddle = true), crossing 1867 -> 1868 has zero jump.
        assert_eq!(
            clamp_bounds_to_monitors_with_mode(1867, 300, 104, 104, &monitors, true),
            (1867, 300)
        );
        assert_eq!(
            clamp_bounds_to_monitors_with_mode(1868, 300, 104, 104, &monitors, true),
            (1868, 300)
        );
        // Off-screen drag still clamps window center inside valid virtual desktop.
        assert_eq!(
            clamp_bounds_to_monitors_with_mode(-200, 300, 104, 104, &monitors, true),
            (-52, 300)
        );
    }
}
