//! Dynamic ONNX Runtime + PP-OCRv4 engine and TennoLedger ROI OCR pipelines.

pub mod det;
pub mod rec;

use crate::aliases::Aliases;
use crate::image_ops::RgbImage;
use crate::ocr::det::{detect_boxes, map_boxes_to_origin, prepare_det_image, DetConfig};
use crate::ocr::rec::{recognize_crops, CtcDecoder};
use crate::scheduler::{
    alternate_reward_scale, crop_riven_region_rect, lines_from_ocr, reward_cards,
    reward_scale_bounds, selection_title_crop_rect, MenuScaleSettings, OcrLine, RewardCard,
};
use ort::environment::Environment;
use ort::session::builder::GraphOptimizationLevel;
use ort::session::Session;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

pub const DET_MODEL_NAME: &str = "ch_PP-OCRv4_det_infer.onnx";
pub const REC_MODEL_NAME: &str = "ch_PP-OCRv4_rec_infer.onnx";
pub const KEYS_FILE_NAME: &str = "ppocr_keys_v1.txt";
pub const ORT_DLL_NAME: &str = "onnxruntime.dll";

#[derive(Debug, Clone)]
pub struct OcrConfig {
    pub ort_dll: Option<PathBuf>,
    pub model_dir: Option<PathBuf>,
    pub intra_threads: usize,
    pub inter_threads: usize,
    pub use_directml: bool,
    pub text_score: f32,
}

impl Default for OcrConfig {
    fn default() -> Self {
        Self {
            ort_dll: None,
            model_dir: None,
            intra_threads: 3,
            inter_threads: 1,
            use_directml: false,
            text_score: 0.5,
        }
    }
}

static ORT_ENV: OnceLock<Result<Environment, String>> = OnceLock::new();

fn candidate_search_dirs(explicit: Option<&Path>) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(p) = explicit {
        if p.is_file() {
            if let Some(parent) = p.parent() {
                dirs.push(parent.to_path_buf());
            }
        } else {
            dirs.push(p.to_path_buf());
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            dirs.push(exe_dir.to_path_buf());
            dirs.push(exe_dir.join("collector"));
            dirs.push(exe_dir.join("models"));
            dirs.push(exe_dir.join("assets"));
            // Walk up to workspace root for `cargo test` / `target/release`
            for anc in exe_dir.ancestors().take(5) {
                dirs.push(anc.join("collector-rs").join("assets"));
                dirs.push(
                    anc.join(".venv")
                        .join("Lib")
                        .join("site-packages")
                        .join("rapidocr_onnxruntime")
                        .join("models"),
                );
                dirs.push(
                    anc.join(".venv")
                        .join("Lib")
                        .join("site-packages")
                        .join("onnxruntime")
                        .join("capi"),
                );
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        dirs.push(cwd.clone());
        dirs.push(cwd.join("collector"));
        dirs.push(cwd.join("assets"));
        dirs.push(cwd.join("collector-rs").join("assets"));
        dirs.push(
            cwd.join(".venv")
                .join("Lib")
                .join("site-packages")
                .join("rapidocr_onnxruntime")
                .join("models"),
        );
        dirs.push(
            cwd.join(".venv")
                .join("Lib")
                .join("site-packages")
                .join("onnxruntime")
                .join("capi"),
        );
        if let Some(parent) = cwd.parent() {
            dirs.push(
                parent
                    .join(".venv")
                    .join("Lib")
                    .join("site-packages")
                    .join("rapidocr_onnxruntime")
                    .join("models"),
            );
            dirs.push(
                parent
                    .join(".venv")
                    .join("Lib")
                    .join("site-packages")
                    .join("onnxruntime")
                    .join("capi"),
            );
        }
    }
    dirs
}

pub fn resolve_ort_dll(explicit: Option<&Path>) -> Result<PathBuf, String> {
    if let Some(p) = explicit {
        if p.is_file() {
            return Ok(p.to_path_buf());
        }
        let joined = p.join(ORT_DLL_NAME);
        if joined.is_file() {
            return Ok(joined);
        }
    }
    if let Ok(env_path) = std::env::var("ORT_DYLIB_PATH") {
        let p = PathBuf::from(env_path);
        if p.is_file() {
            return Ok(p);
        }
    }
    for dir in candidate_search_dirs(None) {
        let cand = dir.join(ORT_DLL_NAME);
        if cand.is_file() {
            return Ok(cand);
        }
    }
    Err(format!(
        "Could not locate {ORT_DLL_NAME} next to executable, in collector/, or in .venv"
    ))
}

pub fn resolve_asset(explicit_dir: Option<&Path>, filename: &str) -> Result<PathBuf, String> {
    for dir in candidate_search_dirs(explicit_dir) {
        let cand = dir.join(filename);
        if cand.is_file() {
            return Ok(cand);
        }
    }
    Err(format!(
        "Could not locate required OCR asset {filename} next to executable, in --model-dir, or in workspace"
    ))
}

fn get_ort_env(dll_path: &Path) -> Result<&'static Environment, String> {
    let res = ORT_ENV.get_or_init(|| {
        let builder = ort::init_from(dll_path)
            .map_err(|e| format!("failed to load {}: {e}", dll_path.display()))?;
        builder
            .with_name("myframe-collector")
            .build()
            .map_err(|e| format!("failed to build ORT environment: {e}"))
    });
    match res {
        Ok(env) => Ok(env),
        Err(e) => Err(e.clone()),
    }
}

fn build_session(env: &Environment, model_path: &Path, cfg: &OcrConfig) -> Result<Session, String> {
    let intra = cfg.intra_threads.clamp(1, 4);
    let inter = cfg.inter_threads.clamp(1, 2);

    let mut builder = Session::builder(env)
        .map_err(|e| format!("session builder: {e}"))?
        .with_optimization_level(GraphOptimizationLevel::Level3)
        .map_err(|e| format!("opt level: {e}"))?
        .with_intra_threads(intra)
        .map_err(|e| format!("intra threads: {e}"))?
        .with_inter_threads(inter)
        .map_err(|e| format!("inter threads: {e}"))?;

    if cfg.use_directml {
        builder = builder
            .with_execution_providers([
                ort::ep::DirectML::default().build(),
                ort::ep::CPU::default().build(),
            ])
            .map_err(|e| format!("directml ep: {e}"))?;
    } else {
        builder = builder
            .with_execution_providers([ort::ep::CPU::default().build()])
            .map_err(|e| format!("cpu ep: {e}"))?;
    }

    builder
        .commit_from_file(model_path)
        .map_err(|e| format!("load model {}: {e}", model_path.display()))
}

pub struct OcrEngine {
    det_session: Session,
    rec_session: Session,
    decoder: CtcDecoder,
    det_cfg: DetConfig,
    text_score: f32,
}

impl OcrEngine {
    pub fn new(cfg: &OcrConfig) -> Result<Self, String> {
        let dll_path = resolve_ort_dll(cfg.ort_dll.as_deref())?;
        let env = get_ort_env(&dll_path)?;

        let det_path = resolve_asset(cfg.model_dir.as_deref(), DET_MODEL_NAME)?;
        let rec_path = resolve_asset(cfg.model_dir.as_deref(), REC_MODEL_NAME)?;
        let keys_path = resolve_asset(cfg.model_dir.as_deref(), KEYS_FILE_NAME)?;

        let det_session = build_session(env, &det_path, cfg)?;
        let rec_session = build_session(env, &rec_path, cfg)?;
        let decoder = CtcDecoder::from_keys_file(&keys_path)?;

        Ok(Self {
            det_session,
            rec_session,
            decoder,
            det_cfg: DetConfig::default(),
            text_score: cfg.text_score,
        })
    }

    /// Run full DBNet + SVTR/CRNN recognition on an RGB image, returning raw `(quad, text, conf)`.
    pub fn run_raw(&mut self, img: &RgbImage) -> Result<Vec<([[f32; 2]; 4], String, f32)>, String> {
        if img.width == 0 || img.height == 0 {
            return Ok(Vec::new());
        }
        let prep = prepare_det_image(img, &self.det_cfg);
        let work_boxes = detect_boxes(&mut self.det_session, &prep.work_img, &self.det_cfg)?;
        if work_boxes.is_empty() {
            return Ok(Vec::new());
        }

        let crops: Vec<RgbImage> = work_boxes
            .iter()
            .map(|&pts| prep.work_img.perspective_crop(pts))
            .collect();
        let rec_res = recognize_crops(&mut self.rec_session, &self.decoder, &crops)?;
        let orig_boxes = map_boxes_to_origin(&work_boxes, &prep, img.width, img.height);

        let mut out = Vec::with_capacity(orig_boxes.len());
        for (quad, (text, conf)) in orig_boxes.into_iter().zip(rec_res.into_iter()) {
            if conf >= self.text_score && !text.is_empty() {
                out.push((quad, text, conf));
            }
        }
        Ok(out)
    }

    /// Full-frame OCR returning filtered `OcrLine`s (confidence >= 0.85, len <= 180).
    pub fn full_ocr(&mut self, image: &RgbImage) -> Result<Vec<OcrLine>, String> {
        let raw = self.run_raw(image)?;
        Ok(lines_from_ocr(&raw))
    }

    /// Read title + reward strip together, preserving original full-frame coordinates.
    pub fn reward_ocr(
        &mut self,
        image: &RgbImage,
        settings: &MenuScaleSettings,
    ) -> Result<Vec<OcrLine>, String> {
        let (top, bottom) = reward_scale_bounds(image.height, settings)?;
        let h = image.height as f64;
        let band0 = (
            (0.035 * h) as u32,
            ((0.15 * h) as u32).min(image.height),
        );
        let band1 = (
            (top.max(bottom - 0.12) * h) as u32,
            ((bottom + 0.04).min(0.6) * h) as u32,
        );
        let bands = [
            (band0.0.min(image.height), band0.1.min(image.height).max(band0.0.min(image.height))),
            (band1.0.min(image.height), band1.1.min(image.height).max(band1.0.min(image.height))),
        ];
        let total_h: u32 = bands.iter().map(|&(a, b)| b.saturating_sub(a)).sum();
        if total_h == 0 {
            return Ok(Vec::new());
        }

        let mut canvas = RgbImage::new_black(image.width, total_h);
        let mut offset = 0u32;
        let mut mapping: Vec<(u32, u32, u32)> = Vec::with_capacity(2);
        for &(a, b) in &bands {
            if b > a {
                let strip = image.crop(0, a, image.width, b);
                canvas.paste(&strip, 0, offset);
                mapping.push((offset, offset + (b - a), a));
                offset += b - a;
            }
        }

        let raw = self.run_raw(&canvas)?;
        let mut lines = lines_from_ocr(&raw);
        for line in &mut lines {
            for &(a, b, original) in &mapping {
                if line.y >= a as f64 && line.y < b as f64 {
                    line.y += original as f64 - a as f64;
                    break;
                }
            }
        }
        Ok(lines)
    }

    /// Run reward OCR with one alternate-scale fallback when 0 cards match on a live frame.
    pub fn recognize_reward_frame(
        &mut self,
        image: &RgbImage,
        aliases: &Aliases,
        settings: &MenuScaleSettings,
    ) -> Result<(Vec<OcrLine>, Vec<RewardCard>, MenuScaleSettings), String> {
        let lines = self.reward_ocr(image, settings)?;
        let cards = reward_cards(&lines, aliases, image.width, image.height, Some(settings));
        if !cards.is_empty() {
            return Ok((lines, cards, settings.clone()));
        }
        let alt = alternate_reward_scale(settings);
        let alt_lines = self.reward_ocr(image, &alt)?;
        let alt_cards = reward_cards(&alt_lines, aliases, image.width, image.height, Some(&alt));
        if !alt_cards.is_empty() {
            return Ok((alt_lines, alt_cards, alt));
        }
        Ok((lines, cards, settings.clone()))
    }

    /// Read only the top-left relic selection title ROI inside the HUD viewport, mapping coords back.
    pub fn selection_title_ocr(&mut self, image: &RgbImage) -> Result<Vec<OcrLine>, String> {
        let (x0, y0, x1, y1) = selection_title_crop_rect(image.width, image.height);
        let crop = image.crop(x0, y0, x1, y1);
        let raw = self.run_raw(&crop)?;
        let mut lines = lines_from_ocr(&raw);
        if x0 > 0 || y0 > 0 {
            for line in &mut lines {
                line.x += x0 as f64;
                line.y += y0 as f64;
            }
        }
        Ok(lines)
    }

    /// Run OCR on a pre-cropped selection ROI captured directly at `(offset_x, offset_y)`.
    pub fn selection_title_ocr_precrop(
        &mut self,
        crop: &RgbImage,
        offset_x: u32,
        offset_y: u32,
    ) -> Result<Vec<OcrLine>, String> {
        let raw = self.run_raw(crop)?;
        let mut lines = lines_from_ocr(&raw);
        if offset_x > 0 || offset_y > 0 {
            for line in &mut lines {
                line.x += offset_x as f64;
                line.y += offset_y as f64;
            }
        }
        Ok(lines)
    }

    /// Run OCR on the bounded Riven ROI and map line coordinates back to full-frame space.
    pub fn riven_ocr(
        &mut self,
        image: &RgbImage,
        mode_hint: Option<&str>,
    ) -> Result<Vec<OcrLine>, String> {
        let (x0, y0, x1, y1) = crop_riven_region_rect(image.width, image.height, mode_hint);
        let raw = if x0 == 0 && y0 == 0 && x1 == image.width && y1 == image.height {
            self.run_raw(image)?
        } else {
            let crop = image.crop(x0, y0, x1, y1);
            self.run_raw(&crop)?
        };
        let mut lines = lines_from_ocr(&raw);
        if x0 > 0 || y0 > 0 {
            for line in &mut lines {
                line.x += x0 as f64;
                line.y += y0 as f64;
            }
        }
        Ok(lines)
    }

    /// Warm up ONNX Runtime lazy allocations & JIT caches at startup before a timed reward screen.
    pub fn warm_reward_ocr(&mut self) -> Result<(), String> {
        // Synthetic 1920x1080 dark frame with high-contrast placeholder bars in title & reward strips
        // so ORT pre-allocates the exact reward_ocr tensor shapes before a timed reward screen.
        let mut img = RgbImage::new_black(1920, 1080);
        let draw_bar = |img: &mut RgbImage, x0: u32, y0: u32, w: u32, h: u32| {
            for y in y0..(y0 + h).min(img.height) {
                for x in x0..(x0 + w).min(img.width) {
                    if ((x / 5) % 2) == 0 {
                        let idx = ((y as usize) * (img.width as usize) + (x as usize)) * 3;
                        img.data[idx] = 235;
                        img.data[idx + 1] = 235;
                        img.data[idx + 2] = 235;
                    }
                }
            }
        };
        draw_bar(&mut img, 80, 72, 260, 40);
        for x in [220, 680, 1140] {
            draw_bar(&mut img, x, 428, 280, 32);
        }
        let _ = self.reward_ocr(&img, &MenuScaleSettings::default())?;
        Ok(())
    }
}
