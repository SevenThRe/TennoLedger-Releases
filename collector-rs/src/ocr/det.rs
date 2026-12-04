//! Pure-Rust PP-OCRv4 DBNet text detection preprocessing & post-processing.
//! Implements probability map thresholding, 2x2 dilation, 8-connected components,
//! Andrew's monotone chain convex hull, rotating-calipers minAreaRect,
//! oriented-box score evaluation, analytical unclip expansion, and box sorting.

use crate::image_ops::RgbImage;
use ort::session::Session;
use ort::value::TensorRef;
use std::collections::VecDeque;

pub struct DetConfig {
    pub limit_side_len: u32,
    pub max_side_len: u32,
    pub min_side_len: u32,
    pub min_height: u32,
    pub width_height_ratio: f32,
    pub thresh: f32,
    pub box_thresh: f32,
    pub unclip_ratio: f32,
    pub max_candidates: usize,
    pub use_dilation: bool,
}

impl Default for DetConfig {
    fn default() -> Self {
        Self {
            limit_side_len: 960,
            max_side_len: 2000,
            min_side_len: 30,
            min_height: 30,
            width_height_ratio: 8.0,
            thresh: 0.3,
            box_thresh: 0.5,
            unclip_ratio: 1.6,
            max_candidates: 1000,
            use_dilation: true,
        }
    }
}

pub struct PreparedDetImage {
    pub work_img: RgbImage,
    pub ratio_w: f32,
    pub ratio_h: f32,
    pub pad_top: u32,
}

/// Apply RapidOCR-compatible max/min side normalization and letterbox padding for ultra-wide strips.
pub fn prepare_det_image(img: &RgbImage, cfg: &DetConfig) -> PreparedDetImage {
    let mut cur = img.clone();
    let mut ratio_w = 1.0_f32;
    let mut ratio_h = 1.0_f32;

    let max_val = cur.width.max(cur.height);
    if max_val > cfg.max_side_len {
        let ratio = cfg.max_side_len as f32 / max_val as f32;
        let rw = (((cur.width as f32 * ratio) / 32.0).round() as u32 * 32).max(32);
        let rh = (((cur.height as f32 * ratio) / 32.0).round() as u32 * 32).max(32);
        ratio_w = cur.width as f32 / rw as f32;
        ratio_h = cur.height as f32 / rh as f32;
        cur = cur.resize_bilinear(rw, rh);
    }

    let min_val = cur.width.min(cur.height);
    if min_val < cfg.min_side_len && min_val > 0 {
        let ratio = cfg.min_side_len as f32 / min_val as f32;
        let rw = (((cur.width as f32 * ratio) / 32.0).round() as u32 * 32).max(32);
        let rh = (((cur.height as f32 * ratio) / 32.0).round() as u32 * 32).max(32);
        ratio_w *= cur.width as f32 / rw as f32;
        ratio_h *= cur.height as f32 / rh as f32;
        cur = cur.resize_bilinear(rw, rh);
    }

    let use_limit_ratio =
        cfg.width_height_ratio > 0.0 && (cur.width as f32 / cur.height.max(1) as f32) > cfg.width_height_ratio;
    let pad_top = if cur.height <= cfg.min_height || use_limit_ratio {
        let new_h = ((cur.width as f32 / cfg.width_height_ratio) as u32).max(cfg.min_height) * 2;
        new_h.abs_diff(cur.height) / 2
    } else {
        0
    };

    if pad_top > 0 {
        cur = cur.pad_black(pad_top, pad_top, 0, 0);
    }

    PreparedDetImage {
        work_img: cur,
        ratio_w,
        ratio_h,
        pad_top,
    }
}

/// Resize to multiples of 32 and convert RGB image to NCHW BGR normalized `[-1.0, 1.0]`.
fn det_preprocess_tensor(img: &RgbImage, limit_side_len: u32) -> (Vec<f32>, usize, usize) {
    let h = img.height;
    let w = img.width;
    let max_side = h.max(w);
    let ratio = if max_side > limit_side_len {
        limit_side_len as f32 / max_side as f32
    } else {
        1.0
    };
    let resize_h = (((h as f32 * ratio) / 32.0).round() as u32 * 32).max(32);
    let resize_w = (((w as f32 * ratio) / 32.0).round() as u32 * 32).max(32);

    let resized = img.resize_bilinear(resize_w, resize_h);
    let rh = resize_h as usize;
    let rw = resize_w as usize;
    let plane = rh * rw;
    let mut tensor = vec![0.0_f32; 3 * plane];
    let inv_half = 1.0_f32 / 127.5;

    // RapidOCR / PaddleOCR expects BGR channel order with mean=0.5, std=0.5 => px / 127.5 - 1.0
    for i in 0..plane {
        let r = resized.data[i * 3] as f32;
        let g = resized.data[i * 3 + 1] as f32;
        let b = resized.data[i * 3 + 2] as f32;
        tensor[i] = b * inv_half - 1.0;
        tensor[plane + i] = g * inv_half - 1.0;
        tensor[2 * plane + i] = r * inv_half - 1.0;
    }

    (tensor, rh, rw)
}

fn parse_det_output_dims(
    out_shape: &[i64],
    slice_len: usize,
) -> Result<(usize, usize, usize), String> {
    if out_shape.len() < 4 {
        return Err(format!("unexpected det output shape: {out_shape:?}"));
    }
    let batch = usize::try_from(out_shape[0])
        .map_err(|_| format!("invalid det output batch: {}", out_shape[0]))?;
    let channels = usize::try_from(out_shape[1])
        .map_err(|_| format!("invalid det output channels: {}", out_shape[1]))?;
    let map_h = usize::try_from(out_shape[2])
        .map_err(|_| format!("invalid det output height: {}", out_shape[2]))?;
    let map_w = usize::try_from(out_shape[3])
        .map_err(|_| format!("invalid det output width: {}", out_shape[3]))?;
    if batch == 0 || channels == 0 || map_h == 0 || map_w == 0 {
        return Err(format!(
            "empty det output dimensions: {batch}x{channels}x{map_h}x{map_w}"
        ));
    }
    let total = map_h
        .checked_mul(map_w)
        .ok_or_else(|| format!("det output dimensions overflow: {map_h}x{map_w}"))?;
    if slice_len < total {
        return Err("det output shorter than H*W".into());
    }
    Ok((map_w, map_h, total))
}

/// Run DBNet inference and return sorted 4-point boxes in `work_img` coordinates.
pub fn detect_boxes(
    session: &mut Session,
    work_img: &RgbImage,
    cfg: &DetConfig,
) -> Result<Vec<[[f32; 2]; 4]>, String> {
    if work_img.width == 0 || work_img.height == 0 {
        return Ok(Vec::new());
    }

    let (tensor_data, rh, rw) = det_preprocess_tensor(work_img, cfg.limit_side_len);
    let shape = [1usize, 3, rh, rw];
    let input = TensorRef::from_array_view((shape, tensor_data.as_slice()))
        .map_err(|e| format!("det tensor: {e}"))?;

    let outputs = session
        .run(ort::inputs![input])
        .map_err(|e| format!("det run: {e}"))?;
    let (out_shape, pred_slice) = outputs[0]
        .try_extract_tensor::<f32>()
        .map_err(|e| format!("det extract: {e}"))?;

    let (map_w, map_h, total) = parse_det_output_dims(&out_shape, pred_slice.len())?;
    let pred = &pred_slice[..total];

    let boxes = db_postprocess(
        pred,
        map_w,
        map_h,
        work_img.width,
        work_img.height,
        cfg,
    );
    Ok(sort_boxes(boxes))
}

/// Map boxes from `work_img` space back to original raw image coordinates.
pub fn map_boxes_to_origin(
    boxes: &[[[f32; 2]; 4]],
    prep: &PreparedDetImage,
    raw_w: u32,
    raw_h: u32,
) -> Vec<[[f32; 2]; 4]> {
    let max_x = raw_w as f32;
    let max_y = raw_h as f32;
    boxes
        .iter()
        .map(|b| {
            let mut out = [[0.0_f32; 2]; 4];
            for i in 0..4 {
                let x = (b[i][0] * prep.ratio_w).clamp(0.0, max_x);
                let y = ((b[i][1] - prep.pad_top as f32) * prep.ratio_h).clamp(0.0, max_y);
                out[i] = [x, y];
            }
            out
        })
        .collect()
}

fn dilate_2x2(mask: &[u8], w: usize, h: usize) -> Vec<u8> {
    let mut out = vec![0u8; w * h];
    for y in 0..h {
        let y0 = y.saturating_sub(1);
        for x in 0..w {
            let x0 = x.saturating_sub(1);
            let v = mask[y * w + x]
                | mask[y * w + x0]
                | mask[y0 * w + x]
                | mask[y0 * w + x0];
            out[y * w + x] = v;
        }
    }
    out
}

#[derive(Clone, Copy)]
struct MinAreaRect {
    cx: f32,
    cy: f32,
    ux: f32,
    uy: f32,
    vx: f32,
    vy: f32,
    rw: f32,
    rh: f32,
}

impl MinAreaRect {
    fn corners(&self) -> [[f32; 2]; 4] {
        let hw = self.rw * 0.5;
        let hh = self.rh * 0.5;
        let pts = [
            [
                self.cx - self.ux * hw - self.vx * hh,
                self.cy - self.uy * hw - self.vy * hh,
            ],
            [
                self.cx + self.ux * hw - self.vx * hh,
                self.cy + self.uy * hw - self.vy * hh,
            ],
            [
                self.cx + self.ux * hw + self.vx * hh,
                self.cy + self.uy * hw + self.vy * hh,
            ],
            [
                self.cx - self.ux * hw + self.vx * hh,
                self.cy - self.uy * hw + self.vy * hh,
            ],
        ];
        order_points_clockwise(pts)
    }

    fn unclip(&self, ratio: f32) -> Self {
        let area = self.rw * self.rh;
        let perimeter = 2.0 * (self.rw + self.rh);
        let distance = if perimeter > 1e-6 {
            area * ratio / perimeter
        } else {
            0.0
        };
        Self {
            rw: self.rw + 2.0 * distance,
            rh: self.rh + 2.0 * distance,
            ..*self
        }
    }

    fn sside(&self) -> f32 {
        self.rw.min(self.rh)
    }
}

fn cross(o: [f32; 2], a: [f32; 2], b: [f32; 2]) -> f32 {
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
}

/// Andrew's monotone chain 2D convex hull (`O(N log N)`).
fn convex_hull(mut pts: Vec<[f32; 2]>) -> Vec<[f32; 2]> {
    if pts.len() <= 2 {
        return pts;
    }
    pts.sort_by(|a, b| {
        a[0].partial_cmp(&b[0])
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a[1].partial_cmp(&b[1]).unwrap_or(std::cmp::Ordering::Equal))
    });
    pts.dedup();
    if pts.len() <= 2 {
        return pts;
    }

    let mut lower: Vec<[f32; 2]> = Vec::new();
    for &p in &pts {
        while lower.len() >= 2 && cross(lower[lower.len() - 2], lower[lower.len() - 1], p) <= 0.0 {
            lower.pop();
        }
        lower.push(p);
    }

    let mut upper: Vec<[f32; 2]> = Vec::new();
    for &p in pts.iter().rev() {
        while upper.len() >= 2 && cross(upper[upper.len() - 2], upper[upper.len() - 1], p) <= 0.0 {
            upper.pop();
        }
        upper.push(p);
    }

    lower.pop();
    upper.pop();
    lower.extend(upper);
    lower
}

/// Exact minimum-area enclosing rectangle over a convex hull.
fn min_area_rect(hull: &[[f32; 2]]) -> Option<MinAreaRect> {
    if hull.is_empty() {
        return None;
    }
    if hull.len() == 1 {
        return Some(MinAreaRect {
            cx: hull[0][0],
            cy: hull[0][1],
            ux: 1.0,
            uy: 0.0,
            vx: 0.0,
            vy: 1.0,
            rw: 0.0,
            rh: 0.0,
        });
    }
    if hull.len() == 2 {
        let dx = hull[1][0] - hull[0][0];
        let dy = hull[1][1] - hull[0][1];
        let len = (dx * dx + dy * dy).sqrt();
        if len < 1e-6 {
            return None;
        }
        let ux = dx / len;
        let uy = dy / len;
        return Some(MinAreaRect {
            cx: (hull[0][0] + hull[1][0]) * 0.5,
            cy: (hull[0][1] + hull[1][1]) * 0.5,
            ux,
            uy,
            vx: -uy,
            vy: ux,
            rw: len,
            rh: 0.0,
        });
    }

    let n = hull.len();
    let mut best_area = f32::INFINITY;
    let mut best: Option<MinAreaRect> = None;

    for i in 0..n {
        let p0 = hull[i];
        let p1 = hull[(i + 1) % n];
        let dx = p1[0] - p0[0];
        let dy = p1[1] - p0[1];
        let len = (dx * dx + dy * dy).sqrt();
        if len < 1e-6 {
            continue;
        }
        let ux = dx / len;
        let uy = dy / len;
        let vx = -uy;
        let vy = ux;

        let mut min_u = f32::INFINITY;
        let mut max_u = f32::NEG_INFINITY;
        let mut min_v = f32::INFINITY;
        let mut max_v = f32::NEG_INFINITY;

        for &p in hull {
            let pu = p[0] * ux + p[1] * uy;
            let pv = p[0] * vx + p[1] * vy;
            if pu < min_u {
                min_u = pu;
            }
            if pu > max_u {
                max_u = pu;
            }
            if pv < min_v {
                min_v = pv;
            }
            if pv > max_v {
                max_v = pv;
            }
        }

        let rw = max_u - min_u;
        let rh = max_v - min_v;
        let area = rw * rh;
        if area < best_area {
            best_area = area;
            let cu = (min_u + max_u) * 0.5;
            let cv = (min_v + max_v) * 0.5;
            let cx = cu * ux + cv * vx;
            let cy = cu * uy + cv * vy;
            best = Some(MinAreaRect {
                cx,
                cy,
                ux,
                uy,
                vx,
                vy,
                rw,
                rh,
            });
        }
    }

    best
}

/// Fast mean probability inside the oriented bounding rectangle `rect`.
fn box_score_obb(pred: &[f32], w: usize, h: usize, rect: &MinAreaRect) -> f32 {
    let Some(total) = w.checked_mul(h) else {
        return 0.0;
    };
    if total == 0 || pred.len() < total {
        return 0.0;
    }
    let corners = rect.corners();
    let xmin = corners
        .iter()
        .map(|p| p[0])
        .fold(f32::INFINITY, f32::min)
        .floor()
        .clamp(0.0, (w - 1) as f32) as usize;
    let xmax = corners
        .iter()
        .map(|p| p[0])
        .fold(f32::NEG_INFINITY, f32::max)
        .ceil()
        .clamp(0.0, (w - 1) as f32) as usize;
    let ymin = corners
        .iter()
        .map(|p| p[1])
        .fold(f32::INFINITY, f32::min)
        .floor()
        .clamp(0.0, (h - 1) as f32) as usize;
    let ymax = corners
        .iter()
        .map(|p| p[1])
        .fold(f32::NEG_INFINITY, f32::max)
        .ceil()
        .clamp(0.0, (h - 1) as f32) as usize;

    let hw = rect.rw * 0.5 + 0.5;
    let hh = rect.rh * 0.5 + 0.5;
    let mut sum = 0.0_f32;
    let mut count = 0usize;

    for y in ymin..=ymax {
        let dy = y as f32 - rect.cy;
        let row_off = y * w;
        for x in xmin..=xmax {
            let dx = x as f32 - rect.cx;
            let pu = (dx * rect.ux + dy * rect.uy).abs();
            let pv = (dx * rect.vx + dy * rect.vy).abs();
            if pu <= hw && pv <= hh {
                sum += pred[row_off + x];
                count += 1;
            }
        }
    }

    if count == 0 {
        0.0
    } else {
        sum / count as f32
    }
}

pub fn order_points_clockwise(pts: [[f32; 2]; 4]) -> [[f32; 2]; 4] {
    let mut sorted = pts;
    sorted.sort_by(|a, b| a[0].partial_cmp(&b[0]).unwrap_or(std::cmp::Ordering::Equal));
    let (tl, bl) = if sorted[1][1] > sorted[0][1] {
        (sorted[0], sorted[1])
    } else {
        (sorted[1], sorted[0])
    };
    let (tr, br) = if sorted[3][1] > sorted[2][1] {
        (sorted[2], sorted[3])
    } else {
        (sorted[3], sorted[2])
    };
    [tl, tr, br, bl]
}

fn db_postprocess(
    pred: &[f32],
    w: usize,
    h: usize,
    dest_w: u32,
    dest_h: u32,
    cfg: &DetConfig,
) -> Vec<[[f32; 2]; 4]> {
    let Some(total) = w.checked_mul(h) else {
        return Vec::new();
    };
    if total == 0 || dest_w == 0 || dest_h == 0 || pred.len() < total {
        return Vec::new();
    }
    let mut mask = vec![0u8; total];
    for i in 0..total {
        if pred[i] > cfg.thresh {
            mask[i] = 1;
        }
    }
    if cfg.use_dilation {
        mask = dilate_2x2(&mask, w, h);
    }

    let mut visited = vec![0u8; total];
    let mut queue: VecDeque<(usize, usize)> = VecDeque::new();
    let mut boxes: Vec<[[f32; 2]; 4]> = Vec::new();
    let min_size = 3.0_f32;
    let scale_x = dest_w as f32 / w as f32;
    let scale_y = dest_h as f32 / h as f32;

    let mut candidates_seen = 0usize;

    for sy in 0..h {
        if candidates_seen >= cfg.max_candidates {
            break;
        }
        for sx in 0..w {
            let idx = sy * w + sx;
            if mask[idx] == 0 || visited[idx] != 0 {
                continue;
            }
            candidates_seen += 1;
            if candidates_seen > cfg.max_candidates {
                break;
            }

            visited[idx] = 1;
            queue.clear();
            queue.push_back((sx, sy));
            let mut boundary: Vec<[f32; 2]> = Vec::new();
            let mut area_pixels = 0usize;

            while let Some((cx, cy)) = queue.pop_front() {
                area_pixels += 1;
                let mut is_border = cx == 0 || cy == 0 || cx + 1 == w || cy + 1 == h;

                // 4-neighbors check for border detection + 8-neighbors flood fill
                let y_lo = cy.saturating_sub(1);
                let y_hi = (cy + 1).min(h - 1);
                let x_lo = cx.saturating_sub(1);
                let x_hi = (cx + 1).min(w - 1);
                for ny in y_lo..=y_hi {
                    for nx in x_lo..=x_hi {
                        if nx == cx && ny == cy {
                            continue;
                        }
                        let nidx = ny * w + nx;
                        if mask[nidx] == 0 {
                            if nx == cx || ny == cy {
                                is_border = true;
                            }
                        } else if visited[nidx] == 0 {
                            visited[nidx] = 1;
                            queue.push_back((nx, ny));
                        }
                    }
                }
                if is_border {
                    boundary.push([cx as f32, cy as f32]);
                }
            }

            if area_pixels < 6 || boundary.len() < 3 {
                continue;
            }

            let hull = convex_hull(boundary);
            let Some(rect) = min_area_rect(&hull) else {
                continue;
            };
            if rect.sside() < min_size {
                continue;
            }

            let score = box_score_obb(pred, w, h, &rect);
            if score < cfg.box_thresh {
                continue;
            }

            let expanded = rect.unclip(cfg.unclip_ratio);
            if expanded.sside() < min_size + 2.0 {
                continue;
            }

            let mut corners = expanded.corners();
            for pt in &mut corners {
                pt[0] = (pt[0] * scale_x).round().clamp(0.0, (dest_w - 1) as f32);
                pt[1] = (pt[1] * scale_y).round().clamp(0.0, (dest_h - 1) as f32);
            }
            corners = order_points_clockwise(corners);

            let rect_w = ((corners[0][0] - corners[1][0]).powi(2)
                + (corners[0][1] - corners[1][1]).powi(2))
            .sqrt();
            let rect_h = ((corners[0][0] - corners[3][0]).powi(2)
                + (corners[0][1] - corners[3][1]).powi(2))
            .sqrt();
            if rect_w <= 3.0 || rect_h <= 3.0 {
                continue;
            }

            boxes.push(corners);
        }
    }

    boxes
}

/// Sort text boxes top-to-bottom, left-to-right (matching RapidOCR `sorted_boxes`).
pub fn sort_boxes(mut boxes: Vec<[[f32; 2]; 4]>) -> Vec<[[f32; 2]; 4]> {
    boxes.sort_by(|a, b| {
        a[0][1]
            .partial_cmp(&b[0][1])
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a[0][0].partial_cmp(&b[0][0]).unwrap_or(std::cmp::Ordering::Equal))
    });
    let n = boxes.len();
    for i in 0..n.saturating_sub(1) {
        let mut j = i as isize;
        while j >= 0 {
            let ju = j as usize;
            if (boxes[ju + 1][0][1] - boxes[ju][0][1]).abs() < 10.0
                && boxes[ju + 1][0][0] < boxes[ju][0][0]
            {
                boxes.swap(ju, ju + 1);
                j -= 1;
            } else {
                break;
            }
        }
    }
    boxes
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_det_output_dims_rejects_zero_negative_and_overflow() {
        assert!(parse_det_output_dims(&[1, 1, 32], 1024).is_err());
        assert!(parse_det_output_dims(&[1, 1, 0, 32], 1024).is_err());
        assert!(parse_det_output_dims(&[1, 1, 32, 0], 1024).is_err());
        assert!(parse_det_output_dims(&[0, 1, 32, 32], 1024).is_err());
        assert!(parse_det_output_dims(&[1, 0, 32, 32], 1024).is_err());
        assert!(parse_det_output_dims(&[1, 1, -1, 32], 1024).is_err());
        assert!(parse_det_output_dims(&[1, 1, 32, -4], 1024).is_err());
        assert!(parse_det_output_dims(&[-1, 1, 32, 32], 1024).is_err());
        assert!(parse_det_output_dims(&[1, 1, i64::MAX, 2], 1024).is_err());
        assert!(parse_det_output_dims(&[1, 1, 32, 32], 1023).is_err());
        assert_eq!(
            parse_det_output_dims(&[1, 1, 32, 64], 2048).unwrap(),
            (64, 32, 2048)
        );
    }

    #[test]
    fn db_postprocess_handles_zero_dimensions_without_underflow() {
        let cfg = DetConfig::default();
        assert!(db_postprocess(&[], 0, 32, 100, 100, &cfg).is_empty());
        assert!(db_postprocess(&[], 32, 0, 100, 100, &cfg).is_empty());
        assert!(db_postprocess(&[1.0; 16], 4, 4, 0, 100, &cfg).is_empty());
        assert!(db_postprocess(&[1.0; 16], 4, 4, 100, 0, &cfg).is_empty());
    }
}
