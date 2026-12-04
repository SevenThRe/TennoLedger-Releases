//! One-click live Warframe client-area capture for Ordis AI multimodal inspection
//! (e.g., Riven rolls, Relic picks, Mod builds). Uses Win32 GDI capture without WGC
//! yellow borders, downscales to <= 1280px, and encodes compact RGB PNG base64.

use base64::Engine;
use flate2::{write::ZlibEncoder, Compression};
use rusqlite::OptionalExtension;
use std::io::Write;
use tauri::Manager;

const MAX_CAPTURE_EDGE: u32 = 1280;
const MAX_SOURCE_EDGE: i32 = 8192;
const MIN_CLIENT_WIDTH: i32 = 320;
const MIN_CLIENT_HEIGHT: i32 = 200;
const VISION_CONSENT_SETTINGS_KEY: &str = "ordis_vision_consent";

/// Compute aspect-ratio-preserving target dimensions bounded by `max_edge`.
pub fn fit_dimensions(width: u32, height: u32, max_edge: u32) -> (u32, u32) {
    if width == 0 || height == 0 || max_edge == 0 {
        return (0, 0);
    }
    let longest = width.max(height);
    if longest <= max_edge {
        return (width, height);
    }
    let scale = max_edge as f64 / longest as f64;
    let dst_w = ((width as f64 * scale).round() as u32).clamp(1, max_edge);
    let dst_h = ((height as f64 * scale).round() as u32).clamp(1, max_edge);
    (dst_w, dst_h)
}

/// Convert top-down 32-bit BGRA pixels into compact RGB pixels, downscaling with bilinear
/// sampling when `(dst_w, dst_h) != (src_w, src_h)`.
pub fn downscale_bgra_to_rgb(
    bgra: &[u8],
    src_w: u32,
    src_h: u32,
    dst_w: u32,
    dst_h: u32,
) -> Vec<u8> {
    let expected = (src_w as usize)
        .saturating_mul(src_h as usize)
        .saturating_mul(4);
    if bgra.len() < expected || src_w == 0 || src_h == 0 || dst_w == 0 || dst_h == 0 {
        return Vec::new();
    }
    let mut rgb = Vec::with_capacity((dst_w as usize) * (dst_h as usize) * 3);
    if src_w == dst_w && src_h == dst_h {
        for px in bgra[..expected].chunks_exact(4) {
            rgb.push(px[2]); // R
            rgb.push(px[1]); // G
            rgb.push(px[0]); // B
        }
        return rgb;
    }

    let x_ratio = src_w as f64 / dst_w as f64;
    let y_ratio = src_h as f64 / dst_h as f64;
    let max_x = (src_w - 1) as f64;
    let max_y = (src_h - 1) as f64;

    for dy in 0..dst_h {
        let sy_f = ((dy as f64 + 0.5) * y_ratio - 0.5).clamp(0.0, max_y);
        let y0 = sy_f.floor() as u32;
        let y1 = (y0 + 1).min(src_h - 1);
        let wy = sy_f - y0 as f64;
        let row0 = (y0 as usize) * (src_w as usize) * 4;
        let row1 = (y1 as usize) * (src_w as usize) * 4;

        for dx in 0..dst_w {
            let sx_f = ((dx as f64 + 0.5) * x_ratio - 0.5).clamp(0.0, max_x);
            let x0 = sx_f.floor() as u32;
            let x1 = (x0 + 1).min(src_w - 1);
            let wx = sx_f - x0 as f64;

            let i00 = row0 + (x0 as usize) * 4;
            let i10 = row0 + (x1 as usize) * 4;
            let i01 = row1 + (x0 as usize) * 4;
            let i11 = row1 + (x1 as usize) * 4;

            let w00 = (1.0 - wx) * (1.0 - wy);
            let w10 = wx * (1.0 - wy);
            let w01 = (1.0 - wx) * wy;
            let w11 = wx * wy;

            let r = bgra[i00 + 2] as f64 * w00
                + bgra[i10 + 2] as f64 * w10
                + bgra[i01 + 2] as f64 * w01
                + bgra[i11 + 2] as f64 * w11;
            let g = bgra[i00 + 1] as f64 * w00
                + bgra[i10 + 1] as f64 * w10
                + bgra[i01 + 1] as f64 * w01
                + bgra[i11 + 1] as f64 * w11;
            let b = bgra[i00] as f64 * w00
                + bgra[i10] as f64 * w10
                + bgra[i01] as f64 * w01
                + bgra[i11] as f64 * w11;

            rgb.push(r.round().clamp(0.0, 255.0) as u8);
            rgb.push(g.round().clamp(0.0, 255.0) as u8);
            rgb.push(b.round().clamp(0.0, 255.0) as u8);
        }
    }
    rgb
}

fn crc32_ieee(data: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &byte in data {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc
}

fn write_png_chunk(out: &mut Vec<u8>, chunk_type: &[u8; 4], payload: &[u8]) {
    out.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    out.extend_from_slice(chunk_type);
    out.extend_from_slice(payload);
    let mut crc_input = Vec::with_capacity(4 + payload.len());
    crc_input.extend_from_slice(chunk_type);
    crc_input.extend_from_slice(payload);
    out.extend_from_slice(&crc32_ieee(&crc_input).to_be_bytes());
}

/// Encode 8-bit RGB pixel buffer into a valid PNG image using Sub scanline filtering
/// and fast zlib compression.
pub fn encode_rgb_png(rgb: &[u8], width: u32, height: u32) -> Result<Vec<u8>, String> {
    let row_bytes = (width as usize).checked_mul(3).ok_or("capture-size-overflow")?;
    let expected = row_bytes
        .checked_mul(height as usize)
        .ok_or("capture-size-overflow")?;
    if width == 0 || height == 0 || rgb.len() != expected {
        return Err("capture-buffer-invalid".into());
    }

    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::fast());
    let mut filtered_row = vec![0u8; 1 + row_bytes];
    for y in 0..(height as usize) {
        let src = &rgb[y * row_bytes..(y + 1) * row_bytes];
        // Filter type 1 (Sub): improves compression on game UI gradients and sharp text.
        filtered_row[0] = 1;
        for x in 0..row_bytes {
            let left = if x >= 3 { src[x - 3] } else { 0 };
            filtered_row[1 + x] = src[x].wrapping_sub(left);
        }
        encoder
            .write_all(&filtered_row)
            .map_err(|e| e.to_string())?;
    }
    let idat = encoder.finish().map_err(|e| e.to_string())?;

    let mut png = Vec::with_capacity(64 + idat.len());
    png.extend_from_slice(b"\x89PNG\r\n\x1a\n");

    let mut ihdr = [0u8; 13];
    ihdr[0..4].copy_from_slice(&width.to_be_bytes());
    ihdr[4..8].copy_from_slice(&height.to_be_bytes());
    ihdr[8] = 8; // bit depth
    ihdr[9] = 2; // color type: RGB
    ihdr[10] = 0; // compression
    ihdr[11] = 0; // filter
    ihdr[12] = 0; // interlace
    write_png_chunk(&mut png, b"IHDR", &ihdr);
    write_png_chunk(&mut png, b"IDAT", &idat);
    write_png_chunk(&mut png, b"IEND", &[]);
    Ok(png)
}

fn is_all_zero_rgb(bgra: &[u8]) -> bool {
    // Sample up to 2048 evenly spaced pixels to detect a completely blank capture quickly.
    let total_pixels = bgra.len() / 4;
    if total_pixels == 0 {
        return true;
    }
    let step = (total_pixels / 2048).max(1);
    for idx in (0..total_pixels).step_by(step) {
        let o = idx * 4;
        if bgra[o] != 0 || bgra[o + 1] != 0 || bgra[o + 2] != 0 {
            return false;
        }
    }
    true
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CaptureScopeMode {
    WarframeOnly,
    ActiveForeground,
}

impl CaptureScopeMode {
    fn parse(raw: &str) -> Result<Self, String> {
        match raw.trim() {
            "warframe_only" => Ok(Self::WarframeOnly),
            "active_foreground" => Ok(Self::ActiveForeground),
            _ => Err(crate::i18n_error::code("WINDOW_CAPTURE_SCOPE_DENIED")),
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::WarframeOnly => "warframe_only",
            Self::ActiveForeground => "active_foreground",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum VisionConsentLevel {
    #[default]
    Off,
    WarframeOnly,
    ActiveForeground,
}

impl VisionConsentLevel {
    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "off" => Ok(Self::Off),
            "warframe_only" => Ok(Self::WarframeOnly),
            "active_foreground" | "active_window" => Ok(Self::ActiveForeground),
            _ => Err(crate::i18n_error::code("WINDOW_CAPTURE_SCOPE_DENIED")),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Off => "off",
            Self::WarframeOnly => "warframe_only",
            Self::ActiveForeground => "active_foreground",
        }
    }

    pub fn allows(self, scope: CaptureScopeMode) -> bool {
        match (self, scope) {
            (Self::Off, _) => false,
            (Self::WarframeOnly, CaptureScopeMode::WarframeOnly) => true,
            (Self::WarframeOnly, CaptureScopeMode::ActiveForeground) => false,
            (Self::ActiveForeground, _) => true,
        }
    }
}

pub fn read_persisted_vision_consent(db: &rusqlite::Connection) -> VisionConsentLevel {
    let raw: Option<String> = db
        .query_row(
            "SELECT value FROM settings WHERE key=?1",
            [VISION_CONSENT_SETTINGS_KEY],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten();
    raw.as_deref()
        .and_then(|s| VisionConsentLevel::parse(s).ok())
        .unwrap_or(VisionConsentLevel::Off)
}

pub fn write_persisted_vision_consent(
    db: &rusqlite::Connection,
    level: VisionConsentLevel,
) -> Result<(), String> {
    db.execute(
        "INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        [VISION_CONSENT_SETTINGS_KEY, level.as_str()],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn classify_capture_source_category(exe_name: Option<&str>) -> &'static str {
    let Some(raw) = exe_name else {
        return "other";
    };
    let lower = raw.trim().to_ascii_lowercase();
    let stem = lower.strip_suffix(".exe").unwrap_or(&lower);
    if stem.is_empty() {
        return "other";
    }
    if stem == "warframe" || stem == "warframe.x64" {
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
        _ => "other",
    }
}

#[cfg(windows)]
fn query_process_basename(pid: u32) -> Option<String> {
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
fn capture_hwnd_client_bgra(
    hwnd: windows::Win32::Foundation::HWND,
    width: i32,
    height: i32,
) -> Result<(Vec<u8>, u32, u32), String> {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, POINT};
    use windows::Win32::Graphics::Gdi::{
        BitBlt, ClientToScreen, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject,
        GetDC, GetDIBits, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
        DIB_RGB_COLORS, HBITMAP, HDC, SRCCOPY,
    };
    use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;

    #[link(name = "user32")]
    extern "system" {
        fn PrintWindow(hwnd: HWND, hdc_blt: HDC, flags: u32) -> BOOL;
    }

    struct ScreenDcGuard(HDC);
    impl Drop for ScreenDcGuard {
        fn drop(&mut self) {
            unsafe {
                let _ = ReleaseDC(None, self.0);
            }
        }
    }

    struct MemDcGuard(HDC);
    impl Drop for MemDcGuard {
        fn drop(&mut self) {
            unsafe {
                let _ = DeleteDC(self.0);
            }
        }
    }

    struct BitmapGuard(HBITMAP);
    impl Drop for BitmapGuard {
        fn drop(&mut self) {
            unsafe {
                let _ = DeleteObject(self.0.into());
            }
        }
    }

    if width <= 0 || height <= 0 || width > MAX_SOURCE_EDGE || height > MAX_SOURCE_EDGE {
        return Err(crate::i18n_error::code("WARFRAME_CAPTURE_FAILED"));
    }

    let byte_len = (width as usize)
        .checked_mul(height as usize)
        .and_then(|px| px.checked_mul(4))
        .ok_or_else(|| crate::i18n_error::code("WARFRAME_CAPTURE_FAILED"))?;

    let mut origin = POINT { x: 0, y: 0 };
    unsafe {
        if !ClientToScreen(hwnd, &mut origin).as_bool() {
            return Err(crate::i18n_error::code("WARFRAME_CAPTURE_FAILED"));
        }
    }

    let mut buffer = vec![0u8; byte_len];

    unsafe {
        let screen_dc = GetDC(None);
        if screen_dc.is_invalid() {
            return Err(crate::i18n_error::code("WARFRAME_CAPTURE_FAILED"));
        }
        let _screen_guard = ScreenDcGuard(screen_dc);

        let mem_dc = CreateCompatibleDC(Some(screen_dc));
        if mem_dc.is_invalid() {
            return Err(crate::i18n_error::code("WARFRAME_CAPTURE_FAILED"));
        }
        let _mem_guard = MemDcGuard(mem_dc);

        let bitmap = CreateCompatibleBitmap(screen_dc, width, height);
        if bitmap.is_invalid() {
            return Err(crate::i18n_error::code("WARFRAME_CAPTURE_FAILED"));
        }
        let _bitmap_guard = BitmapGuard(bitmap);

        let mut bi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };

        let mut extracted = false;

        // Try PrintWindow first so overlapping windows never leak into the target capture.
        const PW_CLIENTONLY: u32 = 0x0000_0001;
        const PW_RENDERFULLCONTENT: u32 = 0x0000_0002;
        let old_obj = SelectObject(mem_dc, bitmap.into());
        if old_obj.is_invalid() {
            return Err(crate::i18n_error::code("WARFRAME_CAPTURE_FAILED"));
        }
        let pw_ok = PrintWindow(hwnd, mem_dc, PW_CLIENTONLY | PW_RENDERFULLCONTENT).as_bool();
        let _ = SelectObject(mem_dc, old_obj);
        if pw_ok {
            let lines = GetDIBits(
                mem_dc,
                bitmap,
                0,
                height as u32,
                Some(buffer.as_mut_ptr().cast()),
                &mut bi,
                DIB_RGB_COLORS,
            );
            if lines > 0 && !is_all_zero_rgb(&buffer) {
                extracted = true;
            }
        }

        // Only fall back to desktop BitBlt when the target window is strictly foreground before & after.
        if !extracted && GetForegroundWindow() == hwnd {
            let old_obj = SelectObject(mem_dc, bitmap.into());
            if !old_obj.is_invalid() {
                let blt_ok = BitBlt(
                    mem_dc,
                    0,
                    0,
                    width,
                    height,
                    Some(screen_dc),
                    origin.x,
                    origin.y,
                    SRCCOPY,
                )
                .is_ok();
                let still_fg = GetForegroundWindow() == hwnd;
                let _ = SelectObject(mem_dc, old_obj);
                if blt_ok && still_fg {
                    let lines = GetDIBits(
                        mem_dc,
                        bitmap,
                        0,
                        height as u32,
                        Some(buffer.as_mut_ptr().cast()),
                        &mut bi,
                        DIB_RGB_COLORS,
                    );
                    if lines > 0 && !is_all_zero_rgb(&buffer) {
                        extracted = true;
                    }
                }
            }
        }

        if !extracted {
            return Err(crate::i18n_error::code("WARFRAME_CAPTURE_FAILED"));
        }

        Ok((buffer, width as u32, height as u32))
    }
}

#[cfg(windows)]
fn capture_warframe_client_bgra() -> Result<(Vec<u8>, u32, u32), String> {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM, RECT};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClientRect, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
    };

    let pid = crate::helper_inventory::game_pid()
        .ok_or_else(|| crate::i18n_error::code("WARFRAME_NOT_RUNNING"))?;

    struct FindTarget {
        pid: u32,
        best_hwnd: Option<HWND>,
        best_area: i64,
        best_size: (i32, i32),
    }

    unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let state = &mut *(lparam.0 as *mut FindTarget);
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return BOOL(1);
        }
        let mut win_pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut win_pid));
        if win_pid != state.pid {
            return BOOL(1);
        }
        let mut rect = RECT::default();
        if GetClientRect(hwnd, &mut rect).is_ok() {
            let w = rect.right - rect.left;
            let h = rect.bottom - rect.top;
            if w >= MIN_CLIENT_WIDTH && h >= MIN_CLIENT_HEIGHT {
                let area = i64::from(w) * i64::from(h);
                if area > state.best_area {
                    state.best_area = area;
                    state.best_hwnd = Some(hwnd);
                    state.best_size = (w, h);
                }
            }
        }
        BOOL(1)
    }

    let mut finder = FindTarget {
        pid,
        best_hwnd: None,
        best_area: 0,
        best_size: (0, 0),
    };
    unsafe {
        let _ = EnumWindows(Some(enum_proc), LPARAM(&mut finder as *mut FindTarget as isize));
    }

    let Some(hwnd) = finder.best_hwnd else {
        return Err(crate::i18n_error::code("WARFRAME_WINDOW_UNAVAILABLE"));
    };
    let (width, height) = finder.best_size;
    if width <= 0 || height <= 0 {
        return Err(crate::i18n_error::code("WARFRAME_WINDOW_UNAVAILABLE"));
    }

    capture_hwnd_client_bgra(hwnd, width, height)
}

#[cfg(windows)]
fn capture_active_foreground_bgra() -> Result<(Vec<u8>, u32, u32, &'static str), String> {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClientRect, GetForegroundWindow, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
    };

    let fg_hwnd = unsafe { GetForegroundWindow() };
    let mut fg_pid = 0u32;
    if !fg_hwnd.is_invalid() {
        unsafe {
            GetWindowThreadProcessId(fg_hwnd, Some(&mut fg_pid));
        }
    }

    if fg_hwnd.is_invalid() || fg_pid == 0 || fg_pid == std::process::id() {
        let (bgra, w, h) = capture_warframe_client_bgra()?;
        return Ok((bgra, w, h, "warframe"));
    }

    let visible = unsafe { IsWindowVisible(fg_hwnd).as_bool() && !IsIconic(fg_hwnd).as_bool() };
    if !visible {
        return Err(crate::i18n_error::code("WINDOW_CAPTURE_TARGET_UNAVAILABLE"));
    }

    let mut rect = RECT::default();
    if unsafe { GetClientRect(fg_hwnd, &mut rect) }.is_err() {
        return Err(crate::i18n_error::code("WINDOW_CAPTURE_TARGET_UNAVAILABLE"));
    }
    let width = rect.right - rect.left;
    let height = rect.bottom - rect.top;
    if width < MIN_CLIENT_WIDTH || height < MIN_CLIENT_HEIGHT {
        return Err(crate::i18n_error::code("WINDOW_CAPTURE_TARGET_UNAVAILABLE"));
    }

    let source_category = if crate::helper_inventory::game_pid() == Some(fg_pid) {
        "warframe"
    } else {
        classify_capture_source_category(query_process_basename(fg_pid).as_deref())
    };
    let (bgra, src_w, src_h) = capture_hwnd_client_bgra(fg_hwnd, width, height)?;
    Ok((bgra, src_w, src_h, source_category))
}

#[cfg(not(windows))]
fn capture_warframe_client_bgra() -> Result<(Vec<u8>, u32, u32), String> {
    Err(crate::i18n_error::code("WARFRAME_CAPTURE_UNSUPPORTED"))
}

#[cfg(not(windows))]
fn capture_active_foreground_bgra() -> Result<(Vec<u8>, u32, u32, &'static str), String> {
    Err(crate::i18n_error::code("WARFRAME_CAPTURE_UNSUPPORTED"))
}

#[tauri::command]
pub async fn capture_warframe_window_image() -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("capture_warframe_window_image");
        let (bgra, src_w, src_h) = capture_warframe_client_bgra()?;
        let (dst_w, dst_h) = fit_dimensions(src_w, src_h, MAX_CAPTURE_EDGE);
        let rgb = downscale_bgra_to_rgb(&bgra, src_w, src_h, dst_w, dst_h);
        let png = encode_rgb_png(&rgb, dst_w, dst_h)?;
        let data_base64 = base64::engine::general_purpose::STANDARD.encode(&png);
        Ok(serde_json::json!({
            "ok": true,
            "mime": "image/png",
            "dataBase64": data_base64,
            "width": dst_w,
            "height": dst_h,
        }))
    })
    .await
    .map_err(|_| crate::i18n_error::code("WARFRAME_CAPTURE_TASK_FAILED"))?
}

#[tauri::command]
pub fn get_vision_consent(state: tauri::State<crate::AppState>) -> Result<String, String> {
    let db = state
        .0
        .lock()
        .map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
    Ok(read_persisted_vision_consent(&db.db).as_str().to_string())
}

#[tauri::command]
pub fn set_vision_consent(
    consent: String,
    state: tauri::State<crate::AppState>,
) -> Result<String, String> {
    let level = VisionConsentLevel::parse(&consent)?;
    let db = state
        .0
        .lock()
        .map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
    write_persisted_vision_consent(&db.db, level)?;
    Ok(level.as_str().to_string())
}

#[tauri::command]
pub async fn capture_authorized_window_image(
    app: tauri::AppHandle,
    scope_mode: String,
) -> Result<serde_json::Value, String> {
    let scope = CaptureScopeMode::parse(&scope_mode)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("capture_authorized_window_image");
        let persisted = {
            let state = app.state::<crate::AppState>();
            let db = state
                .0
                .lock()
                .map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
            read_persisted_vision_consent(&db.db)
        };
        if !persisted.allows(scope) {
            return Err(crate::i18n_error::code("WINDOW_CAPTURE_SCOPE_DENIED"));
        }
        let (bgra, src_w, src_h, source_category) = match scope {
            CaptureScopeMode::WarframeOnly => {
                let (bgra, w, h) = capture_warframe_client_bgra()?;
                (bgra, w, h, "warframe")
            }
            CaptureScopeMode::ActiveForeground => capture_active_foreground_bgra()?,
        };
        let (dst_w, dst_h) = fit_dimensions(src_w, src_h, MAX_CAPTURE_EDGE);
        let rgb = downscale_bgra_to_rgb(&bgra, src_w, src_h, dst_w, dst_h);
        let png = encode_rgb_png(&rgb, dst_w, dst_h)?;
        let data_base64 = base64::engine::general_purpose::STANDARD.encode(&png);
        let data_url = format!("data:image/png;base64,{data_base64}");
        Ok(serde_json::json!({
            "ok": true,
            "mimeType": "image/png",
            "dataUrl": data_url,
            "width": dst_w,
            "height": dst_h,
            "scopeMode": scope.as_str(),
            "sourceCategory": source_category,
        }))
    })
    .await
    .map_err(|_| crate::i18n_error::code("WARFRAME_CAPTURE_TASK_FAILED"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fit_dimensions_preserves_aspect_ratio_and_caps_at_1280() {
        assert_eq!(fit_dimensions(3840, 2160, 1280), (1280, 720));
        assert_eq!(fit_dimensions(2560, 1440, 1280), (1280, 720));
        assert_eq!(fit_dimensions(1920, 1080, 1280), (1280, 720));
        assert_eq!(fit_dimensions(1024, 768, 1280), (1024, 768));
        assert_eq!(fit_dimensions(900, 1800, 1280), (640, 1280));
        assert_eq!(fit_dimensions(0, 100, 1280), (0, 0));
    }

    #[test]
    fn downscale_bgra_and_encode_png_produce_valid_png_with_ihdr_and_iend() {
        // 4x2 solid color BGRA (B=10, G=120, R=240, A=255)
        let mut bgra = Vec::with_capacity(4 * 2 * 4);
        for _ in 0..8 {
            bgra.extend_from_slice(&[10, 120, 240, 255]);
        }
        let rgb = downscale_bgra_to_rgb(&bgra, 4, 2, 2, 1);
        assert_eq!(rgb, vec![240, 120, 10, 240, 120, 10]);

        let png = encode_rgb_png(&rgb, 2, 1).unwrap();
        assert_eq!(&png[..8], b"\x89PNG\r\n\x1a\n");
        assert_eq!(&png[12..16], b"IHDR");
        assert_eq!(u32::from_be_bytes(png[16..20].try_into().unwrap()), 2);
        assert_eq!(u32::from_be_bytes(png[20..24].try_into().unwrap()), 1);
        // Must end with 12-byte IEND chunk
        assert_eq!(&png[png.len() - 8..png.len() - 4], b"IEND");
        // Known IEEE CRC32 for empty IEND chunk is 0xAE426082
        assert_eq!(&png[png.len() - 4..], &0xAE42_6082u32.to_be_bytes());
    }

    #[test]
    fn capture_scope_mode_rejects_unauthorized_or_off_modes() {
        assert_eq!(
            CaptureScopeMode::parse("warframe_only").unwrap(),
            CaptureScopeMode::WarframeOnly
        );
        assert_eq!(
            CaptureScopeMode::parse("  active_foreground  ").unwrap(),
            CaptureScopeMode::ActiveForeground
        );
        for denied in ["off", "", "desktop", "active_window", "all"] {
            assert_eq!(
                CaptureScopeMode::parse(denied).unwrap_err(),
                crate::i18n_error::code("WINDOW_CAPTURE_SCOPE_DENIED"),
                "scope should be denied: {denied}"
            );
        }
    }

    #[test]
    fn capture_source_category_classifies_basenames_without_leaking_titles() {
        assert_eq!(classify_capture_source_category(Some("Warframe.x64.exe")), "warframe");
        assert_eq!(classify_capture_source_category(Some("chrome.exe")), "browser");
        assert_eq!(classify_capture_source_category(Some("msedge.exe")), "browser");
        assert_eq!(classify_capture_source_category(Some("Code.exe")), "editor");
        assert_eq!(classify_capture_source_category(Some("Cursor.exe")), "editor");
        assert_eq!(classify_capture_source_category(Some("discord.exe")), "other");
        assert_eq!(classify_capture_source_category(Some("warframe-wiki.exe")), "other");
        assert_eq!(classify_capture_source_category(None), "other");
    }

    #[test]
    fn persisted_vision_consent_fails_closed_and_enforces_scope_hierarchy() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute(
            "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
            [],
        )
        .unwrap();

        // Missing key fails closed to Off.
        let initial = read_persisted_vision_consent(&conn);
        assert_eq!(initial, VisionConsentLevel::Off);
        assert!(!initial.allows(CaptureScopeMode::WarframeOnly));
        assert!(!initial.allows(CaptureScopeMode::ActiveForeground));

        write_persisted_vision_consent(&conn, VisionConsentLevel::WarframeOnly).unwrap();
        let wf = read_persisted_vision_consent(&conn);
        assert_eq!(wf, VisionConsentLevel::WarframeOnly);
        assert!(wf.allows(CaptureScopeMode::WarframeOnly));
        assert!(!wf.allows(CaptureScopeMode::ActiveForeground));

        write_persisted_vision_consent(&conn, VisionConsentLevel::ActiveForeground).unwrap();
        let active = read_persisted_vision_consent(&conn);
        assert_eq!(active, VisionConsentLevel::ActiveForeground);
        assert!(active.allows(CaptureScopeMode::WarframeOnly));
        assert!(active.allows(CaptureScopeMode::ActiveForeground));
    }
}
