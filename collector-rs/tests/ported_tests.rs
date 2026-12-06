//! Complete Rust port of unit tests from:
//! - collector/test_relic.py
//! - collector/test_trade_chat.py
//! - collector/test_menu_scale.py
//! - collector/test_auto.py
//! - collector/test_riven_capture.py (including synthetic fixture contract & real catalogs)

use myframe_collector::aliases::{Aliases, CatalogItem};
use myframe_collector::image_ops::{is_dark_frame, RgbImage};
use myframe_collector::protocol::{CaptureRecord, ControlInbox, Tail};
use myframe_collector::relic::{
    fuzzy_match_aliases, match_item, normalize, parse_quantity_prefix, sequence_matcher_ratio,
    RelicCatalogItem,
};
use myframe_collector::riven_capture::{
    capture_events, AttributeSource, CaptureCatalog, OcrBlock, WeaponSource,
};
use myframe_collector::scheduler::{
    alternate_reward_scale, crop_riven_region_rect, hud_viewport, inventory_observations,
    parse_menu_scale_value, relic_selection_era, relic_selection_era_with_scale, reward_cards,
    reward_scale_bounds,
    reward_scale_settings, reward_screen_closed, reward_screen_visible, riven_screen_closed,
    selection_title_crop_rect, selection_title_crop_rect_for_scale, Confirmation, ControlOutcome,
    InventoryObservation,
    MenuScaleSettings, OcrLine, OcrScheduler, RelicSelectionSession, RivenCloseState,
    ScheduledAction, SelectionEvent, Signals, RIVEN_REROLL_MARKERS,
};
use myframe_collector::trade_chat::candidates;
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::io::Cursor;
use std::path::{Path, PathBuf};
use tempfile::TempDir;

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("collector-rs inside repo root")
        .to_path_buf()
}

fn line(text: &str, x: f64, y: f64, w: f64, h: f64) -> OcrLine {
    OcrLine {
        text: text.to_string(),
        confidence: 0.99,
        x,
        y,
        w,
        h,
    }
}

fn default_line(text: &str) -> OcrLine {
    line(text, 100.0, 300.0, 100.0, 20.0)
}

fn cat_item(id: &str, name: &str, zh: Option<&str>, recipe_parts: &[&str]) -> CatalogItem {
    let recipe = if recipe_parts.is_empty() {
        None
    } else {
        let parts: Vec<Value> = recipe_parts
            .iter()
            .map(|p| json!({ "itemId": p }))
            .collect();
        Some(json!({ "parts": parts }))
    };
    CatalogItem {
        id: id.to_string(),
        name: Some(name.to_string()),
        zh: zh.map(String::from),
        names: BTreeMap::new(),
        recipe,
    }
}

// ============================================================================
// test_relic.py ports
// ============================================================================

#[test]
fn test_relic_multilingual_stable_id() {
    let mut names = BTreeMap::new();
    names.insert("zh-CN".into(), vec!["测试 Prime 蓝图".into()]);
    names.insert("en".into(), vec!["Test Prime Blueprint".into()]);
    let catalog = vec![RelicCatalogItem {
        id: "test-item".into(),
        names,
    }];
    assert_eq!(
        match_item("测试 PRIME 蓝图", &catalog, 0.85).item_id.as_deref(),
        Some("test-item")
    );
    assert_eq!(
        match_item("Test Prime Blueprint", &catalog, 0.85)
            .item_id
            .as_deref(),
        Some("test-item")
    );
}

#[test]
fn test_relic_ambiguous_and_unknown() {
    let catalog: Vec<RelicCatalogItem> = ["a", "b"]
        .iter()
        .map(|id| {
            let mut names = BTreeMap::new();
            names.insert("en".into(), vec!["same name".into()]);
            RelicCatalogItem {
                id: (*id).into(),
                names,
            }
        })
        .collect();
    assert!(match_item("same name", &catalog, 0.85).item_id.is_none());
    assert!(match_item("", &catalog, 0.85).item_id.is_none());
    assert!(match_item("unrelated", &catalog, 0.85).item_id.is_none());
}

#[test]
fn test_relic_unicode_normalize() {
    assert_eq!(normalize("ＰＲＩＭＥ 蓝图"), "prime蓝图");
}

#[test]
fn test_relic_quantity_prefix_and_match_item() {
    assert_eq!(
        parse_quantity_prefix("2x Forma Blueprint"),
        (2, "Forma Blueprint")
    );
    assert_eq!(parse_quantity_prefix("2 x Forma 蓝图"), (2, "Forma 蓝图"));
    assert_eq!(
        parse_quantity_prefix("2 × Forma Blueprint"),
        (2, "Forma Blueprint")
    );
    assert_eq!(
        parse_quantity_prefix("Forma Blueprint"),
        (1, "Forma Blueprint")
    );

    let mut names = BTreeMap::new();
    names.insert("en".into(), vec!["Forma Blueprint".into()]);
    names.insert("zh-CN".into(), vec!["Forma 蓝图".into()]);
    let catalog = vec![RelicCatalogItem {
        id: "forma".into(),
        names,
    }];
    let matched = match_item("2x Forma Blueprint", &catalog, 0.85);
    assert_eq!(matched.item_id.as_deref(), Some("forma"));
    assert_eq!(matched.quantity, 2);
}

#[test]
fn test_relic_fuzzy_match_aliases_and_sequence_matcher() {
    // Exact Ratcliff/Obershelp checks against Python difflib.SequenceMatcher
    assert!((sequence_matcher_ratio("abxcd", "abcd") - (8.0 / 9.0)).abs() < 1e-12);
    assert!((sequence_matcher_ratio("fangprimeblueprint", "fanqprimeblueprlnt") - (32.0 / 36.0)).abs() < 1e-12);

    let mut alias_map: HashMap<String, BTreeSet<String>> = HashMap::new();
    alias_map.insert(
        "fangprimeblueprint".into(),
        ["fang_bp".to_string()].into_iter().collect(),
    );
    alias_map.insert(
        "fangprimeblade".into(),
        ["fang_blade".to_string()].into_iter().collect(),
    );
    alias_map.insert(
        "fangprimehandle".into(),
        ["fang_handle".to_string()].into_iter().collect(),
    );
    let hit = fuzzy_match_aliases("Fanq Prime Blueprlnt", &alias_map, 0.86, 0.05);
    assert!(hit.is_some());
    let (id, score) = hit.unwrap();
    assert_eq!(id, "fang_bp");
    assert!(score >= 0.86);
    assert!(fuzzy_match_aliases("Completely Unknown Item", &alias_map, 0.86, 0.05).is_none());

    let mut ambiguous: HashMap<String, BTreeSet<String>> = HashMap::new();
    ambiguous.insert(
        "sameprimeblueprint".into(),
        ["a".to_string(), "b".to_string()].into_iter().collect(),
    );
    assert!(fuzzy_match_aliases("Same Prime Blueprlnt", &ambiguous, 0.86, 0.05).is_none());
}

// ============================================================================
// test_trade_chat.py ports
// ============================================================================

#[test]
fn test_trade_chat_bilingual_and_stability() {
    for text in [
        "Hi! I want to buy [Ash Prime Set] for 45 platinum.",
        "我想购买【灰烬 Prime 一套】，45 白金",
    ] {
        let rows = candidates(text);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].platinum, 45);
        assert_eq!(rows[0].status, "pending");
    }
    assert!(candidates("Trade completed 45").is_empty());
    let text = "want to sell [Ash] for 15 platinum";
    assert_eq!(candidates(text), candidates(text));
}

// ============================================================================
// test_menu_scale.py ports
// ============================================================================

#[test]
fn test_menu_scale_reference_geometry_and_validation() {
    assert_eq!(
        reward_scale_bounds(
            1080,
            &MenuScaleSettings {
                mode: "full".into(),
                percent: 100
            }
        )
        .unwrap(),
        (0.2, 0.4625)
    );
    let (top, bottom) = reward_scale_bounds(
        1440,
        &MenuScaleSettings {
            mode: "legacy".into(),
            percent: 100,
        },
    )
    .unwrap();
    assert!((top - 0.315).abs() < 1e-6);
    assert!((bottom - 0.47669).abs() < 1e-6);
    assert_eq!(
        reward_scale_bounds(
            1080,
            &MenuScaleSettings {
                mode: "custom".into(),
                percent: 50
            }
        )
        .unwrap(),
        (0.35, 0.48125)
    );

    for bad in [
        json!({"mode": "custom", "percent": 0}),
        json!({"mode": "custom", "percent": 999}),
        json!({"mode": "custom", "percent": true}),
        json!({"mode": "custom", "percent": "100"}),
    ] {
        assert!(parse_menu_scale_value(&bad).is_err());
    }
}

#[test]
fn test_menu_scale_settings_reloaded_from_file() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("menu-scale.json");
    assert_eq!(
        reward_scale_settings(Some(&path)).unwrap(),
        MenuScaleSettings {
            mode: "full".into(),
            percent: 100
        }
    );
    for percent in [85, 125] {
        std::fs::write(
            &path,
            serde_json::to_string(&json!({"mode": "custom", "percent": percent})).unwrap(),
        )
        .unwrap();
        assert_eq!(reward_scale_settings(Some(&path)).unwrap().percent, percent);
    }
}

// ============================================================================
// test_auto.py ports
// ============================================================================

#[test]
fn test_auto_reward_title_recovers_missed_log() {
    for text in ["虚空裂缝 / 报酬", "虛空裂縫 / 報酬", "VOID FISSURE / REWARDS"] {
        assert!(reward_screen_visible(&[line(text, 100.0, 70.0, 100.0, 20.0)], 1080));
    }
    assert!(!reward_screen_visible(
        &[line("Prime 蓝图", 100.0, 450.0, 100.0, 20.0)],
        1080
    ));
    assert!(!reward_screen_visible(
        &[line("虚空裂缝 / 报酬", 100.0, 800.0, 100.0, 20.0)],
        1080
    ));
}

#[test]
fn test_auto_reward_quantity_prefix_preserves_forma_identity() {
    let aliases = Aliases::new(&[cat_item("forma", "Forma Blueprint", Some("Forma 蓝图"), &[])]);
    for text in ["2 X Forma 蓝图", "2XForma蓝图", "2 × Forma Blueprint"] {
        assert_eq!(aliases.exact(text).as_deref(), Some("forma"));
    }
}

#[test]
fn test_auto_chinese_century_labels_and_session_heartbeat() {
    for (text, era) in [
        ("古世纪", "Lith"),
        ("前世纪", "Meso"),
        ("中世纪", "Neo"),
        ("后世纪", "Axi"),
    ] {
        assert_eq!(
            relic_selection_era(&[line(text, 25.0, 70.0, 120.0, 20.0)], 1000, 1000).as_deref(),
            Some(era)
        );
    }
    let mut session = RelicSelectionSession::new();
    let first = session.observe(Some("Meso"), 0.0).unwrap();
    let first_sid = match first {
        SelectionEvent::Selected {
            era,
            selection_session,
        } => {
            assert_eq!(era, "Meso");
            selection_session
        }
        _ => panic!("expected Selected"),
    };
    assert!(session.observe(Some("Meso"), 3.0).is_none());
    let hb = session.observe(Some("Meso"), 12.0).unwrap();
    match hb {
        SelectionEvent::Selected {
            selection_session, ..
        } => assert_eq!(selection_session, first_sid),
        _ => panic!("expected heartbeat"),
    }
    match session.observe(Some("Axi"), 13.0).unwrap() {
        SelectionEvent::Selected { era, .. } => assert_eq!(era, "Axi"),
        _ => panic!("expected Axi"),
    }
    assert!(session.observe(None, 16.0).is_none());
    assert!(matches!(
        session.observe(None, 19.0),
        Some(SelectionEvent::Ended { .. })
    ));
    match session.observe(Some("Meso"), 22.0).unwrap() {
        SelectionEvent::Selected {
            selection_session, ..
        } => assert_ne!(selection_session, first_sid),
        _ => panic!("expected fresh session"),
    }
}

#[test]
fn test_auto_selection_tier_requires_one_confident_title() {
    assert_eq!(
        relic_selection_era(&[line("古纪 遗物", 25.0, 70.0, 120.0, 20.0)], 1000, 1000).as_deref(),
        Some("Lith")
    );
    assert_eq!(
        relic_selection_era(&[line("AXI RELICS", 25.0, 70.0, 120.0, 20.0)], 1000, 1000)
            .as_deref(),
        Some("Axi")
    );
    assert!(
        relic_selection_era(&[line("Lith L1", 300.0, 400.0, 100.0, 20.0)], 1000, 1000).is_none()
    );
    assert!(relic_selection_era(
        &[
            line("Lith", 20.0, 30.0, 50.0, 20.0),
            line("Axi", 20.0, 70.0, 50.0, 20.0)
        ],
        1000,
        1000
    )
    .is_none());
    let mut low = line("Lith", 20.0, 30.0, 50.0, 20.0);
    low.confidence = 0.6;
    assert!(relic_selection_era(&[low], 1000, 1000).is_none());
}

#[test]
fn test_auto_capture_protocol_binds_results_and_always_closes() {
    use std::cell::RefCell;
    let events: RefCell<Vec<(String, Map<String, Value>)>> = RefCell::new(Vec::new());
    {
        let mut cap = CaptureRecord::start_with(|kind: &str, fields: Map<String, Value>| {
            events.borrow_mut().push((kind.to_string(), fields));
        });
        cap.emit("trade-candidate", Map::new());
        cap.emit("relic", Map::new());
    }
    {
        let _cap2 = CaptureRecord::start_with(|kind: &str, fields: Map<String, Value>| {
            events.borrow_mut().push((kind.to_string(), fields));
        });
    }
    let evs = events.borrow();
    let kinds: Vec<&str> = evs.iter().map(|(k, _)| k.as_str()).collect();
    assert_eq!(
        kinds,
        vec![
            "capture-start",
            "trade-candidate",
            "relic",
            "capture-end",
            "capture-start",
            "capture-end"
        ]
    );
    let first = evs[0].1["captureId"].as_str().unwrap();
    assert!(evs[0].1["startedAt"].as_str().is_some());
    assert!(evs[..4].iter().all(|(_, f)| f["captureId"] == first));
    assert_ne!(first, evs[4].1["captureId"].as_str().unwrap());
    assert_eq!(evs[4].1["captureId"], evs[5].1["captureId"]);
}

#[test]
fn test_auto_tail_skips_history_chunked_bounded_and_rotation() {
    use std::io::Write;
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("EE.log");
    std::fs::write(&path, b"old\n").unwrap();
    let mut tail = Tail::new(&path, false);
    assert!(tail.poll().is_empty());

    std::fs::OpenOptions::new()
        .append(true)
        .open(&path)
        .unwrap()
        .write_all(b"new")
        .unwrap();
    assert!(tail.poll().is_empty());

    std::fs::OpenOptions::new()
        .append(true)
        .open(&path)
        .unwrap()
        .write_all(b" record\n")
        .unwrap();
    assert_eq!(tail.poll(), vec!["new record"]);

    std::fs::write(&path, b"fresh\n").unwrap();
    assert_eq!(tail.poll(), vec!["fresh"]);

    std::fs::rename(&path, dir.path().join("old.log")).unwrap();
    std::fs::write(&path, b"replaced\n").unwrap();
    assert_eq!(tail.poll(), vec!["replaced"]);

    // Oversized line bounded + preserves complete line before oversized pending
    std::fs::write(&path, b"").unwrap();
    let mut tail2 = Tail::new(&path, false);
    assert!(tail2.poll().is_empty());
    let mut buf = b"Got rewards\n".to_vec();
    buf.extend(std::iter::repeat(b'A').take(70000));
    std::fs::OpenOptions::new()
        .append(true)
        .open(&path)
        .unwrap()
        .write_all(&buf)
        .unwrap();
    assert_eq!(tail2.poll(), vec!["Got rewards"]);
    std::fs::OpenOptions::new()
        .append(true)
        .open(&path)
        .unwrap()
        .write_all(b"TAIL\nnext\n")
        .unwrap();
    assert_eq!(tail2.poll(), vec!["next"]);

    // Truncation resets discard
    std::fs::OpenOptions::new()
        .append(true)
        .open(&path)
        .unwrap()
        .write_all(&vec![b'B'; 70000])
        .unwrap();
    assert!(tail2.poll().is_empty());
    std::fs::write(&path, b"fresh-after-truncate\n").unwrap();
    assert_eq!(tail2.poll(), vec!["fresh-after-truncate"]);

    // Replay mode
    let replay_path = dir.path().join("replay.log");
    std::fs::write(&replay_path, b"Got rewards\n").unwrap();
    assert_eq!(Tail::new(&replay_path, true).poll(), vec!["Got rewards"]);
}

#[test]
fn test_auto_signals_and_reward_screen_closed() {
    let mut signals = Signals::default();
    assert!(signals.accept("Script [Info]: Got rewards"));
    assert!(signals.accept("1167.854 Sys [Info]: Created /Lotus/Interface/ProjectionRewardChoice.swf"));
    signals.accept("activeMissionTag=VoidT5");
    assert!(!signals.accept("Got rewards"));
    assert!(!signals.accept("Created /Lotus/Interface/ProjectionRewardChoice.swf"));
    signals.accept("\"activeMissionTag\" : \"VoidT4\"");
    assert_eq!(signals.era.as_deref(), Some("Axi"));
    assert!(signals.accept("Got rewards"));

    assert!(reward_screen_closed(
        "8608.474 Script [Info]: ProjectionRewardChoice.lua: Relic reward screen shut down"
    ));
    assert!(reward_screen_closed(
        "ProjectionRewardChoice.lua: Reward choice force closed"
    ));
    assert!(!reward_screen_closed(
        "ProjectionsCountdown.lua: Relic timer closed"
    ));
    assert!(!reward_screen_closed(
        "ProjectionRewardChoice.lua: Relic rewards initialized"
    ));
}

#[test]
fn test_auto_wrapped_rewards_fuzzy_forma_and_unresolved() {
    let aliases = Aliases::new(&[
        cat_item("a", "Gunsen Prime Handle", None, &[]),
        cat_item("b", "Forma Blueprint", None, &[]),
    ]);
    let cards = reward_cards(
        &[
            default_line("Gunsen Prime"),
            line("Handle", 100.0, 325.0, 100.0, 20.0),
            line("Forma Blueprint", 600.0, 300.0, 100.0, 20.0),
        ],
        &aliases,
        1000,
        1000,
        None,
    );
    assert_eq!(
        cards.iter().map(|c| c.item_id.as_deref()).collect::<Vec<_>>(),
        vec![Some("a"), Some("b")]
    );

    let full = MenuScaleSettings {
        mode: "full".into(),
        percent: 100,
    };

    // Fuzzy typos
    let fang = Aliases::new(&[
        cat_item(
            "fang_weapon",
            "Fang Prime",
            Some("狼牙 Prime"),
            &["fang_bp", "fang_handle", "fang_blade"],
        ),
        cat_item("fang_bp", "Blueprint", Some(""), &[]),
        cat_item("fang_handle", "Handle", Some("握柄"), &[]),
        cat_item("fang_blade", "Blade", Some("刀刃"), &[]),
        cat_item("pet", "铁甲狐帕菲拉", None, &[]),
    ]);
    let rows = vec![
        line("Fanq Prime Handle", 50.0, 420.0, 100.0, 20.0),
        line("Fang Prime", 350.0, 405.0, 120.0, 20.0),
        line("Blueprlnt", 360.0, 430.0, 100.0, 20.0),
        line("狼牙 Prlme 刀刃", 650.0, 420.0, 100.0, 20.0),
        line("铁甲狐帕菲拉", 850.0, 420.0, 100.0, 20.0),
    ];
    let cards = reward_cards(&rows, &fang, 1000, 1000, Some(&full));
    assert_eq!(
        cards.iter().map(|c| c.item_id.as_deref()).collect::<Vec<_>>(),
        vec![Some("fang_handle"), Some("fang_bp"), Some("fang_blade")]
    );

    // Forma quantity + partial blueprint drops
    let forma = Aliases::new(&[
        cat_item("forma_built", "Forma", Some("Forma"), &[]),
        cat_item("forma_bp", "Forma Blueprint", Some("Forma 蓝图"), &[]),
    ]);
    let forma_cards = reward_cards(
        &[
            line("2x Forma Blueprint", 50.0, 420.0, 100.0, 20.0),
            line("2 x Forma 蓝图", 300.0, 420.0, 100.0, 20.0),
            line("Forma Bluepr", 550.0, 420.0, 100.0, 20.0),
            line("2x Forma 蓝", 800.0, 420.0, 100.0, 20.0),
        ],
        &forma,
        1000,
        1000,
        None,
    );
    assert_eq!(
        forma_cards
            .iter()
            .map(|c| (c.item_id.as_deref(), c.quantity))
            .collect::<Vec<_>>(),
        vec![
            (Some("forma_bp"), 2),
            (Some("forma_bp"), 2),
            (Some("forma_bp"), 1),
            (Some("forma_bp"), 2),
        ]
    );
    let bare = reward_cards(
        &[line("2x Forma", 100.0, 420.0, 100.0, 20.0)],
        &forma,
        1000,
        1000,
        None,
    );
    assert_eq!(bare[0].item_id.as_deref(), Some("forma_bp"));
    assert_eq!(bare[0].quantity, 2);

    // Bow limbs wrapped & truncated prefix recovery
    let bows = Aliases::new(&[
        cat_item(
            "ballistica",
            "Ballistica Prime",
            Some("布里斯提卡 Prime"),
            &["b_bp", "b_up", "b_lo"],
        ),
        cat_item("b_bp", "Blueprint", Some(""), &[]),
        cat_item("b_up", "Upper Limb", Some("上弓臂"), &[]),
        cat_item("b_lo", "Lower Limb", Some("下弓臂"), &[]),
        cat_item(
            "daikyu",
            "Daikyu Prime",
            Some("大久和弓 Prime"),
            &["d_bp", "d_up", "d_lo"],
        ),
        cat_item("d_bp", "Blueprint", Some(""), &[]),
        cat_item("d_up", "Upper Limb", Some("上弓臂"), &[]),
        cat_item("d_lo", "Lower Limb", Some("下弓臂"), &[]),
        cat_item("arch_limbs", "Limbs", Some("弓臂"), &[]),
    ]);
    assert!(bows.exact_reward("弓臂").is_none());
    let bow_rows = vec![
        line("布里斯提卡 Prime 上", 100.0, 410.0, 120.0, 18.0),
        line("弓臂", 145.0, 430.0, 30.0, 18.0),
        line("天久和弓Prime下弓", 400.0, 410.0, 120.0, 18.0),
        line("臂", 450.0, 430.0, 18.0, 18.0),
    ];
    let bow_cards = reward_cards(&bow_rows, &bows, 1000, 1000, Some(&full));
    assert_eq!(
        bow_cards
            .iter()
            .map(|c| c.item_id.as_deref())
            .collect::<Vec<_>>(),
        vec![Some("b_up"), Some("d_lo")]
    );
    let truncated = reward_cards(
        &[
            line("布里斯提卡Prime上", 100.0, 420.0, 120.0, 18.0),
            line("大久和弓Prime下弓", 400.0, 420.0, 120.0, 18.0),
            line("布里斯提卡 Prime", 700.0, 420.0, 120.0, 18.0),
        ],
        &bows,
        1000,
        1000,
        Some(&full),
    );
    assert_eq!(
        truncated
            .iter()
            .map(|c| c.item_id.as_deref())
            .collect::<Vec<_>>(),
        vec![Some("b_up"), Some("d_lo"), None]
    );
}

#[test]
fn test_auto_inventory_and_confirmation() {
    let aliases = Aliases::new(&[
        cat_item("a", "Forma", None, &[]),
        cat_item("b", "Ferrite", None, &[]),
    ]);
    let values = vec![
        line("INVENTORY", 100.0, 50.0, 100.0, 20.0),
        default_line("Forma"),
        line("x12", 100.0, 270.0, 100.0, 20.0),
    ];
    assert_eq!(
        inventory_observations(&values, &aliases, 1000, 1000),
        vec![InventoryObservation {
            item_id: "a".into(),
            quantity: 12
        }]
    );
    assert!(inventory_observations(&values[1..], &aliases, 1000, 1000).is_empty());
    assert!(inventory_observations(&values[..2], &aliases, 1000, 1000).is_empty());
    // Cross-card rejection
    let cross = vec![
        line("INVENTORY", 100.0, 50.0, 100.0, 20.0),
        default_line("Forma"),
        line("Ferrite", 100.0, 330.0, 100.0, 20.0),
        line("x12", 100.0, 290.0, 100.0, 20.0),
    ];
    assert!(inventory_observations(&cross, &aliases, 1000, 1000).is_empty());

    let mut confirm = Confirmation::default();
    let obs = vec![InventoryObservation {
        item_id: "a".into(),
        quantity: 2,
    }];
    assert!(!confirm.accept(obs.clone()));
    assert!(confirm.accept(obs.clone()));
    assert!(!confirm.accept(obs.clone()));
    assert!(!confirm.accept(vec![]));
    assert!(!confirm.accept(obs.clone()));
    assert!(!confirm.accept(obs));
    let changed = vec![InventoryObservation {
        item_id: "a".into(),
        quantity: 3,
    }];
    assert!(!confirm.accept(changed.clone()));
    assert!(confirm.accept(changed));
}

#[test]
fn test_auto_dark_frame_scheduler_control_inbox_and_hud_viewport() {
    let dark = RgbImage::from_rgb(64, 36, vec![12u8; 64 * 36 * 3]);
    let bright = RgbImage::from_rgb(64, 36, vec![64u8; 64 * 36 * 3]);
    assert!(is_dark_frame(&RgbImage::new_black(64, 36), 18.0));
    assert!(is_dark_frame(&dark, 18.0));
    assert!(!is_dark_frame(&bright, 18.0));

    let mut sched = OcrScheduler::new(0.0);
    sched.open_reward(10.0, false);
    assert!(!sched.record_reward_result(true, 11.0, false));
    assert!(sched.reward_seen);
    for t in [11.5, 12.0, 12.5, 13.0] {
        assert!(!sched.record_reward_result(false, t, true));
    }
    assert_eq!(sched.reward_misses, 0);
    assert!(!sched.record_reward_result(false, 13.5, false));
    assert!(!sched.record_reward_result(false, 14.0, false));
    assert!(sched.record_reward_result(false, 14.5, false));
    assert!(sched.reward_session.is_none());

    // ControlInbox JSONL parsing + oversized line rejection
    let oversized = format!("{{\"type\":\"reward-open\",\"pad\":\"{}\"}}\n", "x".repeat(70000));
    let payload = format!(
        "\n{{\"type\":\"mission-era\",\"era\":\"Axi\",\"requiem\":false}}\nnot-json\n[1, 2, 3]\n{oversized}{{\"type\":\"reward-open\",\"era\":\"Axi\"}}\n{{\"type\":\"riven-close\"}}\n"
    );
    let mut inbox = ControlInbox::spawn_reader(Cursor::new(payload.into_bytes()));
    inbox.join();
    assert!(inbox.is_closed());
    assert_eq!(
        inbox.poll(),
        vec![
            json!({"type": "mission-era", "era": "Axi", "requiem": false}),
            json!({"type": "reward-open", "era": "Axi"}),
            json!({"type": "riven-close"}),
        ]
    );
    assert!(inbox.poll().is_empty());

    // Scheduler control messages + riven reroll close markers
    let mut signals = Signals::default();
    let mut sched = OcrScheduler::new(0.0);
    assert!(sched.next_action(1.0, false, false).is_none());
    assert_eq!(sched.next_action(4.0, false, false), Some(ScheduledAction::Selection));
    sched.mark_ran(ScheduledAction::Selection, 4.0, false);
    assert!(sched.next_action(5.0, false, false).is_none());
    assert_eq!(sched.next_action(8.0, false, false), Some(ScheduledAction::Selection));

    sched.on_control(&json!({"type": "mission-era", "era": "Requiem", "requiem": true}), 1.0, &mut signals);
    assert!(signals.requiem);
    sched.on_control(&json!({"type": "reward-open", "era": null}), 2.0, &mut signals);
    assert!(sched.reward_due.is_none());
    sched.on_control(&json!({"type": "mission-era", "era": "Axi", "requiem": false}), 3.0, &mut signals);
    assert_eq!(sched.last_era.as_deref(), Some("Axi"));
    sched.on_control(&json!({"type": "reward-open", "era": "Meso"}), 10.0, &mut signals);
    assert_eq!(sched.last_era.as_deref(), Some("Meso"));
    assert_eq!(
        sched.on_control(&json!({"type": "reward-close"}), 12.0, &mut signals),
        Some(ControlOutcome::RelicRewardsEnded)
    );
    sched.on_control(&json!({"type": "selection-open", "era": "Neo", "afterReward": true}), 20.0, &mut signals);
    assert_eq!(sched.resolve_selection_era(None).as_deref(), Some("Neo"));
    assert!(sched.resolve_selection_era(None).is_none());
    assert_eq!(
        sched.on_control(&json!({"type": "selection-close"}), 23.0, &mut signals),
        Some(ControlOutcome::RelicSelectionEnded)
    );

    for marker in RIVEN_REROLL_MARKERS {
        let mut s = OcrScheduler::new(0.0);
        let mut sig = Signals::default();
        s.on_log_line(&format!("Dialog::CreateOkCancel(description={marker})"), 10.0, &mut sig);
        assert_eq!(s.riven_mode.as_deref(), Some("reroll"));
    }

    let mut close_state = RivenCloseState::default();
    assert!(!riven_screen_closed("123456 bytes of recycled effects", &mut close_state));
    assert!(!riven_screen_closed("OmegaRerollSelection.lua: Diorama setup", &mut close_state));
    assert!(riven_screen_closed("4096 bytes of recycled effects", &mut close_state));

    // HUD viewport & ROI crops
    assert_eq!(hud_viewport(1920, 1080), (0, 0, 1920, 1080));
    assert_eq!(hud_viewport(3440, 1440), (440, 0, 2560, 1440));
    assert_eq!(hud_viewport(5120, 1440), (1280, 0, 2560, 1440));
    assert_eq!(selection_title_crop_rect(1920, 1080), (0, 0, 480, 237));
    assert_eq!(selection_title_crop_rect(3440, 1440), (440, 0, 1080, 316));
    assert_eq!(
        crop_riven_region_rect(1920, 1080, Some("chat")),
        (422, 64, 1497, 1015)
    );
    assert_eq!(
        alternate_reward_scale(&MenuScaleSettings {
            mode: "full".into(),
            percent: 100
        }),
        MenuScaleSettings {
            mode: "legacy".into(),
            percent: 100
        }
    );
}

#[test]
fn test_auto_all_prime_relic_rewards_in_real_catalog_have_aliases() {
    let root = repo_root();
    let catalog_path = root.join("desktop/public/catalog.json");
    let relics_path = root.join("desktop/public/relic-catalog.json");
    if !catalog_path.is_file() || !relics_path.is_file() {
        return;
    }
    let aliases = Aliases::from_file(&catalog_path).unwrap();
    let relics: Value =
        serde_json::from_str(&std::fs::read_to_string(&relics_path).unwrap()).unwrap();
    let mut missing = Vec::new();
    for relic in relics["items"].as_array().unwrap() {
        if let Some(rewards) = relic.get("rewards").and_then(|v| v.as_array()) {
            for reward in rewards {
                let name = reward.get("name").and_then(|v| v.as_str()).unwrap_or("");
                let id = reward.get("id").and_then(|v| v.as_str()).unwrap_or("");
                if name.contains("Prime") && aliases.exact_reward(name).as_deref() != Some(id) {
                    missing.push((id.to_string(), name.to_string()));
                }
            }
        }
    }
    assert!(missing.is_empty(), "Missing Prime reward aliases: {missing:?}");
}

// ============================================================================
// test_riven_capture.py ports
// ============================================================================

const TORID: &str = "/Lotus/Weapons/ClanTech/Bio/BioWeapon";
const AMPREX: &str = "/Lotus/Weapons/Corpus/LongGuns/ChainLightningGun/ChainLightningRifle";

fn riven_test_catalog() -> CaptureCatalog {
    CaptureCatalog::new(
        &[
            WeaponSource {
                id: Some(TORID.into()),
                name: Some("Torid".into()),
                zh: Some("托里德".into()),
                aliases: None,
            },
            WeaponSource {
                id: Some(AMPREX.into()),
                name: Some("Amprex".into()),
                zh: Some("安培克斯".into()),
                aliases: None,
            },
        ],
        &[
            AttributeSource {
                slug: Some("base_damage_/_melee_damage".into()),
                name: Some("Damage".into()),
                zh: Some("伤害".into()),
                aliases: None,
            },
            AttributeSource {
                slug: Some("critical_chance".into()),
                name: Some("Critical Chance".into()),
                zh: Some("暴击几率".into()),
                aliases: None,
            },
            AttributeSource {
                slug: Some("zoom".into()),
                name: Some("Zoom".into()),
                zh: Some("变焦".into()),
                aliases: None,
            },
            AttributeSource {
                slug: Some("multishot".into()),
                name: Some("Multishot".into()),
                zh: Some("多重射击".into()),
                aliases: None,
            },
            AttributeSource {
                slug: Some("fire_rate_/_attack_speed".into()),
                name: Some("Fire Rate / Attack Speed".into()),
                zh: Some("射速 / 攻击速度".into()),
                aliases: None,
            },
            AttributeSource {
                slug: Some("damage_vs_grineer".into()),
                name: Some("Damage to Grineer".into()),
                zh: Some("对 Grineer 伤害".into()),
                aliases: None,
            },
        ],
    )
    .unwrap()
}

fn blk(text: &str, x: f64, y: f64, w: f64) -> OcrBlock {
    OcrBlock {
        text: text.to_string(),
        x,
        y,
        w,
        h: 24.0,
        confidence: 0.98,
    }
}

fn sample_card(x: f64, chinese: bool, name: &str, damage: i32) -> Vec<OcrBlock> {
    let title = format!("{} Visi-crita", if chinese { "托里德" } else { name });
    vec![
        blk(&title, x, 100.0, 250.0),
        blk(
            &format!("+{damage}% {}", if chinese { "伤害" } else { "Damage" }),
            x,
            180.0,
            250.0,
        ),
        blk(
            &format!(
                "+75.5% {}",
                if chinese { "暴击几率" } else { "Critical Chance" }
            ),
            x,
            220.0,
            250.0,
        ),
        blk(
            &format!("−20.2% {}", if chinese { "变焦" } else { "Zoom" }),
            x,
            260.0,
            250.0,
        ),
        blk("MR: 12", x, 310.0, 120.0),
        blk("Rank 8/8", x, 350.0, 120.0),
        blk("Rerolls: 4", x, 390.0, 120.0),
    ]
}

#[test]
fn test_riven_bilingual_comparison_ui_anchors_and_privacy() {
    let cat = riven_test_catalog();
    for chinese in [false, true] {
        let evs = capture_events(
            &sample_card(200.0, chinese, "Torid", 100),
            1600.0,
            900.0,
            &cat,
            Some("chat"),
            true,
        );
        assert_eq!(evs.len(), 1);
        let ev = &evs[0];
        assert_eq!(ev.evidence, "synthetic-ocr");
        assert_eq!(ev.mode, "single");
        let item = &ev.cards[0];
        assert_eq!(item.weapon_id, TORID);
        assert_eq!(item.weapon_name_zh.as_deref(), Some("托里德"));
        assert_eq!(item.riven_name.as_deref(), Some("Visi-crita"));
        assert_eq!(item.mastery_level, Some(12));
        assert_eq!(item.rank, Some(8));
        assert_eq!(item.rerolls, Some(4));
        assert_eq!(item.attributes[2].signed_value, -20.2);
    }

    // Two-card comparison by position regardless of input order
    let mut words = sample_card(950.0, false, "Torid", 145);
    words.extend(sample_card(200.0, false, "Torid", 100));
    words.reverse();
    let ev = &capture_events(&words, 1600.0, 900.0, &cat, Some("reroll"), true)[0];
    assert_eq!(ev.mode, "comparison");
    assert_eq!(ev.comparison_evidence.as_deref(), Some("explicit-hint"));
    assert_eq!(ev.cards[0].side, "left");
    assert_eq!(ev.cards[1].side, "right");
    assert_eq!(ev.cards[0].attributes[0].signed_value, 100.0);
    assert_eq!(ev.cards[1].attributes[0].signed_value, 145.0);

    // UI anchors without hint
    let mut two = sample_card(200.0, false, "Torid", 100);
    two.extend(sample_card(950.0, false, "Torid", 145));
    let unconfirmed = &capture_events(&two, 1600.0, 900.0, &cat, None, true)[0];
    assert_eq!(unconfirmed.mode, "unknown");
    assert_eq!(unconfirmed.cards.len(), 1);
    assert!(unconfirmed
        .warnings
        .contains(&"multiple-cards-mode-unconfirmed".to_string()));

    two.push(blk("KEEP", 260.0, 500.0, 90.0));
    two.push(blk("ACCEPT", 1020.0, 500.0, 90.0));
    let anchored = &capture_events(&two, 1600.0, 900.0, &cat, None, true)[0];
    assert_eq!(anchored.mode, "comparison");
    assert_eq!(anchored.comparison_evidence.as_deref(), Some("ui-anchors"));

    // Privacy filtering
    let mut priv_words = sample_card(200.0, false, "Torid", 100);
    priv_words.push(blk("User123 WTS session token PRIVATE", 100.0, 600.0, 350.0));
    priv_words.push(blk("https://example.test/private", 200.0, 440.0, 300.0));
    priv_words.push(blk("MR 20 username@example.test", 200.0, 430.0, 300.0));
    let priv_ev = &capture_events(&priv_words, 1600.0, 900.0, &cat, Some("chat"), true)[0];
    let encoded = serde_json::to_string(priv_ev).unwrap();
    assert!(!encoded.contains("PRIVATE"));
    assert!(!encoded.contains("example.test"));
    assert!(!encoded.contains("User123"));
    assert_eq!(priv_ev.cards[0].mastery_level, Some(12));
}

#[test]
fn test_riven_suffixes_2x_notes_typos_and_fuzzy_stats() {
    let cat = riven_test_catalog();

    // Chinese inline, compact, wrapped suffixes + noise rejection
    let inline = vec![
        blk("托里德 维斯-克里塔", 200.0, 100.0, 250.0),
        blk("+120% 伤害", 200.0, 180.0, 250.0),
        blk("+80% 暴击几率", 200.0, 220.0, 250.0),
    ];
    let ev = &capture_events(&inline, 1600.0, 900.0, &cat, Some("chat"), true)[0];
    assert_eq!(ev.cards[0].riven_name.as_deref(), Some("维斯-克里塔"));

    let wrapped = vec![
        blk("托里德", 200.0, 100.0, 250.0),
        blk("维斯-克里塔", 200.0, 130.0, 250.0),
        blk("+120% 伤害", 200.0, 180.0, 250.0),
        blk("+80% 暴击几率", 200.0, 220.0, 250.0),
    ];
    let ev_w = &capture_events(&wrapped, 1600.0, 900.0, &cat, Some("chat"), true)[0];
    assert_eq!(ev_w.cards[0].riven_name.as_deref(), Some("维斯-克里塔"));

    for bad_title in ["托里德 1234", "托里德 Visi-123", "托里德 保留", "托里德 !!!"] {
        let bad = vec![
            blk(bad_title, 200.0, 100.0, 250.0),
            blk("+120% 伤害", 200.0, 180.0, 250.0),
            blk("+80% 暴击几率", 200.0, 220.0, 250.0),
        ];
        assert!(capture_events(&bad, 1600.0, 900.0, &cat, Some("chat"), true).is_empty());
    }

    // 2x multiplier notes
    for (stat_text, expected_slug, expected_val) in [
        ("+60% Fire Rate (x2 for bows)", "fire_rate_/_attack_speed", 60.0),
        ("+150% Critical Chance (x2 for heavy attacks)", "critical_chance", 150.0),
        ("+150% 暴击几率（重击时为2倍）", "critical_chance", 150.0),
        ("+60% 射速（弓箭为2倍）", "fire_rate_/_attack_speed", 60.0),
    ] {
        let words = vec![
            blk("Torid Visi-crita", 200.0, 100.0, 250.0),
            blk(stat_text, 200.0, 180.0, 250.0),
            blk("-20% Zoom", 200.0, 220.0, 250.0),
        ];
        let evs = capture_events(&words, 1600.0, 900.0, &cat, Some("chat"), true);
        assert_eq!(evs.len(), 1, "failed for {stat_text}");
        assert_eq!(evs[0].cards[0].attributes[0].slug, expected_slug);
        assert_eq!(evs[0].cards[0].attributes[0].signed_value, expected_val);
    }

    // OCR numeric & label typos + fuzzy stat matching (never fuzzy weapon substitution)
    let typo_words = vec![
        blk("Torid Visi-crita", 200.0, 100.0, 250.0),
        blk("+12g% Damage", 200.0, 180.0, 250.0),
        blk("+85.l% Critlcal Chance", 200.0, 220.0, 250.0),
        blk("x1.45 Damage t0 Grlneer", 200.0, 260.0, 250.0),
        blk("–20.2% Zoom", 200.0, 300.0, 250.0),
    ];
    let typo_evs = capture_events(&typo_words, 1600.0, 900.0, &cat, Some("chat"), true);
    assert_eq!(typo_evs.len(), 1);
    let attrs: HashMap<&str, f64> = typo_evs[0].cards[0]
        .attributes
        .iter()
        .map(|a| (a.slug.as_str(), a.signed_value))
        .collect();
    assert_eq!(attrs["base_damage_/_melee_damage"], 129.0);
    assert_eq!(attrs["critical_chance"], 85.1);
    assert_eq!(attrs["damage_vs_grineer"], 1.45);
    assert_eq!(attrs["zoom"], -20.2);

    // Misspelled weapon MUST NOT fuzzy-substitute
    let bad_weapon = vec![
        blk("Toriid Visi-crita", 200.0, 100.0, 250.0),
        blk("+120% Damage", 200.0, 180.0, 250.0),
        blk("+80% Critical Chance", 200.0, 220.0, 250.0),
    ];
    assert!(capture_events(&bad_weapon, 1600.0, 900.0, &cat, Some("chat"), true).is_empty());
}

fn json_approx_eq(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(na), Value::Number(nb)) => {
            match (na.as_f64(), nb.as_f64()) {
                (Some(fa), Some(fb)) => (fa - fb).abs() < 1e-9,
                _ => na == nb,
            }
        }
        (Value::Array(aa), Value::Array(ab)) => {
            aa.len() == ab.len() && aa.iter().zip(ab.iter()).all(|(x, y)| json_approx_eq(x, y))
        }
        (Value::Object(oa), Value::Object(ob)) => {
            oa.len() == ob.len()
                && oa
                    .iter()
                    .all(|(k, va)| ob.get(k).is_some_and(|vb| json_approx_eq(va, vb)))
        }
        _ => a == b,
    }
}

#[test]
fn test_riven_synthetic_comparison_fixture_matches_expected_contract() {
    let root = repo_root();
    let fixture_path = root.join("collector/fixtures/riven-capture-synthetic.json");
    let expected_path = root.join("collector/fixtures/riven-capture-synthetic-event.json");
    let catalog_path = root.join("desktop/public/riven-capture-catalog.json");

    let blocks: Vec<OcrBlock> =
        serde_json::from_str(&std::fs::read_to_string(&fixture_path).unwrap()).unwrap();
    let expected: Value =
        serde_json::from_str(&std::fs::read_to_string(&expected_path).unwrap()).unwrap();
    let cat = CaptureCatalog::from_files(&catalog_path, None, None).unwrap();

    let events = capture_events(&blocks, 1600.0, 900.0, &cat, Some("reroll"), true);
    assert_eq!(events.len(), 1);
    let actual_val = serde_json::to_value(&events[0]).unwrap();
    assert!(
        json_approx_eq(&actual_val, &expected),
        "mismatch:\nactual={actual_val}\nexpected={expected}"
    );
}

#[test]
fn test_riven_prime_only_weapons_word_boxes_bounds_and_public_export() {
    let reaper_id = "/Lotus/Weapons/Tenno/Melee/Scythe/ReaperWeapon";
    let euphona_id = "/Lotus/Weapons/Tenno/Pistols/AllNew1hSG/AllNew1hSG";
    let gotva_id = "/Lotus/Weapons/Grineer/LongGuns/GrnOrokinRifle/GrnOrokinRifleWeapon";
    let attrs = vec![
        AttributeSource {
            slug: Some("base_damage_/_melee_damage".into()),
            name: Some("Damage".into()),
            zh: Some("伤害".into()),
            aliases: None,
        },
        AttributeSource {
            slug: Some("critical_chance".into()),
            name: Some("Critical Chance".into()),
            zh: Some("暴击几率".into()),
            aliases: None,
        },
    ];
    let cat = CaptureCatalog::new(
        &[
            WeaponSource {
                id: Some(reaper_id.into()),
                name: Some("Reaper Prime".into()),
                zh: Some("收割者 Prime".into()),
                aliases: None,
            },
            WeaponSource {
                id: Some(euphona_id.into()),
                name: Some("Euphona Prime".into()),
                zh: Some("悦音 Prime".into()),
                aliases: None,
            },
            WeaponSource {
                id: Some(gotva_id.into()),
                name: Some("Gotva Prime".into()),
                zh: Some("骨葬 Prime".into()),
                aliases: None,
            },
        ],
        &attrs,
    )
    .unwrap();
    for (title, expected_id) in [
        ("Reaper Visi-crita", reaper_id),
        ("收割者 维斯塔", reaper_id),
        ("Euphona Crita-sati", euphona_id),
        ("Gotva Visi-acri", gotva_id),
    ] {
        let words = vec![
            blk(title, 200.0, 100.0, 250.0),
            blk("+100% Damage", 200.0, 180.0, 250.0),
            blk("+80% Critical Chance", 200.0, 220.0, 250.0),
        ];
        let evs = capture_events(&words, 1600.0, 900.0, &cat, Some("chat"), true);
        assert_eq!(evs.len(), 1);
        assert_eq!(evs[0].cards[0].weapon_id, expected_id);
    }

    // Word boxes merging + decimal comma + low confidence rejection
    let rcat = riven_test_catalog();
    let mut wb = vec![
        blk("Torid Visi-crita", 200.0, 100.0, 250.0),
        blk("+98,5%", 200.0, 180.0, 80.0),
        blk("Multishot", 290.0, 180.0, 130.0),
        blk("+75.5% Critical Chance", 200.0, 220.0, 250.0),
    ];
    let ev = &capture_events(&wb, 1600.0, 900.0, &rcat, Some("chat"), true)[0];
    assert_eq!(ev.cards[0].attributes[0].signed_value, 98.5);
    wb[2].confidence = 0.72;
    assert!(capture_events(&wb, 1600.0, 900.0, &rcat, None, false).is_empty());

    // Bounds & oversized rejection
    let oversized: Vec<OcrBlock> = std::iter::repeat_with(|| blk("Torid Visi-crita", 200.0, 100.0, 250.0))
        .take(513)
        .collect();
    assert!(capture_events(&oversized, 1600.0, 900.0, &rcat, None, false).is_empty());
    assert!(capture_events(&sample_card(200.0, false, "Torid", 100), f64::NAN, 900.0, &rcat, None, false).is_empty());

    // Public catalog export from desktop/public/riven-catalog.json + catalog.json + rivenLocalization.ts
    let root = repo_root();
    let riven_p = root.join("desktop/public/riven-catalog.json");
    let items_p = root.join("desktop/public/catalog.json");
    let labels_p = root.join("desktop/src/rivenLocalization.ts");
    if riven_p.is_file() && items_p.is_file() && labels_p.is_file() {
        let actual = CaptureCatalog::from_files(&riven_p, Some(&items_p), Some(&labels_p)).unwrap();
        let data = actual.as_json();
        assert!(data["weapons"].as_array().unwrap().len() > 400);
        let torid = data["weapons"]
            .as_array()
            .unwrap()
            .iter()
            .find(|w| w["id"] == TORID)
            .unwrap();
        assert_eq!(torid["zh"], "托里德");
        assert!(torid.get("goodRolls").is_none());
    }
}

#[test]
fn test_selection_era_ignores_fissure_banner_and_closes_on_mission_confirm() {
    let banner = vec![OcrLine {
        text: "E Gate (金星) - 古纪 裂缝".into(),
        confidence: 0.98,
        x: 20.0,
        y: 30.0,
        w: 220.0,
        h: 32.0,
    }];
    assert_eq!(relic_selection_era(&banner, 1920, 1080), None);

    let en_banner = vec![OcrLine {
        text: "Lith Fissure".into(),
        confidence: 0.98,
        x: 20.0,
        y: 30.0,
        w: 160.0,
        h: 32.0,
    }];
    assert_eq!(relic_selection_era(&en_banner, 1920, 1080), None);

    let valid_heading = vec![OcrLine {
        text: "古纪遗物".into(),
        confidence: 0.98,
        x: 20.0,
        y: 30.0,
        w: 140.0,
        h: 32.0,
    }];
    assert_eq!(
        relic_selection_era(&valid_heading, 1920, 1080).as_deref(),
        Some("Lith")
    );

    let mut signals = Signals::default();
    let mut sched = OcrScheduler::new(10.0);
    sched.on_control(&serde_json::json!({"type": "selection-open", "era": "Lith"}), 11.0, &mut signals);
    assert!(sched.selection_due.is_some());

    let outcome = sched.on_log_line(
        "60077.039 Script [Info]: MapRedux.lua: Confirm sector SolNode128_ActiveMission",
        12.0,
        &mut signals,
    );
    assert_eq!(outcome, Some(ControlOutcome::RelicSelectionEnded));
    assert!(sched.selection_due.is_none());
    assert!(sched.selection_next >= 18.0);
}

#[test]
fn test_orbiter_return_clears_stale_era_and_legacy_custom_scales_detect_axi_title() {
    let mut signals = Signals::default();
    let mut sched = OcrScheduler::new(10.0);

    sched.on_log_line("    activeMissionTag=VoidT1", 11.0, &mut signals);
    assert_eq!(sched.last_era.as_deref(), Some("Lith"));
    assert_eq!(signals.era.as_deref(), Some("Lith"));

    // Mid-mission Tab (Mission Progress) must NOT clear active mission era.
    sched.on_log_line(
        "11190.682 Script [Info]: EndOfMatch.lua: Mission Succeeded",
        100.0,
        &mut signals,
    );
    assert_eq!(sched.last_era.as_deref(), Some("Lith"));
    assert_eq!(signals.era.as_deref(), Some("Lith"));

    // Returning to Orbiter clears stale era, signals, and last_reward.
    sched.on_log_line(
        "11800.000 Sys [Info]: Level=/Lotus/Levels/Proc/PlayerShip/PlayerShip",
        150.0,
        &mut signals,
    );
    assert!(sched.last_era.is_none());
    assert!(signals.era.is_none());
    assert!(!signals.requiem);

    sched.on_control(
        &serde_json::json!({"type": "selection-open", "era": "Lith", "afterReward": false}),
        200.0,
        &mut signals,
    );
    assert!(sched.last_era.is_none());
    assert!(sched.pending_selection_era.is_none());
    assert_eq!(sched.resolve_selection_era(None), None);
    assert_eq!(sched.resolve_selection_era(Some("Axi".into())).as_deref(), Some("Axi"));

    let legacy = MenuScaleSettings {
        mode: "legacy".into(),
        percent: 100,
    };
    let (x0, y0, x1, y1) = selection_title_crop_rect_for_scale(2560, 1440, &legacy);
    assert!(x0 > 300 && y0 > 180 && x1 > 700 && y1 > 400);

    let axi_legacy = vec![OcrLine {
        text: "后世纪".into(),
        confidence: 0.99,
        x: 390.0,
        y: 310.0,
        w: 80.0,
        h: 28.0,
    }];
    assert_eq!(relic_selection_era(&axi_legacy, 2560, 1440), None);
    assert_eq!(
        relic_selection_era_with_scale(&axi_legacy, 2560, 1440, Some(&legacy)).as_deref(),
        Some("Axi")
    );

    // Custom > 100% must never shrink the selection ROI below full scale.
    let custom_large = MenuScaleSettings {
        mode: "custom".into(),
        percent: 150,
    };
    assert_eq!(
        selection_title_crop_rect_for_scale(1920, 1080, &custom_large),
        selection_title_crop_rect(1920, 1080)
    );
}
