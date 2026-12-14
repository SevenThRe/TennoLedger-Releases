//! Native Windows foreground-only screen capture (NO WGC yellow border!).
//!
//! Primary: DXGI Desktop Duplication with ROI-only `CopySubresourceRegion` and
//! HDR (`R16G16B16A16_FLOAT` / `R10G10B10A2_UNORM`) -> SDR sRGB tone-mapping.
//! Fallback: GDI `BitBlt` capturing STRICTLY the requested ROI rectangle.

use crate::image_ops::RgbImage;

/// Client-relative capture ROI `(x, y, w, h)` in pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CaptureRoi {
    pub x: u32,
    pub y: u32,
    pub w: u32,
    pub h: u32,
}

/// Virtual-desktop screen rectangle `(left, top, right, bottom)`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ScreenRect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

/// Zero-fill pixels in `img` (captured at virtual-desktop origin `(roi_screen_x, roi_screen_y)`)
/// that overlap any rectangle in `exclude_rects`.
pub fn mask_screen_rects(
    img: &mut RgbImage,
    roi_screen_x: i32,
    roi_screen_y: i32,
    exclude_rects: &[ScreenRect],
) -> usize {
    if img.width == 0 || img.height == 0 || exclude_rects.is_empty() {
        return 0;
    }
    let roi_left = roi_screen_x as i64;
    let roi_top = roi_screen_y as i64;
    let roi_right = roi_left + img.width as i64;
    let roi_bottom = roi_top + img.height as i64;
    let stride = (img.width as usize) * 3;
    let mut masked_pixels = 0usize;

    for rect in exclude_rects {
        if rect.right <= rect.left || rect.bottom <= rect.top {
            continue;
        }
        let x0 = (rect.left as i64).max(roi_left).min(roi_right);
        let y0 = (rect.top as i64).max(roi_top).min(roi_bottom);
        let x1 = (rect.right as i64).max(roi_left).min(roi_right);
        let y1 = (rect.bottom as i64).max(roi_top).min(roi_bottom);
        if x1 <= x0 || y1 <= y0 {
            continue;
        }
        let local_x0 = (x0 - roi_left) as usize;
        let local_y0 = (y0 - roi_top) as usize;
        let local_x1 = (x1 - roi_left) as usize;
        let local_y1 = (y1 - roi_top) as usize;
        let row_bytes = (local_x1 - local_x0) * 3;
        for y in local_y0..local_y1 {
            let start = y * stride + local_x0 * 3;
            img.data[start..start + row_bytes].fill(0);
        }
        masked_pixels += (local_x1 - local_x0) * (local_y1 - local_y0);
    }
    masked_pixels
}

/// Validated foreground Warframe window client geometry in virtual desktop coordinates.
#[derive(Debug, Clone, Copy)]
pub struct GameClientBounds {
    pub hwnd_raw: isize,
    pub screen_x: i32,
    pub screen_y: i32,
    pub width: u32,
    pub height: u32,
}

/// Return true for opaque TennoLedger overlay and floating HUD windows that must be masked
/// before OCR so rendered item names never feed back into screen recognition.
pub fn is_masked_overlay_window_title(title: &str) -> bool {
    const PREFIXES: &[&str] = &[
        "TennoLedger · 游戏覆盖层",
        "TennoLedger · Ducats Kiosk",
        "TennoLedger · Tactical Todo",
        "TennoLedger · 实时仲裁",
        "TennoLedger · 仲裁报告",
    ];
    let trimmed = title.trim();
    PREFIXES.iter().any(|prefix| trimmed.starts_with(prefix))
}

#[cfg(windows)]
mod win_impl {
    use super::{is_masked_overlay_window_title, CaptureRoi, GameClientBounds, ScreenRect};
    use crate::image_ops::RgbImage;
    use std::path::Path;
    use std::sync::Once;
    use windows::core::{BOOL, Interface, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, HANDLE, HWND, LPARAM, POINT, RECT};
    use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_UNKNOWN;
    use windows::Win32::Graphics::Direct3D11::{
        D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D, D3D11_BOX,
        D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAPPED_SUBRESOURCE,
        D3D11_MAP_READ, D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
    };
    use windows::Win32::Graphics::Dxgi::Common::{
        DXGI_FORMAT, DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_FORMAT_B8G8R8A8_UNORM_SRGB,
        DXGI_FORMAT_R10G10B10A2_UNORM, DXGI_FORMAT_R16G16B16A16_FLOAT, DXGI_FORMAT_R8G8B8A8_UNORM,
        DXGI_FORMAT_R8G8B8A8_UNORM_SRGB, DXGI_SAMPLE_DESC,
    };
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, IDXGIAdapter1, IDXGIFactory1, IDXGIOutput, IDXGIOutput1,
        IDXGIOutput5, IDXGIOutputDuplication, DXGI_ERROR_ACCESS_LOST, DXGI_ERROR_WAIT_TIMEOUT,
        DXGI_OUTDUPL_FRAME_INFO,
    };
    use windows::Win32::Graphics::Gdi::{
        BitBlt, ClientToScreen, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject,
        GetDC, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, CAPTUREBLT,
        DIB_RGB_COLORS, HBITMAP, HDC, HGDIOBJ, SRCCOPY,
    };
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::HiDpi::{
        SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClientRect, GetForegroundWindow, GetWindowRect, GetWindowTextW,
        GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetProcessDPIAware,
    };

    /// Return virtual-desktop rects of visible, non-minimized TennoLedger overlay/HUD windows
    /// owned by `target_pid`. Excludes `ordis-float` so transparent pet padding never masks game cards.
    pub fn visible_topmost_window_rects_for_pid(target_pid: u32) -> Vec<ScreenRect> {
        if target_pid == 0 {
            return Vec::new();
        }
        ensure_dpi_aware();
        struct EnumCtx {
            target_pid: u32,
            rects: Vec<ScreenRect>,
        }
        unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let ctx = &mut *(lparam.0 as *mut EnumCtx);
            if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                return BOOL(1);
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid != ctx.target_pid {
                return BOOL(1);
            }
            let mut title_buf = [0u16; 128];
            let len = GetWindowTextW(hwnd, &mut title_buf);
            if len <= 0 {
                return BOOL(1);
            }
            let title = String::from_utf16_lossy(&title_buf[..len as usize]);
            if !is_masked_overlay_window_title(&title) {
                return BOOL(1);
            }
            let mut rect = RECT::default();
            if GetWindowRect(hwnd, &mut rect).is_ok()
                && rect.right > rect.left
                && rect.bottom > rect.top
            {
                ctx.rects.push(ScreenRect {
                    left: rect.left,
                    top: rect.top,
                    right: rect.right,
                    bottom: rect.bottom,
                });
            }
            BOOL(1)
        }
        let mut ctx = EnumCtx {
            target_pid,
            rects: Vec::new(),
        };
        unsafe {
            let _ = EnumWindows(Some(enum_proc), LPARAM((&mut ctx as *mut EnumCtx) as isize));
        }
        ctx.rects
    }

    fn ensure_dpi_aware() {
        static INIT: Once = Once::new();
        INIT.call_once(|| unsafe {
            if SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2).is_err() {
                let _ = SetProcessDPIAware();
            }
        });
    }

    struct HandleGuard(HANDLE);
    impl Drop for HandleGuard {
        fn drop(&mut self) {
            unsafe {
                if !self.0.is_invalid() {
                    let _ = CloseHandle(self.0);
                }
            }
        }
    }

    pub fn validate_foreground_warframe() -> Result<GameClientBounds, String> {
        ensure_dpi_aware();
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.0.is_null() {
                return Err("No foreground game".into());
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0 {
                return Err("No foreground game".into());
            }
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
                .map_err(|_| "No foreground game".to_string())?;
            if handle.is_invalid() {
                return Err("No foreground game".into());
            }
            let handle_guard = HandleGuard(handle);
            let mut buf = vec![0u16; 32768];
            let mut len = buf.len() as u32;
            let qres = QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                PWSTR(buf.as_mut_ptr()),
                &mut len,
            );
            drop(handle_guard);
            if qres.is_err() || (len as usize) > buf.len() {
                return Err("Foreground process is not Warframe".into());
            }
            let exe_path = String::from_utf16_lossy(&buf[..len as usize]);
            let exe_name = Path::new(&exe_path)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if exe_name != "warframe.x64.exe" && exe_name != "warframe.exe" {
                return Err("Foreground process is not Warframe".into());
            }

            let mut title_buf = [0u16; 512];
            let tlen = GetWindowTextW(hwnd, &mut title_buf);
            let safe_tlen = (tlen.max(0) as usize).min(title_buf.len());
            let title = String::from_utf16_lossy(&title_buf[..safe_tlen]);
            if !title.to_ascii_lowercase().contains("warframe") {
                return Err("Unexpected game title".into());
            }

            let mut rect = RECT::default();
            let mut origin = POINT { x: 0, y: 0 };
            if GetClientRect(hwnd, &mut rect).is_err()
                || !ClientToScreen(hwnd, &mut origin).as_bool()
                || rect.right < 200
                || rect.bottom < 200
            {
                return Err("Invalid client bounds".into());
            }

            Ok(GameClientBounds {
                hwnd_raw: hwnd.0 as isize,
                screen_x: origin.x,
                screen_y: origin.y,
                width: rect.right as u32,
                height: rect.bottom as u32,
            })
        }
    }

    fn verify_still_foreground(hwnd_raw: isize) -> Result<(), String> {
        let cur = unsafe { GetForegroundWindow() };
        if cur.0 as isize != hwnd_raw {
            return Err("Foreground changed during capture".into());
        }
        Ok(())
    }

    /// IEEE 754 binary16 (half-float) to f32 conversion for HDR `R16G16B16A16_FLOAT` surfaces.
    #[inline]
    fn f16_to_f32(bits: u16) -> f32 {
        let sign = ((bits >> 15) & 1) as u32;
        let exp = ((bits >> 10) & 0x1F) as u32;
        let frac = (bits & 0x03FF) as u32;
        if exp == 0 {
            if frac == 0 {
                f32::from_bits(sign << 31)
            } else {
                // Subnormal
                let mut e = 127i32 - 14;
                let mut f = frac;
                while (f & 0x0400) == 0 {
                    f <<= 1;
                    e -= 1;
                }
                f &= 0x03FF;
                f32::from_bits((sign << 31) | ((e as u32) << 23) | (f << 13))
            }
        } else if exp == 31 {
            f32::from_bits((sign << 31) | (0xFF << 23) | (frac << 13))
        } else {
            f32::from_bits((sign << 31) | ((exp + 127 - 15) << 23) | (frac << 13))
        }
    }

    /// Tone-map linear scRGB HDR channel (where 1.0 = 80 nits SDR white, highlights > 1.0)
    /// into SDR sRGB [0, 255].
    #[inline]
    fn hdr_linear_to_srgb_u8(v: f32) -> u8 {
        if !v.is_finite() || v <= 0.0 {
            return 0;
        }
        // Soft Reinhard shoulder for values above SDR paper white; preserves crisp UI text contrast.
        let mapped = if v > 1.0 {
            1.0 - 0.15 / (v + 0.15)
        } else {
            v
        };
        let c = mapped.clamp(0.0, 1.0);
        let srgb = if c <= 0.0031308 {
            12.92 * c
        } else {
            1.055 * c.powf(1.0 / 2.4) - 0.055
        };
        (srgb * 255.0).round().clamp(0.0, 255.0) as u8
    }

    struct DxgiOutputSession {
        device: ID3D11Device,
        context: ID3D11DeviceContext,
        dupl: IDXGIOutputDuplication,
        desktop_rect: RECT,
        staging: Option<(ID3D11Texture2D, u32, u32, DXGI_FORMAT)>,
    }

    impl DxgiOutputSession {
        fn create_for_rect(sx: i32, sy: i32, sw: u32, sh: u32) -> Result<Self, String> {
            unsafe {
                let factory: IDXGIFactory1 =
                    CreateDXGIFactory1().map_err(|e| format!("dxgi factory: {e}"))?;
                let target_right = sx + sw as i32;
                let target_bottom = sy + sh as i32;

                let mut adapter_idx = 0u32;
                while let Ok(adapter) = factory.EnumAdapters1(adapter_idx) {
                    adapter_idx += 1;
                    let mut output_idx = 0u32;
                    while let Ok(output) = adapter.EnumOutputs(output_idx) {
                        output_idx += 1;
                        let Ok(desc) = output.GetDesc() else {
                            continue;
                        };
                        let r = desc.DesktopCoordinates;
                        if sx >= r.left
                            && sy >= r.top
                            && target_right <= r.right
                            && target_bottom <= r.bottom
                        {
                            return Self::init_on_output(&adapter, &output, r);
                        }
                    }
                }
                Err("ROI does not fit inside a single DXGI output".into())
            }
        }

        unsafe fn init_on_output(
            adapter: &IDXGIAdapter1,
            output: &IDXGIOutput,
            desktop_rect: RECT,
        ) -> Result<Self, String> {
            let mut device: Option<ID3D11Device> = None;
            let mut context: Option<ID3D11DeviceContext> = None;
            D3D11CreateDevice(
                adapter,
                D3D_DRIVER_TYPE_UNKNOWN,
                Default::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )
            .map_err(|e| format!("D3D11CreateDevice: {e}"))?;

            let device = device.ok_or("no d3d11 device")?;
            let context = context.ok_or("no d3d11 context")?;

            // Prefer IDXGIOutput5::DuplicateOutput1 so HDR desktops deliver linear FP16 cleanly
            // instead of clipping or failing; fall back to IDXGIOutput1::DuplicateOutput.
            let dupl = if let Ok(output5) = output.cast::<IDXGIOutput5>() {
                let formats = [
                    DXGI_FORMAT_B8G8R8A8_UNORM,
                    DXGI_FORMAT_R16G16B16A16_FLOAT,
                    DXGI_FORMAT_R10G10B10A2_UNORM,
                ];
                output5
                    .DuplicateOutput1(&device, 0, &formats)
                    .or_else(|_| {
                        output
                            .cast::<IDXGIOutput1>()
                            .and_then(|o1| o1.DuplicateOutput(&device))
                    })
                    .map_err(|e| format!("DuplicateOutput: {e}"))?
            } else {
                let output1: IDXGIOutput1 =
                    output.cast().map_err(|e| format!("cast Output1: {e}"))?;
                output1
                    .DuplicateOutput(&device)
                    .map_err(|e| format!("DuplicateOutput: {e}"))?
            };

            Ok(Self {
                device,
                context,
                dupl,
                desktop_rect,
                staging: None,
            })
        }

        fn contains_rect(&self, sx: i32, sy: i32, sw: u32, sh: u32) -> bool {
            let r = self.desktop_rect;
            sx >= r.left
                && sy >= r.top
                && sx + sw as i32 <= r.right
                && sy + sh as i32 <= r.bottom
        }

        fn ensure_staging_for(
            device: &ID3D11Device,
            staging: &mut Option<(ID3D11Texture2D, u32, u32, DXGI_FORMAT)>,
            w: u32,
            h: u32,
            fmt: DXGI_FORMAT,
        ) -> Result<ID3D11Texture2D, String> {
            if let Some((ref tex, sw, sh, sfmt)) = *staging {
                if sw == w && sh == h && sfmt == fmt {
                    return Ok(tex.clone());
                }
            }
            let desc = D3D11_TEXTURE2D_DESC {
                Width: w,
                Height: h,
                MipLevels: 1,
                ArraySize: 1,
                Format: fmt,
                SampleDesc: DXGI_SAMPLE_DESC {
                    Count: 1,
                    Quality: 0,
                },
                Usage: D3D11_USAGE_STAGING,
                BindFlags: 0,
                CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                MiscFlags: 0,
            };
            let mut tex: Option<ID3D11Texture2D> = None;
            unsafe {
                device
                    .CreateTexture2D(&desc, None, Some(&mut tex))
                    .map_err(|e| format!("CreateTexture2D staging: {e}"))?;
            }
            let tex = tex.ok_or("staging texture null")?;
            *staging = Some((tex.clone(), w, h, fmt));
            Ok(tex)
        }

        fn dxgi_frame_has_desktop_update(last_present_time: i64, accumulated_frames: u32) -> bool {
            last_present_time != 0 || accumulated_frames > 0
        }

        /// Capture ONLY the requested desktop ROI rectangle `(sx, sy, sw, sh)`.
        fn capture_roi(
            &mut self,
            sx: i32,
            sy: i32,
            sw: u32,
            sh: u32,
        ) -> Result<RgbImage, DxgiError> {
            unsafe {
                let mut frame_info = DXGI_OUTDUPL_FRAME_INFO::default();
                let mut resource = None;
                match self.dupl.AcquireNextFrame(16, &mut frame_info, &mut resource) {
                    Ok(()) => {}
                    Err(e) if e.code() == DXGI_ERROR_WAIT_TIMEOUT => return Err(DxgiError::Timeout),
                    Err(e) if e.code() == DXGI_ERROR_ACCESS_LOST => {
                        return Err(DxgiError::AccessLost)
                    }
                    Err(e) => return Err(DxgiError::Other(format!("AcquireNextFrame: {e}"))),
                }
                let _frame_guard = DxgiFrameGuard(&self.dupl);
                if !Self::dxgi_frame_has_desktop_update(
                    frame_info.LastPresentTime,
                    frame_info.AccumulatedFrames,
                ) {
                    return Err(DxgiError::Timeout);
                }

                let res = resource
                    .take()
                    .ok_or_else(|| DxgiError::Other("null resource".into()))?;
                let src_tex: ID3D11Texture2D = res
                    .cast()
                    .map_err(|e| DxgiError::Other(format!("cast Texture2D: {e}")))?;
                let mut src_desc = D3D11_TEXTURE2D_DESC::default();
                src_tex.GetDesc(&mut src_desc);

                let rel_x = (sx - self.desktop_rect.left) as u32;
                let rel_y = (sy - self.desktop_rect.top) as u32;
                let copy_w = sw.min(src_desc.Width.saturating_sub(rel_x));
                let copy_h = sh.min(src_desc.Height.saturating_sub(rel_y));
                if copy_w == 0 || copy_h == 0 {
                    return Err(DxgiError::Other("empty ROI copy".into()));
                }

                let staging = Self::ensure_staging_for(
                    &self.device,
                    &mut self.staging,
                    copy_w,
                    copy_h,
                    src_desc.Format,
                )
                .map_err(DxgiError::Other)?;
                let src_box = D3D11_BOX {
                    left: rel_x,
                    top: rel_y,
                    front: 0,
                    right: rel_x + copy_w,
                    bottom: rel_y + copy_h,
                    back: 1,
                };
                self.context.CopySubresourceRegion(
                    &staging,
                    0,
                    0,
                    0,
                    0,
                    &src_tex,
                    0,
                    Some(&src_box),
                );

                let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
                self.context
                    .Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                    .map_err(|e| DxgiError::Other(format!("Map staging: {e}")))?;
                let _map_guard = DxgiMapGuard {
                    context: &self.context,
                    texture: &staging,
                };

                decode_dxgi_surface(
                    mapped.pData as *const u8,
                    mapped.RowPitch as usize,
                    copy_w,
                    copy_h,
                    src_desc.Format,
                )
                .map_err(DxgiError::Other)
            }
        }
    }

    struct DxgiFrameGuard<'a>(&'a IDXGIOutputDuplication);
    impl Drop for DxgiFrameGuard<'_> {
        fn drop(&mut self) {
            unsafe {
                let _ = self.0.ReleaseFrame();
            }
        }
    }

    struct DxgiMapGuard<'a> {
        context: &'a ID3D11DeviceContext,
        texture: &'a ID3D11Texture2D,
    }
    impl Drop for DxgiMapGuard<'_> {
        fn drop(&mut self) {
            unsafe {
                self.context.Unmap(self.texture, 0);
            }
        }
    }

    enum DxgiError {
        Timeout,
        AccessLost,
        Other(#[allow(dead_code)] String),
    }

    unsafe fn decode_dxgi_surface(
        ptr: *const u8,
        pitch: usize,
        w: u32,
        h: u32,
        fmt: DXGI_FORMAT,
    ) -> Result<RgbImage, String> {
        if ptr.is_null() {
            return Err("Null DXGI surface pointer".into());
        }
        if w == 0 || h == 0 {
            return Err("Empty DXGI surface dimensions".into());
        }
        let bpp: usize = match fmt {
            DXGI_FORMAT_B8G8R8A8_UNORM
            | DXGI_FORMAT_B8G8R8A8_UNORM_SRGB
            | DXGI_FORMAT_R8G8B8A8_UNORM
            | DXGI_FORMAT_R8G8B8A8_UNORM_SRGB
            | DXGI_FORMAT_R10G10B10A2_UNORM => 4,
            DXGI_FORMAT_R16G16B16A16_FLOAT => 8,
            other => {
                return Err(format!("Unsupported DXGI format: {}", other.0));
            }
        };

        let w_usize = w as usize;
        let h_usize = h as usize;
        let row_bytes = w_usize
            .checked_mul(bpp)
            .ok_or_else(|| "DXGI row byte size overflow".to_string())?;
        if pitch < row_bytes {
            return Err(format!(
                "DXGI row pitch {pitch} smaller than row size {row_bytes}"
            ));
        }
        let total_span = (h_usize - 1)
            .checked_mul(pitch)
            .and_then(|off| off.checked_add(row_bytes))
            .ok_or_else(|| "DXGI surface byte span overflow".to_string())?;
        if total_span > isize::MAX as usize {
            return Err("DXGI surface byte span exceeds address space".into());
        }
        let dst_row_bytes = w_usize
            .checked_mul(3)
            .ok_or_else(|| "DXGI output row size overflow".to_string())?;
        let rgb_len = dst_row_bytes
            .checked_mul(h_usize)
            .ok_or_else(|| "DXGI output buffer size overflow".to_string())?;

        let mut rgb = vec![0u8; rgb_len];
        match fmt {
            DXGI_FORMAT_B8G8R8A8_UNORM | DXGI_FORMAT_B8G8R8A8_UNORM_SRGB => {
                for y in 0..h_usize {
                    let src = std::slice::from_raw_parts(ptr.add(y * pitch), row_bytes);
                    let dst = &mut rgb[y * dst_row_bytes..(y + 1) * dst_row_bytes];
                    for x in 0..w_usize {
                        dst[x * 3] = src[x * 4 + 2];
                        dst[x * 3 + 1] = src[x * 4 + 1];
                        dst[x * 3 + 2] = src[x * 4];
                    }
                }
            }
            DXGI_FORMAT_R8G8B8A8_UNORM | DXGI_FORMAT_R8G8B8A8_UNORM_SRGB => {
                for y in 0..h_usize {
                    let src = std::slice::from_raw_parts(ptr.add(y * pitch), row_bytes);
                    let dst = &mut rgb[y * dst_row_bytes..(y + 1) * dst_row_bytes];
                    for x in 0..w_usize {
                        dst[x * 3] = src[x * 4];
                        dst[x * 3 + 1] = src[x * 4 + 1];
                        dst[x * 3 + 2] = src[x * 4 + 2];
                    }
                }
            }
            DXGI_FORMAT_R16G16B16A16_FLOAT => {
                for y in 0..h_usize {
                    let src = std::slice::from_raw_parts(ptr.add(y * pitch), row_bytes);
                    let dst = &mut rgb[y * dst_row_bytes..(y + 1) * dst_row_bytes];
                    for x in 0..w_usize {
                        let o = x * 8;
                        let r = f16_to_f32(u16::from_le_bytes([src[o], src[o + 1]]));
                        let g = f16_to_f32(u16::from_le_bytes([src[o + 2], src[o + 3]]));
                        let b = f16_to_f32(u16::from_le_bytes([src[o + 4], src[o + 5]]));
                        dst[x * 3] = hdr_linear_to_srgb_u8(r);
                        dst[x * 3 + 1] = hdr_linear_to_srgb_u8(g);
                        dst[x * 3 + 2] = hdr_linear_to_srgb_u8(b);
                    }
                }
            }
            DXGI_FORMAT_R10G10B10A2_UNORM => {
                for y in 0..h_usize {
                    let src = std::slice::from_raw_parts(ptr.add(y * pitch), row_bytes);
                    let dst = &mut rgb[y * dst_row_bytes..(y + 1) * dst_row_bytes];
                    for x in 0..w_usize {
                        let o = x * 4;
                        let packed = u32::from_le_bytes([src[o], src[o + 1], src[o + 2], src[o + 3]]);
                        let r = ((packed & 0x3FF) * 255 / 1023) as u8;
                        let g = (((packed >> 10) & 0x3FF) * 255 / 1023) as u8;
                        let b = (((packed >> 20) & 0x3FF) * 255 / 1023) as u8;
                        dst[x * 3] = r;
                        dst[x * 3 + 1] = g;
                        dst[x * 3 + 2] = b;
                    }
                }
            }
            _ => unreachable!(),
        }
        Ok(RgbImage::from_rgb(w, h, rgb))
    }

    struct GdiDcGuard(HDC, Option<HWND>);
    impl Drop for GdiDcGuard {
        fn drop(&mut self) {
            unsafe {
                if !self.0.is_invalid() {
                    if let Some(hwnd) = self.1 {
                        ReleaseDC(Some(hwnd), self.0);
                    } else {
                        let _ = DeleteDC(self.0);
                    }
                }
            }
        }
    }

    struct GdiObjGuard(HGDIOBJ);
    impl Drop for GdiObjGuard {
        fn drop(&mut self) {
            unsafe {
                if !self.0.is_invalid() {
                    let _ = DeleteObject(self.0);
                }
            }
        }
    }

    struct GdiSelectGuard(HDC, HGDIOBJ);
    impl Drop for GdiSelectGuard {
        fn drop(&mut self) {
            unsafe {
                if !self.0.is_invalid() && !self.1.is_invalid() {
                    let _ = SelectObject(self.0, self.1);
                }
            }
        }
    }

    /// GDI `BitBlt` fallback capturing STRICTLY the requested virtual-desktop ROI rectangle.
    pub fn capture_gdi_roi(sx: i32, sy: i32, sw: u32, sh: u32) -> Result<RgbImage, String> {
        if sw == 0 || sh == 0 {
            return Err("Empty capture ROI".into());
        }
        if sw > i32::MAX as u32 || sh > i32::MAX as u32 {
            return Err("Capture ROI dimensions out of range".into());
        }
        let pixels = (sw as usize)
            .checked_mul(sh as usize)
            .ok_or_else(|| "Capture ROI pixel count overflow".to_string())?;
        let bgra_len = pixels
            .checked_mul(4)
            .ok_or_else(|| "Capture ROI BGRA size overflow".to_string())?;
        let rgb_len = pixels
            .checked_mul(3)
            .ok_or_else(|| "Capture ROI RGB size overflow".to_string())?;
        if bgra_len > isize::MAX as usize {
            return Err("Capture ROI exceeds address space".into());
        }
        unsafe {
            let screen_dc = GetDC(None);
            if screen_dc.is_invalid() {
                return Err("GetDC failed".into());
            }
            let _screen_guard = GdiDcGuard(screen_dc, Some(HWND(std::ptr::null_mut())));

            let mem_dc = CreateCompatibleDC(Some(screen_dc));
            if mem_dc.is_invalid() {
                return Err("CreateCompatibleDC failed".into());
            }
            let _mem_guard = GdiDcGuard(mem_dc, None);

            let bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: sw as i32,
                    biHeight: -(sh as i32),
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };

            let mut bits: *mut std::ffi::c_void = std::ptr::null_mut();
            let hbm: HBITMAP = CreateDIBSection(
                Some(mem_dc),
                &bmi,
                DIB_RGB_COLORS,
                &mut bits,
                None,
                0,
            )
            .map_err(|e| format!("CreateDIBSection failed: {e}"))?;
            if hbm.is_invalid() {
                return Err("CreateDIBSection returned invalid bitmap".into());
            }
            let _bm_guard = GdiObjGuard(HGDIOBJ(hbm.0));
            if bits.is_null() {
                return Err("CreateDIBSection returned null bits".into());
            }

            let old = SelectObject(mem_dc, HGDIOBJ(hbm.0));
            if old.is_invalid() {
                return Err("SelectObject failed".into());
            }
            let select_guard = GdiSelectGuard(mem_dc, old);
            let blt = BitBlt(
                mem_dc,
                0,
                0,
                sw as i32,
                sh as i32,
                Some(screen_dc),
                sx,
                sy,
                SRCCOPY | CAPTUREBLT,
            );
            drop(select_guard);
            blt.map_err(|e| format!("BitBlt failed: {e}"))?;

            let bgra = std::slice::from_raw_parts(bits as *const u8, bgra_len);
            let mut rgb = vec![0u8; rgb_len];
            for (dst, src) in rgb.chunks_exact_mut(3).zip(bgra.chunks_exact(4)) {
                dst[0] = src[2];
                dst[1] = src[1];
                dst[2] = src[0];
            }
            Ok(RgbImage::from_rgb(sw, sh, rgb))
        }
    }

    pub struct ScreenCapturer {
        dxgi: Option<DxgiOutputSession>,
    }

    impl Default for ScreenCapturer {
        fn default() -> Self {
            Self::new()
        }
    }

    impl ScreenCapturer {
        pub fn new() -> Self {
            Self { dxgi: None }
        }

        /// Validate foreground Warframe window and return its client bounds without capturing yet.
        pub fn game_bounds(&self) -> Result<GameClientBounds, String> {
            validate_foreground_warframe()
        }

        /// Capture strictly the requested client-relative ROI rectangle (or full client if `roi` is None).
        /// Uses DXGI Desktop Duplication first, falling back to ROI-cropped GDI `BitBlt`.
        pub fn capture_game_roi(
            &mut self,
            bounds: &GameClientBounds,
            roi: Option<CaptureRoi>,
        ) -> Result<RgbImage, String> {
            let (rx, ry, rw, rh) = match roi {
                Some(r) => {
                    let x = r.x.min(bounds.width.saturating_sub(1));
                    let y = r.y.min(bounds.height.saturating_sub(1));
                    let w = r.w.min(bounds.width.saturating_sub(x)).max(1);
                    let h = r.h.min(bounds.height.saturating_sub(y)).max(1);
                    (x, y, w, h)
                }
                None => (0, 0, bounds.width, bounds.height),
            };
            let sx = bounds.screen_x + rx as i32;
            let sy = bounds.screen_y + ry as i32;

            // Primary: DXGI Desktop Duplication (strictly copying ROI into staging texture).
            if self
                .dxgi
                .as_ref()
                .is_none_or(|s| !s.contains_rect(sx, sy, rw, rh))
            {
                self.dxgi = DxgiOutputSession::create_for_rect(sx, sy, rw, rh).ok();
            }

            if let Some(session) = self.dxgi.as_mut() {
                match session.capture_roi(sx, sy, rw, rh) {
                    Ok(img) => {
                        verify_still_foreground(bounds.hwnd_raw)?;
                        return Ok(img);
                    }
                    Err(DxgiError::AccessLost) => {
                        self.dxgi = None;
                    }
                    Err(DxgiError::Timeout) | Err(DxgiError::Other(_)) => {
                        // Timeout means desktop hasn't presented a new frame within 16ms;
                        // GDI BitBlt immediately reads the current static desktop surface!
                    }
                }
            }

            // Fallback: GDI BitBlt strictly of the requested ROI rectangle (NEVER full 4K!).
            let img = capture_gdi_roi(sx, sy, rw, rh)?;
            verify_still_foreground(bounds.hwnd_raw)?;
            Ok(img)
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn decode_dxgi_surface_rejects_null_zero_and_invalid_pitch() {
            let buf = [0u8; 64];
            unsafe {
                assert!(decode_dxgi_surface(
                    std::ptr::null(),
                    16,
                    2,
                    2,
                    DXGI_FORMAT_B8G8R8A8_UNORM
                )
                .is_err());

                assert!(decode_dxgi_surface(
                    buf.as_ptr(),
                    16,
                    0,
                    2,
                    DXGI_FORMAT_B8G8R8A8_UNORM
                )
                .is_err());

                assert!(decode_dxgi_surface(
                    buf.as_ptr(),
                    16,
                    2,
                    0,
                    DXGI_FORMAT_B8G8R8A8_UNORM
                )
                .is_err());

                assert!(decode_dxgi_surface(
                    buf.as_ptr(),
                    7,
                    2,
                    2,
                    DXGI_FORMAT_B8G8R8A8_UNORM
                )
                .is_err());

                assert!(decode_dxgi_surface(
                    buf.as_ptr(),
                    15,
                    2,
                    2,
                    DXGI_FORMAT_R16G16B16A16_FLOAT
                )
                .is_err());

                assert!(decode_dxgi_surface(
                    buf.as_ptr(),
                    usize::MAX,
                    2,
                    2,
                    DXGI_FORMAT_B8G8R8A8_UNORM
                )
                .is_err());

                assert!(decode_dxgi_surface(buf.as_ptr(), 16, 2, 2, DXGI_FORMAT(0)).is_err());
            }
        }

        #[test]
        fn decode_dxgi_surface_decodes_padded_bgra_rows() {
            let pitch = 12usize;
            let mut src = vec![0u8; pitch * 2];
            src[0..8].copy_from_slice(&[10, 20, 30, 255, 40, 50, 60, 255]);
            src[pitch..pitch + 8].copy_from_slice(&[70, 80, 90, 255, 100, 110, 120, 255]);

            let img = unsafe {
                decode_dxgi_surface(src.as_ptr(), pitch, 2, 2, DXGI_FORMAT_B8G8R8A8_UNORM)
            }
            .expect("valid padded BGRA surface");

            assert_eq!(img.width, 2);
            assert_eq!(img.height, 2);
            assert_eq!(img.data, vec![30, 20, 10, 60, 50, 40, 90, 80, 70, 120, 110, 100]);
        }

        #[test]
        fn dxgi_frame_update_guard_rejects_cursor_only_blank_frames() {
            assert!(!DxgiOutputSession::dxgi_frame_has_desktop_update(0, 0));
            assert!(DxgiOutputSession::dxgi_frame_has_desktop_update(123_456, 0));
            assert!(DxgiOutputSession::dxgi_frame_has_desktop_update(0, 1));
            assert!(DxgiOutputSession::dxgi_frame_has_desktop_update(123_456, 2));
        }
    }
}

#[cfg(windows)]
pub use win_impl::{
    capture_gdi_roi, validate_foreground_warframe, visible_topmost_window_rects_for_pid,
    ScreenCapturer,
};

#[cfg(not(windows))]
pub fn visible_topmost_window_rects_for_pid(_target_pid: u32) -> Vec<ScreenRect> {
    Vec::new()
}

#[cfg(test)]
mod mask_tests {
    use super::*;

    #[test]
    fn mask_screen_rects_zeros_only_overlapping_overlay_pixels() {
        let mut img = RgbImage::from_rgb(10, 10, vec![200u8; 10 * 10 * 3]);
        let rects = [
            // Partially overlaps top-left corner of ROI at screen (100, 50)
            ScreenRect {
                left: 95,
                top: 48,
                right: 103,
                bottom: 54,
            },
            // Completely outside ROI
            ScreenRect {
                left: 200,
                top: 200,
                right: 250,
                bottom: 250,
            },
            // Degenerate rect
            ScreenRect {
                left: 105,
                top: 55,
                right: 105,
                bottom: 58,
            },
        ];
        let masked = mask_screen_rects(&mut img, 100, 50, &rects);
        // Overlap is local x in [0, 3), y in [0, 4) => 3 * 4 = 12 pixels
        assert_eq!(masked, 12);
        for y in 0..10 {
            for x in 0..10 {
                let expected = if x < 3 && y < 4 { [0, 0, 0] } else { [200, 200, 200] };
                assert_eq!(img.pixel(x, y), expected, "pixel ({x}, {y}) mismatch");
            }
        }
    }

    #[test]
    fn mask_screen_rects_handles_bottom_overlay_without_touching_upper_reward_band() {
        let mut img = RgbImage::from_rgb(100, 100, vec![180u8; 100 * 100 * 3]);
        // Simulates relic-rewards overlay placed at y = 58%..82% below reward cards at y = 20%..46%.
        let overlay = ScreenRect {
            left: 10,
            top: 58,
            right: 90,
            bottom: 82,
        };
        let masked = mask_screen_rects(&mut img, 0, 0, &[overlay]);
        assert_eq!(masked, 80 * 24);
        // Reward band y = 20..46 untouched
        assert_eq!(img.pixel(50, 30), [180, 180, 180]);
        // Overlay band masked to black
        assert_eq!(img.pixel(50, 65), [0, 0, 0]);
        // Below overlay untouched
        assert_eq!(img.pixel(50, 90), [180, 180, 180]);
    }

    #[test]
    fn masked_overlay_window_title_covers_huds_and_excludes_pet_and_main() {
        assert!(is_masked_overlay_window_title("TennoLedger · 游戏覆盖层"));
        assert!(is_masked_overlay_window_title("TennoLedger · 游戏覆盖层 [Pre]"));
        assert!(is_masked_overlay_window_title("TennoLedger · Ducats Kiosk"));
        assert!(is_masked_overlay_window_title("TennoLedger · Tactical Todo"));
        assert!(is_masked_overlay_window_title("TennoLedger · 实时仲裁"));
        assert!(!is_masked_overlay_window_title("TennoLedger · Ordis"));
        assert!(!is_masked_overlay_window_title("TennoLedger · 天诺手账"));
        assert!(!is_masked_overlay_window_title("TennoLedger Preview · 天诺手账"));
        assert!(!is_masked_overlay_window_title("Warframe"));
    }
}

#[cfg(not(windows))]
pub struct ScreenCapturer;

#[cfg(not(windows))]
impl Default for ScreenCapturer {
    fn default() -> Self {
        Self
    }
}

#[cfg(not(windows))]
impl ScreenCapturer {
    pub fn new() -> Self {
        Self
    }
    pub fn game_bounds(&self) -> Result<GameClientBounds, String> {
        Err("Windows required".into())
    }
    pub fn capture_game_roi(
        &mut self,
        _bounds: &GameClientBounds,
        _roi: Option<CaptureRoi>,
    ) -> Result<RgbImage, String> {
        Err("Windows required".into())
    }
}
