//! End-to-end PP-OCRv4 accuracy & latency test using real `onnxruntime.dll` and `ch_PP-OCRv4_*.onnx`.

use myframe_collector::aliases::Aliases;
use myframe_collector::image_ops::RgbImage;
use myframe_collector::ocr::{OcrConfig, OcrEngine};
use myframe_collector::scheduler::{reward_cards, reward_screen_visible, MenuScaleSettings};
use std::path::{Path, PathBuf};
use std::time::Instant;

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("collector-rs inside repo root")
        .to_path_buf()
}

#[test]
fn test_real_ppocrv4_chinese_english_reward_accuracy_and_latency() {
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/synthetic_reward.png");
    let catalog_path = repo_root().join("desktop/public/catalog.json");
    assert!(fixture.is_file(), "synthetic_reward.png fixture missing");
    assert!(catalog_path.is_file(), "desktop/public/catalog.json missing");

    let aliases = Aliases::from_file(&catalog_path).expect("load catalog");
    let img = RgbImage::load_file(&fixture).expect("load synthetic_reward.png");
    let settings = MenuScaleSettings {
        mode: "full".into(),
        percent: 100,
    };

    let cfg = OcrConfig::default();
    let mut engine = OcrEngine::new(&cfg).expect("init OcrEngine with real ORT DLL + PP-OCRv4");
    engine.warm_reward_ocr().expect("warm_reward_ocr");

    // Run 3 warm iterations and measure median latency
    let mut durations_ms = Vec::new();
    let mut last_lines = Vec::new();
    for _ in 0..3 {
        let t0 = Instant::now();
        last_lines = engine.reward_ocr(&img, &settings).expect("reward_ocr");
        durations_ms.push(t0.elapsed().as_secs_f64() * 1000.0);
    }
    durations_ms.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let median_ms = durations_ms[1];

    println!("OCR lines ({} detected):", last_lines.len());
    for l in &last_lines {
        println!(
            "  [{:.0},{:.0} {:.0}x{:.0}] conf={:.3} text={:?}",
            l.x, l.y, l.w, l.h, l.confidence, l.text
        );
    }
    println!(
        "reward_ocr timings (ms): {:?} -> median={:.1}ms",
        durations_ms, median_ms
    );

    assert!(
        reward_screen_visible(&last_lines, img.height),
        "Expected '虚空裂缝奖励' title to be recognized in reward_screen_visible"
    );

    let cards = reward_cards(&last_lines, &aliases, img.width, img.height, Some(&settings));
    assert_eq!(cards.len(), 3, "Expected 3 matched reward cards, got {cards:?}");
    assert_eq!(
        cards[0].item_id.as_deref(),
        Some("/Lotus/Types/Recipes/WarframeRecipes/MesaPrimeHelmetBlueprint")
    );
    assert_eq!(
        cards[1].item_id.as_deref(),
        Some("/Lotus/Types/Recipes/Components/FormaBlueprint")
    );
    assert_eq!(
        cards[2].item_id.as_deref(),
        Some("/Lotus/Types/Recipes/WarframeRecipes/MesaPrimeHelmetBlueprint")
    );

    // Enforce <150ms latency target in release builds
    #[cfg(not(debug_assertions))]
    assert!(
        median_ms < 150.0,
        "Expected release reward_ocr latency < 150ms, got {:.1}ms",
        median_ms
    );
}
