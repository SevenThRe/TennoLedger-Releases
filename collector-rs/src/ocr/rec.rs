//! Pure-Rust PP-OCRv4 SVTR/CRNN text recognition preprocessing & CTC greedy decoding.

use crate::image_ops::RgbImage;
use ort::session::Session;
use ort::value::TensorRef;
use std::path::Path;

pub const REC_IMG_HEIGHT: usize = 48;
pub const REC_IMG_WIDTH: usize = 320;
pub const REC_MAX_IMG_WIDTH: usize = 2048;
pub const REC_BATCH_NUM: usize = 6;

pub struct CtcDecoder {
    /// Index 0 = "blank", 1..=N = keys from ppocr_keys_v1.txt, N+1 = " "
    chars: Vec<String>,
}

impl CtcDecoder {
    pub fn from_keys_file(path: &Path) -> Result<Self, String> {
        let content = std::fs::read_to_string(path)
            .map_err(|e| format!("failed to read keys file {}: {e}", path.display()))?;
        Ok(Self::from_keys_str(&content))
    }

    pub fn from_keys_str(content: &str) -> Self {
        let mut chars: Vec<String> = Vec::with_capacity(6626);
        chars.push("blank".to_string());
        for line in content.lines() {
            let clean = line.trim_end_matches('\r');
            chars.push(clean.to_string());
        }
        chars.push(" ".to_string());
        Self { chars }
    }

    pub fn vocab_len(&self) -> usize {
        self.chars.len()
    }

    /// Greedy CTC decode for one sequence `[T, C]` (already softmaxed by PP-OCRv4 rec ONNX).
    pub fn decode_one(&self, logits: &[f32], steps: usize, classes: usize) -> (String, f32) {
        let Some(total) = steps.checked_mul(classes) else {
            return (String::new(), 0.0);
        };
        if total == 0 || logits.len() < total {
            return (String::new(), 0.0);
        }
        let mut text = String::new();
        let mut conf_sum = 0.0_f32;
        let mut conf_cnt = 0usize;
        let mut prev_idx: Option<usize> = None;

        for t in 0..steps {
            let row = &logits[t * classes..(t + 1) * classes];
            let mut best_idx = 0usize;
            let mut best_prob = f32::NEG_INFINITY;
            for (c, &p) in row.iter().enumerate() {
                if p > best_prob {
                    best_prob = p;
                    best_idx = c;
                }
            }
            let duplicate = prev_idx == Some(best_idx);
            prev_idx = Some(best_idx);

            if best_idx != 0 && !duplicate {
                if let Some(ch) = self.chars.get(best_idx) {
                    text.push_str(ch);
                    conf_sum += best_prob;
                    conf_cnt += 1;
                }
            }
        }

        let mean_conf = if conf_cnt > 0 {
            conf_sum / conf_cnt as f32
        } else {
            0.0
        };
        (text, mean_conf)
    }
}

/// Resize one text crop to height=48, BGR normalize to `[-1, 1]`, and right-pad with 0.0 to `img_w`.
fn fill_rec_crop(crop: &RgbImage, img_w: usize, dst: &mut [f32]) {
    let h = crop.height.max(1) as f32;
    let w = crop.width.max(1) as f32;
    let ratio = w / h;
    let resized_w = ((REC_IMG_HEIGHT as f32 * ratio).ceil() as usize)
        .max(1)
        .min(img_w);

    let resized = crop.resize_bilinear(resized_w as u32, REC_IMG_HEIGHT as u32);
    let plane = REC_IMG_HEIGHT * img_w;
    let inv_half = 1.0_f32 / 127.5;

    // dst is zero-initialized (padding = 0.0)
    for y in 0..REC_IMG_HEIGHT {
        let dst_row = y * img_w;
        let src_row = y * resized_w * 3;
        for x in 0..resized_w {
            let r = resized.data[src_row + x * 3] as f32;
            let g = resized.data[src_row + x * 3 + 1] as f32;
            let b = resized.data[src_row + x * 3 + 2] as f32;
            let pos = dst_row + x;
            dst[pos] = b * inv_half - 1.0;
            dst[plane + pos] = g * inv_half - 1.0;
            dst[2 * plane + pos] = r * inv_half - 1.0;
        }
    }
}

fn compute_rec_batch_width(max_wh_ratio: f32) -> usize {
    let safe_ratio = if max_wh_ratio.is_finite() {
        max_wh_ratio.max(1.0)
    } else {
        1.0
    };
    let raw_w = (REC_IMG_HEIGHT as f32 * safe_ratio)
        .ceil()
        .min(REC_MAX_IMG_WIDTH as f32) as usize;
    (((raw_w.max(64) + 7) / 8) * 8).min(REC_MAX_IMG_WIDTH)
}

fn parse_rec_output_dims(
    out_shape: &[i64],
    logits_len: usize,
) -> Result<(usize, usize, usize, usize), String> {
    if out_shape.len() < 3 {
        return Err(format!("unexpected rec output shape: {out_shape:?}"));
    }
    let out_b = usize::try_from(out_shape[0])
        .map_err(|_| format!("invalid rec output batch: {}", out_shape[0]))?;
    let steps = usize::try_from(out_shape[1])
        .map_err(|_| format!("invalid rec output steps: {}", out_shape[1]))?;
    let classes = usize::try_from(out_shape[2])
        .map_err(|_| format!("invalid rec output classes: {}", out_shape[2]))?;
    if out_b == 0 || steps == 0 || classes == 0 {
        return Err(format!(
            "empty rec output dimensions: {out_b}x{steps}x{classes}"
        ));
    }
    let stride = steps
        .checked_mul(classes)
        .ok_or_else(|| format!("rec output stride overflow: {steps}x{classes}"))?;
    let total = out_b
        .checked_mul(stride)
        .ok_or_else(|| format!("rec output total overflow: {out_b}x{stride}"))?;
    if logits_len < total {
        return Err("rec output shorter than B*T*C".into());
    }
    Ok((out_b, steps, classes, stride))
}

/// Recognize a list of cropped text images in aspect-ratio-sorted batches of `REC_BATCH_NUM`.
pub fn recognize_crops(
    session: &mut Session,
    decoder: &CtcDecoder,
    crops: &[RgbImage],
) -> Result<Vec<(String, f32)>, String> {
    let n = crops.len();
    if n == 0 {
        return Ok(Vec::new());
    }

    let mut order: Vec<(usize, f32)> = crops
        .iter()
        .enumerate()
        .map(|(i, img)| (i, img.width as f32 / img.height.max(1) as f32))
        .collect();
    order.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));

    let mut results = vec![(String::new(), 0.0_f32); n];

    // Group aspect-ratio-sorted crops into dynamic batches so short CJK strings
    // aren't excessively zero-padded to match a very wide English line.
    let mut batches: Vec<Vec<(usize, f32)>> = Vec::new();
    for item in order {
        let start_new = match batches.last() {
            None => true,
            Some(cur) => {
                cur.len() >= REC_BATCH_NUM
                    || (cur[0].1 > 0.0 && item.1 > cur[0].1 * 1.65)
            }
        };
        if start_new {
            batches.push(vec![item]);
        } else {
            batches.last_mut().unwrap().push(item);
        }
    }

    for chunk in batches {
        let batch_size = chunk.len();
        let max_wh_ratio = chunk.iter().map(|&(_, r)| r).fold(1.0_f32, f32::max);
        let img_w = compute_rec_batch_width(max_wh_ratio);
        let single_len = 3usize
            .checked_mul(REC_IMG_HEIGHT)
            .and_then(|v| v.checked_mul(img_w))
            .ok_or_else(|| "rec tensor size overflow".to_string())?;
        let batch_len = batch_size
            .checked_mul(single_len)
            .ok_or_else(|| "rec batch buffer size overflow".to_string())?;
        let mut batch_buf = vec![0.0_f32; batch_len];

        for (b_idx, &(orig_idx, _)) in chunk.iter().enumerate() {
            let slice = &mut batch_buf[b_idx * single_len..(b_idx + 1) * single_len];
            fill_rec_crop(&crops[orig_idx], img_w, slice);
        }

        let shape = [batch_size, 3, REC_IMG_HEIGHT, img_w];
        let input = TensorRef::from_array_view((shape, batch_buf.as_slice()))
            .map_err(|e| format!("rec tensor: {e}"))?;
        let outputs = session
            .run(ort::inputs![input])
            .map_err(|e| format!("rec run: {e}"))?;
        let (out_shape, logits) = outputs[0]
            .try_extract_tensor::<f32>()
            .map_err(|e| format!("rec extract: {e}"))?;

        let (out_b, steps, classes, stride) = parse_rec_output_dims(&out_shape, logits.len())?;

        for (b_idx, &(orig_idx, _)) in chunk.iter().enumerate() {
            if b_idx < out_b {
                let start = b_idx * stride;
                let decoded = decoder.decode_one(&logits[start..start + stride], steps, classes);
                results[orig_idx] = decoded;
            }
        }
    }

    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compute_rec_batch_width_caps_wide_boxes_and_aligns_to_8() {
        assert_eq!(compute_rec_batch_width(0.25), 64);
        assert_eq!(compute_rec_batch_width(f32::NAN), 64);
        assert_eq!(compute_rec_batch_width(f32::INFINITY), 64);
        assert_eq!(compute_rec_batch_width(5.0), 240);
        assert_eq!(compute_rec_batch_width(2000.0), REC_MAX_IMG_WIDTH);
        assert_eq!(compute_rec_batch_width(1e9), REC_MAX_IMG_WIDTH);
        assert_eq!(compute_rec_batch_width(42.5) % 8, 0);
        assert!(compute_rec_batch_width(42.5) <= REC_MAX_IMG_WIDTH);
    }

    #[test]
    fn parse_rec_output_dims_rejects_zero_negative_and_overflow() {
        assert!(parse_rec_output_dims(&[1, 10], 100).is_err());
        assert!(parse_rec_output_dims(&[0, 10, 64], 640).is_err());
        assert!(parse_rec_output_dims(&[1, 0, 64], 640).is_err());
        assert!(parse_rec_output_dims(&[1, 10, 0], 640).is_err());
        assert!(parse_rec_output_dims(&[-1, 10, 64], 640).is_err());
        assert!(parse_rec_output_dims(&[1, -5, 64], 640).is_err());
        assert!(parse_rec_output_dims(&[1, 10, -2], 640).is_err());
        assert!(parse_rec_output_dims(&[1, i64::MAX, 2], 640).is_err());
        assert!(parse_rec_output_dims(&[2, 10, 64], 1279).is_err());
        assert_eq!(
            parse_rec_output_dims(&[2, 10, 64], 1280).unwrap(),
            (2, 10, 64, 640)
        );
    }
}
