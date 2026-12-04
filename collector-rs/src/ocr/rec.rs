//! Pure-Rust PP-OCRv4 SVTR/CRNN text recognition preprocessing & CTC greedy decoding.

use crate::image_ops::RgbImage;
use ort::session::Session;
use ort::value::TensorRef;
use std::path::Path;

pub const REC_IMG_HEIGHT: usize = 48;
pub const REC_IMG_WIDTH: usize = 320;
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
        let raw_w = (REC_IMG_HEIGHT as f32 * max_wh_ratio).ceil() as usize;
        let img_w = ((raw_w.max(64) + 7) / 8) * 8;
        let single_len = 3 * REC_IMG_HEIGHT * img_w;
        let mut batch_buf = vec![0.0_f32; batch_size * single_len];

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

        if out_shape.len() < 3 {
            return Err(format!("unexpected rec output shape: {out_shape:?}"));
        }
        let out_b = out_shape[0] as usize;
        let steps = out_shape[1] as usize;
        let classes = out_shape[2] as usize;
        let stride = steps * classes;

        for (b_idx, &(orig_idx, _)) in chunk.iter().enumerate() {
            if b_idx < out_b && (b_idx + 1) * stride <= logits.len() {
                let decoded = decoder.decode_one(
                    &logits[b_idx * stride..(b_idx + 1) * stride],
                    steps,
                    classes,
                );
                results[orig_idx] = decoded;
            }
        }
    }

    Ok(results)
}
