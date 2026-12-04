//! Lightweight RGB image container and pure-Rust geometric/pixel operations
//! for DBNet preprocessing, perspective text cropping, and dark-frame detection.

use std::path::Path;

/// Tightly-packed 8-bit RGB image (`width * height * 3` bytes, row-major `[R, G, B]`).
#[derive(Debug, Clone)]
pub struct RgbImage {
    pub width: u32,
    pub height: u32,
    pub data: Vec<u8>,
}

impl RgbImage {
    pub fn new_black(width: u32, height: u32) -> Self {
        Self {
            width,
            height,
            data: vec![0u8; (width as usize) * (height as usize) * 3],
        }
    }

    pub fn from_rgb(width: u32, height: u32, data: Vec<u8>) -> Self {
        debug_assert_eq!(data.len(), (width as usize) * (height as usize) * 3);
        Self {
            width,
            height,
            data,
        }
    }

    pub fn load_file(path: &Path) -> Result<Self, String> {
        let dyn_img = image::open(path).map_err(|e| format!("failed to open image: {e}"))?;
        let rgb = dyn_img.to_rgb8();
        let (width, height) = rgb.dimensions();
        Ok(Self {
            width,
            height,
            data: rgb.into_raw(),
        })
    }

    #[inline]
    pub fn pixel(&self, x: u32, y: u32) -> [u8; 3] {
        let idx = ((y as usize) * (self.width as usize) + (x as usize)) * 3;
        [self.data[idx], self.data[idx + 1], self.data[idx + 2]]
    }

    #[inline]
    pub fn pixel_clamped(&self, x: i32, y: i32) -> [u8; 3] {
        let cx = x.clamp(0, (self.width as i32) - 1) as u32;
        let cy = y.clamp(0, (self.height as i32) - 1) as u32;
        self.pixel(cx, cy)
    }

    /// Crop sub-rectangle `[x0, y0, x1, y1)` (clamped to image bounds).
    pub fn crop(&self, x0: u32, y0: u32, x1: u32, y1: u32) -> Self {
        let x0 = x0.min(self.width);
        let y0 = y0.min(self.height);
        let x1 = x1.min(self.width).max(x0);
        let y1 = y1.min(self.height).max(y0);
        let cw = x1 - x0;
        let ch = y1 - y0;
        if cw == 0 || ch == 0 {
            return Self::new_black(1, 1);
        }
        let mut out = vec![0u8; (cw as usize) * (ch as usize) * 3];
        let src_stride = (self.width as usize) * 3;
        let dst_stride = (cw as usize) * 3;
        let src_x_off = (x0 as usize) * 3;
        for row in 0..(ch as usize) {
            let src_start = ((y0 as usize) + row) * src_stride + src_x_off;
            let dst_start = row * dst_stride;
            out[dst_start..dst_start + dst_stride]
                .copy_from_slice(&self.data[src_start..src_start + dst_stride]);
        }
        Self {
            width: cw,
            height: ch,
            data: out,
        }
    }

    /// Paste `src` at `(dst_x, dst_y)` inside `self`.
    pub fn paste(&mut self, src: &RgbImage, dst_x: u32, dst_y: u32) {
        if dst_x >= self.width || dst_y >= self.height {
            return;
        }
        let copy_w = src.width.min(self.width - dst_x) as usize;
        let copy_h = src.height.min(self.height - dst_y) as usize;
        let src_stride = (src.width as usize) * 3;
        let dst_stride = (self.width as usize) * 3;
        let dst_x_off = (dst_x as usize) * 3;
        let row_bytes = copy_w * 3;
        for row in 0..copy_h {
            let s0 = row * src_stride;
            let d0 = ((dst_y as usize) + row) * dst_stride + dst_x_off;
            self.data[d0..d0 + row_bytes].copy_from_slice(&src.data[s0..s0 + row_bytes]);
        }
    }

    /// Add constant black border `(top, bottom, left, right)` matching `cv2.copyMakeBorder(..., value=(0,0,0))`.
    pub fn pad_black(&self, top: u32, bottom: u32, left: u32, right: u32) -> Self {
        let mut out = Self::new_black(self.width + left + right, self.height + top + bottom);
        out.paste(self, left, top);
        out
    }

    /// Fast bilinear resize matching OpenCV `cv2.resize(..., INTER_LINEAR)`.
    pub fn resize_bilinear(&self, dst_w: u32, dst_h: u32) -> Self {
        if dst_w == self.width && dst_h == self.height {
            return self.clone();
        }
        if self.width == 0 || self.height == 0 || dst_w == 0 || dst_h == 0 {
            return Self::new_black(dst_w.max(1), dst_h.max(1));
        }
        let mut out = vec![0u8; (dst_w as usize) * (dst_h as usize) * 3];
        let scale_x = self.width as f32 / dst_w as f32;
        let scale_y = self.height as f32 / dst_h as f32;
        let max_x = (self.width - 1) as i32;
        let max_y = (self.height - 1) as i32;
        let src_w = self.width as usize;

        // Precompute X coordinates and weights for speed
        let mut x0s = Vec::with_capacity(dst_w as usize);
        let mut x1s = Vec::with_capacity(dst_w as usize);
        let mut xws = Vec::with_capacity(dst_w as usize);
        for dx in 0..dst_w {
            let sx = (dx as f32 + 0.5) * scale_x - 0.5;
            let fx = sx.floor() as i32;
            let wx = (sx - fx as f32).clamp(0.0, 1.0);
            x0s.push(fx.clamp(0, max_x) as usize * 3);
            x1s.push((fx + 1).clamp(0, max_x) as usize * 3);
            xws.push(wx);
        }

        for dy in 0..dst_h {
            let sy = (dy as f32 + 0.5) * scale_y - 0.5;
            let fy = sy.floor() as i32;
            let wy = (sy - fy as f32).clamp(0.0, 1.0);
            let y0 = fy.clamp(0, max_y) as usize * src_w * 3;
            let y1 = (fy + 1).clamp(0, max_y) as usize * src_w * 3;
            let row0 = &self.data[y0..y0 + src_w * 3];
            let row1 = &self.data[y1..y1 + src_w * 3];
            let dst_row = &mut out[(dy as usize) * (dst_w as usize) * 3..];
            let inv_wy = 1.0 - wy;

            for dx in 0..(dst_w as usize) {
                let ix0 = x0s[dx];
                let ix1 = x1s[dx];
                let wx = xws[dx];
                let inv_wx = 1.0 - wx;
                let w00 = inv_wx * inv_wy;
                let w01 = wx * inv_wy;
                let w10 = inv_wx * wy;
                let w11 = wx * wy;
                let o = dx * 3;
                for c in 0..3 {
                    let v = row0[ix0 + c] as f32 * w00
                        + row0[ix1 + c] as f32 * w01
                        + row1[ix0 + c] as f32 * w10
                        + row1[ix1 + c] as f32 * w11;
                    dst_row[o + c] = v.round().clamp(0.0, 255.0) as u8;
                }
            }
        }

        Self {
            width: dst_w,
            height: dst_h,
            data: out,
        }
    }

    /// Rotate 90 degrees counter-clockwise (matching `np.rot90`).
    pub fn rot90_ccw(&self) -> Self {
        let new_w = self.height;
        let new_h = self.width;
        let mut out = vec![0u8; (new_w as usize) * (new_h as usize) * 3];
        for y in 0..self.height {
            for x in 0..self.width {
                let nx = y;
                let ny = self.width - 1 - x;
                let s = ((y as usize) * (self.width as usize) + (x as usize)) * 3;
                let d = ((ny as usize) * (new_w as usize) + (nx as usize)) * 3;
                out[d..d + 3].copy_from_slice(&self.data[s..s + 3]);
            }
        }
        Self {
            width: new_w,
            height: new_h,
            data: out,
        }
    }

    /// Sample bilinearly at floating-point `(sx, sy)` with border replication.
    #[inline]
    pub fn sample_bilinear_replicate(&self, sx: f32, sy: f32) -> [u8; 3] {
        let x0 = sx.floor() as i32;
        let y0 = sy.floor() as i32;
        let wx = (sx - x0 as f32).clamp(0.0, 1.0);
        let wy = (sy - y0 as f32).clamp(0.0, 1.0);
        let p00 = self.pixel_clamped(x0, y0);
        let p01 = self.pixel_clamped(x0 + 1, y0);
        let p10 = self.pixel_clamped(x0, y0 + 1);
        let p11 = self.pixel_clamped(x0 + 1, y0 + 1);
        let w00 = (1.0 - wx) * (1.0 - wy);
        let w01 = wx * (1.0 - wy);
        let w10 = (1.0 - wx) * wy;
        let w11 = wx * wy;
        [
            (p00[0] as f32 * w00 + p01[0] as f32 * w01 + p10[0] as f32 * w10 + p11[0] as f32 * w11)
                .round()
                .clamp(0.0, 255.0) as u8,
            (p00[1] as f32 * w00 + p01[1] as f32 * w01 + p10[1] as f32 * w10 + p11[1] as f32 * w11)
                .round()
                .clamp(0.0, 255.0) as u8,
            (p00[2] as f32 * w00 + p01[2] as f32 * w01 + p10[2] as f32 * w10 + p11[2] as f32 * w11)
                .round()
                .clamp(0.0, 255.0) as u8,
        ]
    }

    /// Perspective-warp a 4-point quad `[tl, tr, br, bl]` into an upright rectangle.
    /// Equivalent to RapidOCR's `get_rotate_crop_image`.
    pub fn perspective_crop(&self, pts: [[f32; 2]; 4]) -> Self {
        let dist = |a: [f32; 2], b: [f32; 2]| -> f32 {
            ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2)).sqrt()
        };
        let crop_w = dist(pts[0], pts[1]).max(dist(pts[2], pts[3])) as u32;
        let crop_h = dist(pts[0], pts[3]).max(dist(pts[1], pts[2])) as u32;
        let crop_w = crop_w.max(1);
        let crop_h = crop_h.max(1);

        // Fast path for axis-aligned horizontal rectangles (99%+ of game UI text!)
        let axis_aligned = (pts[0][1] - pts[1][1]).abs() < 1.0
            && (pts[3][1] - pts[2][1]).abs() < 1.0
            && (pts[0][0] - pts[3][0]).abs() < 1.0
            && (pts[1][0] - pts[2][0]).abs() < 1.0
            && pts[1][0] > pts[0][0]
            && pts[3][1] > pts[0][1];

        let cropped = if axis_aligned {
            let x0 = (pts[0][0].round().max(0.0) as u32).min(self.width.saturating_sub(1));
            let y0 = (pts[0][1].round().max(0.0) as u32).min(self.height.saturating_sub(1));
            let x1 = (pts[2][0].round().max(0.0) as u32)
                .min(self.width)
                .max(x0 + 1);
            let y1 = (pts[2][1].round().max(0.0) as u32)
                .min(self.height)
                .max(y0 + 1);
            self.crop(x0, y0, x1, y1)
        } else {
            // Bilinear / projective map from unit square `(u, v) in [0,1]^2` to quad `[tl, tr, br, bl]`
            let mut out = vec![0u8; (crop_w as usize) * (crop_h as usize) * 3];
            let inv_w = 1.0 / (crop_w as f32);
            let inv_h = 1.0 / (crop_h as f32);
            let [tl, tr, br, bl] = pts;
            for dy in 0..crop_h {
                let v = (dy as f32 + 0.5) * inv_h;
                let left_x = tl[0] + (bl[0] - tl[0]) * v;
                let left_y = tl[1] + (bl[1] - tl[1]) * v;
                let right_x = tr[0] + (br[0] - tr[0]) * v;
                let right_y = tr[1] + (br[1] - tr[1]) * v;
                for dx in 0..crop_w {
                    let u = (dx as f32 + 0.5) * inv_w;
                    let sx = left_x + (right_x - left_x) * u;
                    let sy = left_y + (right_y - left_y) * u;
                    let px = self.sample_bilinear_replicate(sx, sy);
                    let o = ((dy as usize) * (crop_w as usize) + (dx as usize)) * 3;
                    out[o..o + 3].copy_from_slice(&px);
                }
            }
            Self {
                width: crop_w,
                height: crop_h,
                data: out,
            }
        };

        if (cropped.height as f32) / (cropped.width as f32) >= 1.5 {
            cropped.rot90_ccw()
        } else {
            cropped
        }
    }
}

/// Detect black/fade-in loading frames so reward retries skip without burning misses.
/// Matches `collector/auto.py:is_dark_frame` (64x36 luma average < threshold, default 18.0).
pub fn is_dark_frame(image: &RgbImage, threshold: f64) -> bool {
    if image.width == 0 || image.height == 0 || image.data.is_empty() {
        return true;
    }
    let thumb = image.resize_bilinear(64, 36);
    let mut sum = 0.0_f64;
    let count = (thumb.width as usize) * (thumb.height as usize);
    if count == 0 {
        return true;
    }
    for px in thumb.data.chunks_exact(3) {
        // ITU-R BT.601 luma (same weights as Pillow `Image.convert('L')`: 0.299 R + 0.587 G + 0.114 B)
        let luma = 0.299 * (px[0] as f64) + 0.587 * (px[1] as f64) + 0.114 * (px[2] as f64);
        sum += luma;
    }
    (sum / count as f64) < threshold
}
