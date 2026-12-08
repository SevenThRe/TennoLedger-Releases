//! One-click live Warframe client-area capture for Ordis AI multimodal inspection
//! (e.g., Riven rolls, Relic picks, Mod builds). Uses Win32 GDI capture without WGC
//! yellow borders, downscales to <= 1280px, and encodes compact RGB PNG base64.

use base64::Engine;
#[cfg(test)]
use flate2::{write::ZlibEncoder, Compression};
use rusqlite::OptionalExtension;
#[cfg(test)]
use std::io::Write;
use tauri::Manager;

const MAX_CAPTURE_EDGE: u32 = 1440;
const DEFAULT_JPEG_QUALITY: u8 = 82;
const MAX_SOURCE_EDGE: i32 = 8192;
const MIN_CLIENT_WIDTH: i32 = 320;
const MIN_CLIENT_HEIGHT: i32 = 200;
const VISION_CONSENT_SETTINGS_KEY: &str = "ordis_vision_consent";

fn validate_authorized_client_rect(
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
) -> Result<(i32, i32), String> {
    let width = right.saturating_sub(left);
    let height = bottom.saturating_sub(top);
    if width < MIN_CLIENT_WIDTH
        || height < MIN_CLIENT_HEIGHT
        || width > MAX_SOURCE_EDGE
        || height > MAX_SOURCE_EDGE
    {
        return Err(crate::i18n_error::code("WINDOW_CAPTURE_TARGET_UNAVAILABLE"));
    }
    Ok((width, height))
}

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

#[cfg(test)]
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

#[cfg(test)]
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
#[cfg(test)]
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

const JPEG_ZIGZAG: [usize; 64] = [
    0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27,
    20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58,
    59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];

const STD_LUMA_QUANT: [u8; 64] = [
    16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69,
    56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104,
    113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];

const STD_CHROMA_QUANT: [u8; 64] = [
    17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99,
    99, 47, 66, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
    99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
];

const BITS_DC_LUMA: [u8; 16] = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const VAL_DC_LUMA: [u8; 12] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

const BITS_DC_CHROMA: [u8; 16] = [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
const VAL_DC_CHROMA: [u8; 12] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

const BITS_AC_LUMA: [u8; 16] = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
const VAL_AC_LUMA: [u8; 162] = [
    0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61,
    0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52,
    0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25,
    0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45,
    0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64,
    0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83,
    0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99,
    0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6,
    0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3,
    0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8,
    0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
];

const BITS_AC_CHROMA: [u8; 16] = [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77];
const VAL_AC_CHROMA: [u8; 162] = [
    0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61,
    0x71, 0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33,
    0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18,
    0x19, 0x1a, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44,
    0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63,
    0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a,
    0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97,
    0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4,
    0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca,
    0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7,
    0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
];

fn build_huffman_lut(bits: &[u8; 16], vals: &[u8]) -> [(u16, u8); 256] {
    let mut lut = [(0u16, 0u8); 256];
    let mut code: u16 = 0;
    let mut k = 0usize;
    for len in 1..=16u8 {
        let count = bits[(len - 1) as usize] as usize;
        for _ in 0..count {
            if k < vals.len() {
                lut[vals[k] as usize] = (code, len);
                k += 1;
            }
            code = code.wrapping_add(1);
        }
        code <<= 1;
    }
    lut
}

fn scale_quant_table(base: &[u8; 64], quality: u8) -> [u8; 64] {
    let q = u32::from(quality.clamp(1, 100));
    let scale = if q < 50 { 5000 / q } else { 200 - 2 * q };
    let mut out = [1u8; 64];
    for i in 0..64 {
        let v = (u32::from(base[i]) * scale + 50) / 100;
        out[i] = v.clamp(1, 255) as u8;
    }
    out
}

struct JpegBitWriter<'a> {
    out: &'a mut Vec<u8>,
    bit_buf: u32,
    bit_count: u8,
}

impl<'a> JpegBitWriter<'a> {
    fn new(out: &'a mut Vec<u8>) -> Self {
        Self {
            out,
            bit_buf: 0,
            bit_count: 0,
        }
    }

    #[inline]
    fn write_bits(&mut self, bits: u16, len: u8) {
        if len == 0 {
            return;
        }
        let mask = (1u32 << len) - 1;
        self.bit_buf = (self.bit_buf << len) | (u32::from(bits) & mask);
        self.bit_count += len;
        while self.bit_count >= 8 {
            self.bit_count -= 8;
            let byte = ((self.bit_buf >> self.bit_count) & 0xFF) as u8;
            self.out.push(byte);
            if byte == 0xFF {
                self.out.push(0x00);
            }
        }
    }

    fn flush_pad_ones(&mut self) {
        if self.bit_count > 0 {
            let pad = 8 - self.bit_count;
            self.write_bits((1u16 << pad) - 1, pad);
        }
    }
}

fn write_dht_segment(out: &mut Vec<u8>, class_id: u8, bits: &[u8; 16], vals: &[u8]) {
    let seg_len = (2 + 1 + 16 + vals.len()) as u16;
    out.extend_from_slice(&[0xFF, 0xC4]);
    out.extend_from_slice(&seg_len.to_be_bytes());
    out.push(class_id);
    out.extend_from_slice(bits);
    out.extend_from_slice(vals);
}

#[inline]
fn encode_jpeg_block(
    block: &[f32; 64],
    cos_lut: &[[f32; 8]; 8],
    quant_nat: &[u8; 64],
    prev_dc: i32,
    dc_lut: &[(u16, u8); 256],
    ac_lut: &[(u16, u8); 256],
    bw: &mut JpegBitWriter<'_>,
) -> i32 {
    const INV_SQRT2: f32 = std::f32::consts::FRAC_1_SQRT_2;
    let mut temp = [0.0f32; 64];
    for y in 0..8 {
        let row = y * 8;
        for u in 0..8 {
            let alpha_u = if u == 0 { INV_SQRT2 } else { 1.0 };
            let mut sum = 0.0f32;
            for x in 0..8 {
                sum += block[row + x] * cos_lut[u][x];
            }
            temp[row + u] = 0.5 * alpha_u * sum;
        }
    }

    let mut dct = [0.0f32; 64];
    for u in 0..8 {
        for v in 0..8 {
            let alpha_v = if v == 0 { INV_SQRT2 } else { 1.0 };
            let mut sum = 0.0f32;
            for y in 0..8 {
                sum += temp[y * 8 + u] * cos_lut[v][y];
            }
            dct[v * 8 + u] = 0.5 * alpha_v * sum;
        }
    }

    let mut zz = [0i32; 64];
    for i in 0..64 {
        let nat_idx = JPEG_ZIGZAG[i];
        let q = f32::from(quant_nat[nat_idx]);
        zz[i] = (dct[nat_idx] / q).round().clamp(-1023.0, 1023.0) as i32;
    }

    let dc = zz[0];
    let diff = dc - prev_dc;
    let (dc_cat, dc_mag) = if diff == 0 {
        (0u8, 0u16)
    } else {
        let abs_v = diff.unsigned_abs();
        let cat = (32 - abs_v.leading_zeros()) as u8;
        let mag = if diff > 0 {
            diff as u16
        } else {
            ((1i32 << cat) - 1 + diff) as u16
        };
        (cat, mag)
    };
    let (dc_code, dc_len) = dc_lut[dc_cat as usize];
    bw.write_bits(dc_code, dc_len);
    bw.write_bits(dc_mag, dc_cat);

    let mut last_nz = 0usize;
    for i in (1..64).rev() {
        if zz[i] != 0 {
            last_nz = i;
            break;
        }
    }

    if last_nz == 0 {
        let (eob_code, eob_len) = ac_lut[0x00];
        bw.write_bits(eob_code, eob_len);
        return dc;
    }

    let mut zero_run = 0u8;
    for &coef in &zz[1..=last_nz] {
        if coef == 0 {
            zero_run += 1;
        } else {
            while zero_run >= 16 {
                let (zrl_code, zrl_len) = ac_lut[0xF0];
                bw.write_bits(zrl_code, zrl_len);
                zero_run -= 16;
            }
            let abs_v = coef.unsigned_abs();
            let cat = (32 - abs_v.leading_zeros()) as u8;
            let mag = if coef > 0 {
                coef as u16
            } else {
                ((1i32 << cat) - 1 + coef) as u16
            };
            let sym = (zero_run << 4) | cat;
            let (ac_code, ac_len) = ac_lut[sym as usize];
            bw.write_bits(ac_code, ac_len);
            bw.write_bits(mag, cat);
            zero_run = 0;
        }
    }

    if last_nz < 63 {
        let (eob_code, eob_len) = ac_lut[0x00];
        bw.write_bits(eob_code, eob_len);
    }

    dc
}

/// Pure-Rust baseline JFIF 4:4:4 JPEG encoder preserving crisp colored UI text while
/// shrinking 720p-1440p screen captures ~8-10x compared to lossless PNG.
pub fn encode_rgb_jpeg(rgb: &[u8], width: u32, height: u32, quality: u8) -> Result<Vec<u8>, String> {
    let row_bytes = (width as usize).checked_mul(3).ok_or("capture-size-overflow")?;
    let expected = row_bytes
        .checked_mul(height as usize)
        .ok_or("capture-size-overflow")?;
    if width == 0
        || height == 0
        || width > u32::from(u16::MAX)
        || height > u32::from(u16::MAX)
        || rgb.len() != expected
    {
        return Err("capture-buffer-invalid".into());
    }

    let luma_q = scale_quant_table(&STD_LUMA_QUANT, quality);
    let chroma_q = scale_quant_table(&STD_CHROMA_QUANT, quality);
    let dc_luma_lut = build_huffman_lut(&BITS_DC_LUMA, &VAL_DC_LUMA);
    let ac_luma_lut = build_huffman_lut(&BITS_AC_LUMA, &VAL_AC_LUMA);
    let dc_chroma_lut = build_huffman_lut(&BITS_DC_CHROMA, &VAL_DC_CHROMA);
    let ac_chroma_lut = build_huffman_lut(&BITS_AC_CHROMA, &VAL_AC_CHROMA);

    let mut cos_lut = [[0.0f32; 8]; 8];
    for u in 0..8 {
        for x in 0..8 {
            cos_lut[u][x] =
                (((2 * x + 1) as f32 * u as f32 * std::f32::consts::PI) / 16.0).cos();
        }
    }

    let mut out = Vec::with_capacity((expected / 8).max(1024));
    // SOI + APP0 JFIF 1.01
    out.extend_from_slice(&[
        0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, b'J', b'F', b'I', b'F', 0x00, 0x01, 0x01, 0x00, 0x00,
        0x01, 0x00, 0x01, 0x00, 0x00,
    ]);

    // DQT (Luma id 0 & Chroma id 1 in ZigZag order)
    out.extend_from_slice(&[0xFF, 0xDB, 0x00, 0x84]);
    out.push(0x00);
    for &zz_idx in &JPEG_ZIGZAG {
        out.push(luma_q[zz_idx]);
    }
    out.push(0x01);
    for &zz_idx in &JPEG_ZIGZAG {
        out.push(chroma_q[zz_idx]);
    }

    // SOF0 (Baseline DCT, 4:4:4 1x1 sampling)
    out.extend_from_slice(&[0xFF, 0xC0, 0x00, 0x11, 0x08]);
    out.extend_from_slice(&(height as u16).to_be_bytes());
    out.extend_from_slice(&(width as u16).to_be_bytes());
    out.extend_from_slice(&[
        0x03, 0x01, 0x11, 0x00, // Y
        0x02, 0x11, 0x01, // Cb
        0x03, 0x11, 0x01, // Cr
    ]);

    // DHT
    write_dht_segment(&mut out, 0x00, &BITS_DC_LUMA, &VAL_DC_LUMA);
    write_dht_segment(&mut out, 0x10, &BITS_AC_LUMA, &VAL_AC_LUMA);
    write_dht_segment(&mut out, 0x01, &BITS_DC_CHROMA, &VAL_DC_CHROMA);
    write_dht_segment(&mut out, 0x11, &BITS_AC_CHROMA, &VAL_AC_CHROMA);

    // SOS
    out.extend_from_slice(&[
        0xFF, 0xDA, 0x00, 0x0C, 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3F, 0x00,
    ]);

    let mut bw = JpegBitWriter::new(&mut out);
    let mut prev_dc_y = 0i32;
    let mut prev_dc_cb = 0i32;
    let mut prev_dc_cr = 0i32;
    let mut y_block = [0.0f32; 64];
    let mut cb_block = [0.0f32; 64];
    let mut cr_block = [0.0f32; 64];

    let w_usize = width as usize;
    let h_usize = height as usize;

    let mut by = 0usize;
    while by < h_usize {
        let mut bx = 0usize;
        while bx < w_usize {
            for ly in 0..8 {
                let py = (by + ly).min(h_usize - 1);
                let row_off = py * row_bytes;
                for lx in 0..8 {
                    let px = (bx + lx).min(w_usize - 1);
                    let p_off = row_off + px * 3;
                    let r = f32::from(rgb[p_off]);
                    let g = f32::from(rgb[p_off + 1]);
                    let b = f32::from(rgb[p_off + 2]);
                    let b_idx = ly * 8 + lx;
                    y_block[b_idx] = 0.299 * r + 0.587 * g + 0.114 * b - 128.0;
                    cb_block[b_idx] = -0.168736 * r - 0.331264 * g + 0.5 * b;
                    cr_block[b_idx] = 0.5 * r - 0.418688 * g - 0.081312 * b;
                }
            }
            prev_dc_y = encode_jpeg_block(
                &y_block,
                &cos_lut,
                &luma_q,
                prev_dc_y,
                &dc_luma_lut,
                &ac_luma_lut,
                &mut bw,
            );
            prev_dc_cb = encode_jpeg_block(
                &cb_block,
                &cos_lut,
                &chroma_q,
                prev_dc_cb,
                &dc_chroma_lut,
                &ac_chroma_lut,
                &mut bw,
            );
            prev_dc_cr = encode_jpeg_block(
                &cr_block,
                &cos_lut,
                &chroma_q,
                prev_dc_cr,
                &dc_chroma_lut,
                &ac_chroma_lut,
                &mut bw,
            );
            bx += 8;
        }
        by += 8;
    }

    bw.flush_pad_ones();
    drop(bw);
    out.extend_from_slice(&[0xFF, 0xD9]);
    Ok(out)
}

/// Compute a 64-bit horizontal gradient perceptual hash (`dHash`) formatted as 16-char lowercase hex.
pub fn compute_rgb_dhash_hex(rgb: &[u8], width: u32, height: u32) -> String {
    if width == 0 || height == 0 || rgb.len() < (width as usize) * (height as usize) * 3 {
        return "0000000000000000".into();
    }
    let mut grid = [[0.0f32; 9]; 8];
    let w_f = width as f32;
    let h_f = height as f32;
    for gy in 0..8 {
        let sy = (((gy as f32 + 0.5) * h_f / 8.0).floor() as u32).min(height - 1) as usize;
        for gx in 0..9 {
            let sx = (((gx as f32 + 0.5) * w_f / 9.0).floor() as u32).min(width - 1) as usize;
            let idx = (sy * (width as usize) + sx) * 3;
            grid[gy][gx] = 0.299 * f32::from(rgb[idx])
                + 0.587 * f32::from(rgb[idx + 1])
                + 0.114 * f32::from(rgb[idx + 2]);
        }
    }
    let mut bits = 0u64;
    for gy in 0..8 {
        for gx in 0..8 {
            bits <<= 1;
            if grid[gy][gx] > grid[gy][gx + 1] {
                bits |= 1;
            }
        }
    }
    format!("{bits:016x}")
}

#[cfg(test)]
pub fn hamming_distance_dhash(a_hex: &str, b_hex: &str) -> u32 {
    let Ok(a) = u64::from_str_radix(a_hex.trim(), 16) else {
        return 64;
    };
    let Ok(b) = u64::from_str_radix(b_hex.trim(), 16) else {
        return 64;
    };
    (a ^ b).count_ones()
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
    let (width, height) = validate_authorized_client_rect(rect.left, rect.top, rect.right, rect.bottom)?;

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

pub(crate) fn is_vision_consent_enabled(app: &tauri::AppHandle) -> bool {
    let state = app.state::<crate::AppState>();
    let Ok(db) = state.0.lock() else {
        return false;
    };
    read_persisted_vision_consent(&db.db) != VisionConsentLevel::Off
}

pub(crate) fn capture_warframe_client_bgra_authorized(
    app: &tauri::AppHandle,
) -> Result<(Vec<u8>, u32, u32), String> {
    if !is_vision_consent_enabled(app) {
        return Err(crate::i18n_error::code("WINDOW_CAPTURE_SCOPE_DENIED"));
    }
    capture_warframe_client_bgra()
}

#[tauri::command]
pub async fn capture_warframe_window_image(
    app: tauri::AppHandle,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("capture_warframe_window_image");
        let persisted = {
            let state = app.state::<crate::AppState>();
            let db = state
                .0
                .lock()
                .map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
            read_persisted_vision_consent(&db.db)
        };
        if persisted == VisionConsentLevel::Off {
            return Err(crate::i18n_error::code("WINDOW_CAPTURE_SCOPE_DENIED"));
        }
        let (bgra, src_w, src_h) = capture_warframe_client_bgra()?;
        let (dst_w, dst_h) = fit_dimensions(src_w, src_h, MAX_CAPTURE_EDGE);
        let rgb = downscale_bgra_to_rgb(&bgra, src_w, src_h, dst_w, dst_h);
        let image_hash = compute_rgb_dhash_hex(&rgb, dst_w, dst_h);
        let jpeg = encode_rgb_jpeg(&rgb, dst_w, dst_h, DEFAULT_JPEG_QUALITY)?;
        let data_base64 = base64::engine::general_purpose::STANDARD.encode(&jpeg);
        Ok(serde_json::json!({
            "ok": true,
            "mime": "image/jpeg",
            "dataBase64": data_base64,
            "width": dst_w,
            "height": dst_h,
            "imageHash": image_hash,
        }))
    })
    .await
    .map_err(|_| crate::i18n_error::code("WARFRAME_CAPTURE_TASK_FAILED"))?
}

#[tauri::command]
pub async fn get_vision_consent(app: tauri::AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<crate::AppState>();
        let db = state
            .0
            .lock()
            .map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
        Ok(read_persisted_vision_consent(&db.db).as_str().to_string())
    })
    .await
    .map_err(|_| crate::i18n_error::code("VISION_CONSENT_TASK_FAILED"))?
}

#[tauri::command]
pub async fn set_vision_consent(
    consent: String,
    app: tauri::AppHandle,
) -> Result<String, String> {
    let level = VisionConsentLevel::parse(&consent)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<crate::AppState>();
        let db = state
            .0
            .lock()
            .map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
        write_persisted_vision_consent(&db.db, level)?;
        Ok(level.as_str().to_string())
    })
    .await
    .map_err(|_| crate::i18n_error::code("VISION_CONSENT_TASK_FAILED"))?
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
        let image_hash = compute_rgb_dhash_hex(&rgb, dst_w, dst_h);
        let jpeg = encode_rgb_jpeg(&rgb, dst_w, dst_h, DEFAULT_JPEG_QUALITY)?;
        let data_base64 = base64::engine::general_purpose::STANDARD.encode(&jpeg);
        let data_url = format!("data:image/jpeg;base64,{data_base64}");
        Ok(serde_json::json!({
            "ok": true,
            "mimeType": "image/jpeg",
            "dataUrl": data_url,
            "width": dst_w,
            "height": dst_h,
            "imageHash": image_hash,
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

    #[test]
    fn pure_rust_jpeg_encoder_and_perceptual_dhash_compress_ui_gradient_cleanly() {
        let width = 320u32;
        let height = 180u32;
        let mut rgb = Vec::with_capacity((width * height * 3) as usize);
        for y in 0..height {
            for x in 0..width {
                let r = ((x * 255) / width) as u8;
                let g = ((y * 200) / height) as u8;
                let b = (((x + y) * 127) / (width + height)) as u8;
                rgb.extend_from_slice(&[r, g, b]);
            }
        }
        let jpeg = encode_rgb_jpeg(&rgb, width, height, 82).unwrap();
        // Valid SOI (FF D8), APP0 JFIF (FF E0), and EOI (FF D9)
        assert_eq!(&jpeg[0..2], &[0xFF, 0xD8]);
        assert_eq!(&jpeg[2..4], &[0xFF, 0xE0]);
        assert_eq!(&jpeg[6..11], b"JFIF\0");
        assert_eq!(&jpeg[jpeg.len() - 2..], &[0xFF, 0xD9]);
        // Significantly smaller than raw RGB (172,800 bytes)
        assert!(
            jpeg.len() < rgb.len() / 6,
            "expected >6x compression, got {} vs {}",
            jpeg.len(),
            rgb.len()
        );

        let h1 = compute_rgb_dhash_hex(&rgb, width, height);
        assert_eq!(h1.len(), 16);
        assert_eq!(hamming_distance_dhash(&h1, &h1), 0);

        // Inverted horizontal gradient must differ strongly
        let mut inverted = rgb.clone();
        for px in inverted.chunks_exact_mut(3) {
            px[0] = 255 - px[0];
            px[1] = 255 - px[1];
            px[2] = 255 - px[2];
        }
        let h2 = compute_rgb_dhash_hex(&inverted, width, height);
        assert!(hamming_distance_dhash(&h1, &h2) >= 32);
    }

    #[test]
    fn active_foreground_client_bounds_rejects_tiny_inverted_or_oversized_rects() {
        assert_eq!(validate_authorized_client_rect(0, 0, 1920, 1080).unwrap(), (1920, 1080));
        assert_eq!(
            validate_authorized_client_rect(100, 50, 100 + MIN_CLIENT_WIDTH, 50 + MIN_CLIENT_HEIGHT)
                .unwrap(),
            (MIN_CLIENT_WIDTH, MIN_CLIENT_HEIGHT)
        );
        for (l, t, r, b) in [
            (0, 0, MIN_CLIENT_WIDTH - 1, 400),
            (0, 0, 600, MIN_CLIENT_HEIGHT - 1),
            (500, 100, 100, 600),
            (0, 0, MAX_SOURCE_EDGE + 1, 1080),
            (0, 0, 1920, MAX_SOURCE_EDGE + 1),
        ] {
            assert_eq!(
                validate_authorized_client_rect(l, t, r, b).unwrap_err(),
                crate::i18n_error::code("WINDOW_CAPTURE_TARGET_UNAVAILABLE")
            );
        }
    }
}
