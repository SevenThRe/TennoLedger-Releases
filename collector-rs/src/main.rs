//! Foreground-only local collection worker. stdout is a versioned JSONL protocol (`schemaVersion: 1`).
//! Direct Rust-native replacement for `collector/auto.py`.

use myframe_collector::aliases::Aliases;
use myframe_collector::capture::{
    mask_screen_rects, visible_topmost_window_rects_for_pid, CaptureRoi, GameClientBounds,
    ScreenCapturer,
};
use myframe_collector::image_ops::{is_dark_frame, RgbImage};
use myframe_collector::ocr::{OcrConfig, OcrEngine};
use myframe_collector::protocol::{
    emit_status, parent_alive, timestamp, CaptureRecord, ControlInbox, Tail,
};
use myframe_collector::riven_capture::{capture_events, CaptureCatalog};
use myframe_collector::scheduler::{
    crop_riven_region_rect, inventory_observations, relic_selection_era_with_scale, reward_cards,
    reward_scale_settings, reward_screen_visible_with_scale, selection_title_crop_rect_for_scale,
    Confirmation, ControlOutcome, OcrLine, OcrScheduler, RelicSelectionSession, ScheduledAction,
    SelectionEvent, Signals,
};
use myframe_collector::trade_chat::candidates;
use serde_json::{Map, Value};
use std::path::PathBuf;
use std::time::{Duration, Instant};

struct CliArgs {
    catalog: Option<PathBuf>,
    riven_catalog: Option<PathBuf>,
    menu_scale_config: Option<PathBuf>,
    log: PathBuf,
    _watch: bool,
    inventory_ocr: bool,
    parent_pid: Option<u32>,
    replay_log: bool,
    once_image: Option<PathBuf>,
    self_test: bool,
    directml: bool,
    intra_threads: usize,
    model_dir: Option<PathBuf>,
    ort_dll: Option<PathBuf>,
}

fn default_log_path() -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    base.join("Warframe").join("EE.log")
}

fn parse_args() -> Result<CliArgs, String> {
    let mut args = CliArgs {
        catalog: None,
        riven_catalog: None,
        menu_scale_config: None,
        log: default_log_path(),
        _watch: false,
        inventory_ocr: false,
        parent_pid: None,
        replay_log: false,
        once_image: None,
        self_test: false,
        directml: false,
        intra_threads: 3,
        model_dir: None,
        ort_dll: None,
    };

    let mut it = std::env::args().skip(1);
    while let Some(arg) = it.next() {
        match arg.as_str() {
            "--catalog" => {
                args.catalog = Some(PathBuf::from(
                    it.next().ok_or("--catalog requires a path")?,
                ));
            }
            "--riven-catalog" => {
                args.riven_catalog = Some(PathBuf::from(
                    it.next().ok_or("--riven-catalog requires a path")?,
                ));
            }
            "--menu-scale-config" => {
                args.menu_scale_config = Some(PathBuf::from(
                    it.next().ok_or("--menu-scale-config requires a path")?,
                ));
            }
            "--log" => {
                args.log = PathBuf::from(it.next().ok_or("--log requires a path")?);
            }
            "--watch" => args._watch = true,
            "--inventory-ocr" => args.inventory_ocr = true,
            "--parent-pid" => {
                let raw = it.next().ok_or("--parent-pid requires a pid")?;
                args.parent_pid = Some(
                    raw.parse::<u32>()
                        .map_err(|_| format!("invalid --parent-pid: {raw}"))?,
                );
            }
            "--replay-log" => args.replay_log = true,
            "--once-image" => {
                args.once_image = Some(PathBuf::from(
                    it.next().ok_or("--once-image requires a path")?,
                ));
            }
            "--self-test" => args.self_test = true,
            "--directml" => args.directml = true,
            "--intra-threads" => {
                let raw = it.next().ok_or("--intra-threads requires an integer")?;
                args.intra_threads = raw
                    .parse::<usize>()
                    .map_err(|_| format!("invalid --intra-threads: {raw}"))?
                    .clamp(1, 4);
            }
            "--model-dir" => {
                args.model_dir = Some(PathBuf::from(
                    it.next().ok_or("--model-dir requires a path")?,
                ));
            }
            "--ort-dll" => {
                args.ort_dll = Some(PathBuf::from(
                    it.next().ok_or("--ort-dll requires a path")?,
                ));
            }
            other => {
                return Err(format!("unrecognized argument: {other}"));
            }
        }
    }
    Ok(args)
}

fn riven_signature(event: &myframe_collector::riven_capture::RivenCaptureEvent) -> String {
    let semantic: Vec<Value> = event
        .cards
        .iter()
        .map(|card| {
            let attrs: Vec<Value> = card
                .attributes
                .iter()
                .map(|a| serde_json::json!([a.slug, a.signed_value, a.unit]))
                .collect();
            serde_json::json!({
                "attributes": attrs,
                "masteryLevel": card.mastery_level,
                "rank": card.rank,
                "rerolls": card.rerolls,
                "rivenName": card.riven_name,
                "weaponId": card.weapon_id,
            })
        })
        .collect();
    serde_json::to_string(&serde_json::json!([event.mode, semantic])).unwrap_or_default()
}

fn emit_riven_events(
    capture: &mut CaptureRecord<fn(&str, Map<String, Value>)>,
    riven_catalog: Option<&CaptureCatalog>,
    last_riven: &mut Option<String>,
    lines: &[OcrLine],
    width: u32,
    height: u32,
    mode_hint: Option<&str>,
    synthetic: bool,
) -> bool {
    let Some(cat) = riven_catalog else {
        return false;
    };
    let blocks: Vec<_> = lines.iter().map(OcrLine::to_riven_block).collect();
    let events = capture_events(
        &blocks,
        width as f64,
        height as f64,
        cat,
        mode_hint,
        synthetic,
    );
    if events.is_empty() {
        *last_riven = None;
        return false;
    }
    for event in events {
        let sig = riven_signature(&event);
        if last_riven.as_deref() != Some(sig.as_str()) {
            *last_riven = Some(sig);
            if let Ok(Value::Object(mut fields)) = serde_json::to_value(&event) {
                fields.remove("type");
                fields.remove("schemaVersion");
                fields.insert("capturedAt".into(), Value::from(timestamp()));
                capture.emit("riven-capture", fields);
            }
        }
    }
    true
}

fn emit_selection_event(
    capture: &mut CaptureRecord<fn(&str, Map<String, Value>)>,
    event: SelectionEvent,
    evidence: &str,
) {
    let mut fields = Map::new();
    fields.insert("capturedAt".into(), Value::from(timestamp()));
    fields.insert("evidence".into(), Value::from(evidence));
    match event {
        SelectionEvent::Selected {
            era,
            selection_session,
        } => {
            fields.insert("era".into(), Value::from(era));
            fields.insert("selectionSession".into(), Value::from(selection_session));
            capture.emit("relic-selection", fields);
        }
        SelectionEvent::Ended { selection_session } => {
            fields.insert("selectionSession".into(), Value::from(selection_session));
            capture.emit("relic-selection-ended", fields);
        }
    }
}

fn emit_trade_candidates(
    capture: &mut CaptureRecord<fn(&str, Map<String, Value>)>,
    lines: &[OcrLine],
) {
    let joined = lines
        .iter()
        .map(|l| l.text.as_str())
        .collect::<Vec<_>>()
        .join("\n");
    for cand in candidates(&joined) {
        if let Ok(val) = serde_json::to_value(&cand) {
            let mut fields = Map::new();
            fields.insert("capturedAt".into(), Value::from(timestamp()));
            fields.insert("candidate".into(), val);
            capture.emit("trade-candidate", fields);
        }
    }
}

fn mask_own_overlays(
    img: &mut RgbImage,
    bounds: &GameClientBounds,
    roi: Option<CaptureRoi>,
    parent_pid: Option<u32>,
) {
    let Some(pid) = parent_pid else {
        return;
    };
    let rects = visible_topmost_window_rects_for_pid(pid);
    if rects.is_empty() {
        return;
    }
    let (rx, ry) = match roi {
        Some(r) => (r.x.min(bounds.width.saturating_sub(1)) as i32, r.y.min(bounds.height.saturating_sub(1)) as i32),
        None => (0, 0),
    };
    let _ = mask_screen_rects(img, bounds.screen_x + rx, bounds.screen_y + ry, &rects);
}

fn emit_relic_event(
    capture: &mut CaptureRecord<fn(&str, Map<String, Value>)>,
    reward_session: Option<&str>,
    cards: &[myframe_collector::scheduler::RewardCard],
) {
    let all_matched = cards.iter().all(|c| c.item_id.is_some());
    let mut fields = Map::new();
    fields.insert(
        "rewardSession".into(),
        match reward_session {
            Some(s) => Value::from(s),
            None => Value::Null,
        },
    );
    fields.insert("capturedAt".into(), Value::from(timestamp()));
    fields.insert(
        "status".into(),
        Value::from(if all_matched { "matched" } else { "partial" }),
    );
    fields.insert(
        "cards".into(),
        serde_json::to_value(cards).unwrap_or_else(|_| Value::Array(Vec::new())),
    );
    capture.emit("relic", fields);
}

fn emit_rewards_ended(
    capture: &mut CaptureRecord<fn(&str, Map<String, Value>)>,
    evidence: &str,
) {
    let mut fields = Map::new();
    fields.insert("capturedAt".into(), Value::from(timestamp()));
    fields.insert("evidence".into(), Value::from(evidence));
    capture.emit("relic-rewards-ended", fields);
}

fn run() -> Result<(), String> {
    let args = parse_args()?;
    let ocr_cfg = OcrConfig {
        ort_dll: args.ort_dll.clone(),
        model_dir: args.model_dir.clone(),
        intra_threads: args.intra_threads,
        inter_threads: 1,
        use_directml: args.directml,
        text_score: 0.5,
    };

    if args.self_test {
        let mut engine = OcrEngine::new(&ocr_cfg)?;
        engine.warm_reward_ocr()?;
        emit_status("self-test-ok");
        return Ok(());
    }

    let catalog_path = args
        .catalog
        .as_deref()
        .ok_or_else(|| "--catalog required".to_string())?;
    let aliases = Aliases::from_file(catalog_path)?;
    let riven_catalog = match args.riven_catalog.as_deref() {
        Some(p) => Some(CaptureCatalog::from_files(p, None, None)?),
        None => None,
    };

    let mut last_riven: Option<String> = None;
    let mut selection_session = RelicSelectionSession::new();
    let mut engine = OcrEngine::new(&ocr_cfg)?;
    engine.warm_reward_ocr()?;

    let start_instant = Instant::now();
    let now_secs = || start_instant.elapsed().as_secs_f64();

    let mut tail = Tail::new(&args.log, args.replay_log);
    let mut signals = Signals::default();
    let mut confirm = Confirmation::default();
    let mut scheduler = OcrScheduler::new(now_secs());
    let mut capturer = ScreenCapturer::new();
    let mut last_status: Option<&'static str> = None;

    let mut update_status = |code: &'static str| {
        if last_status != Some(code) {
            emit_status(code);
            last_status = Some(code);
        }
    };

    let inbox = if args.once_image.is_some() {
        None
    } else {
        Some(ControlInbox::spawn_stdin())
    };

    while parent_alive(args.parent_pid) {
        let now = now_secs();

        if let Some(ref inbox) = inbox {
            for msg in inbox.poll() {
                match scheduler.on_control(&msg, now, &mut signals) {
                    Some(ControlOutcome::RelicRewardsEnded) => {
                        let mut cap = CaptureRecord::start_stdout();
                        emit_rewards_ended(&mut cap, "game-log");
                    }
                    Some(ControlOutcome::RelicSelectionEnded) => {
                        if let Some(ended) = selection_session.close() {
                            let mut cap = CaptureRecord::start_stdout();
                            emit_selection_event(&mut cap, ended, "ocr");
                        }
                    }
                    None => {}
                }
            }
        }

        for line in tail.poll() {
            match scheduler.on_log_line(&line, now, &mut signals) {
                Some(ControlOutcome::RelicRewardsEnded) => {
                    let mut cap = CaptureRecord::start_stdout();
                    emit_rewards_ended(&mut cap, "game-log");
                }
                Some(ControlOutcome::RelicSelectionEnded) => {
                    if let Some(ended) = selection_session.close() {
                        let mut cap = CaptureRecord::start_stdout();
                        emit_selection_event(&mut cap, ended, "ocr");
                    }
                }
                None => {}
            }
        }

        if !args.inventory_ocr && scheduler.reward_due.is_none() {
            update_status(if args.log.exists() {
                "watching"
            } else {
                "waiting-log"
            });
        }

        let selection_active = selection_session.session_id.is_some();
        let once_mode = args.once_image.is_some();
        let action = if once_mode {
            Some(None) // sentinel for `once`
        } else {
            scheduler
                .next_action(now, selection_active, args.inventory_ocr)
                .map(Some)
        };

        if let Some(maybe_action) = action {
            if let Some(act) = maybe_action {
                scheduler.mark_ran(act, now, selection_active);
            }

            let mut capture = CaptureRecord::start_stdout();
            let settings = match reward_scale_settings(args.menu_scale_config.as_deref()) {
                Ok(s) => s,
                Err(_) => {
                    confirm.previous.clear();
                    update_status("ocr-error");
                    if once_mode {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(100));
                    continue;
                }
            };

            if let Some(ref once_path) = args.once_image {
                let image = match RgbImage::load_file(once_path) {
                    Ok(img) => img,
                    Err(err) => {
                        confirm.previous.clear();
                        update_status("waiting-game");
                        drop(capture);
                        return Err(err);
                    }
                };
                let once_result: Result<(), String> = (|| -> Result<(), String> {
                    let mut lines = engine.reward_ocr(&image, &settings)?;
                    let title_visible =
                        reward_screen_visible_with_scale(&lines, image.height, Some(&settings));
                    let mut cards = reward_cards(
                        &lines,
                        &aliases,
                        image.width,
                        image.height,
                        Some(&settings),
                    );
                    if !title_visible && cards.is_empty() {
                        lines = engine.full_ocr(&image)?;
                        cards = reward_cards(
                            &lines,
                            &aliases,
                            image.width,
                            image.height,
                            Some(&settings),
                        );
                    }
                    let era = relic_selection_era_with_scale(
                        &lines,
                        image.width,
                        image.height,
                        Some(&settings),
                    );
                    if let Some(sel) = selection_session.observe(era.as_deref(), now_secs()) {
                        emit_selection_event(&mut capture, sel, "synthetic-ocr");
                    }
                    emit_riven_events(
                        &mut capture,
                        riven_catalog.as_ref(),
                        &mut last_riven,
                        &lines,
                        image.width,
                        image.height,
                        None,
                        true,
                    );
                    emit_trade_candidates(&mut capture, &lines);
                    if !cards.is_empty()
                        && relic_selection_era_with_scale(
                            &lines,
                            image.width,
                            image.height,
                            Some(&settings),
                        )
                        .is_none()
                    {
                        let sess = format!(
                            "{}-{}",
                            std::process::id(),
                            start_instant.elapsed().as_nanos()
                        );
                        emit_relic_event(&mut capture, Some(&sess), &cards);
                    }
                    Ok(())
                })();
                match once_result {
                    Ok(()) => {
                        update_status(if args.log.exists() {
                            "watching"
                        } else {
                            "waiting-log"
                        });
                    }
                    Err(_) => {
                        confirm.previous.clear();
                        update_status("ocr-error");
                    }
                }
                break;
            }

            let act = maybe_action.unwrap();
            let bounds = match capturer.game_bounds() {
                Ok(b) => b,
                Err(_) => {
                    confirm.previous.clear();
                    update_status("waiting-game");
                    std::thread::sleep(Duration::from_millis(200));
                    continue;
                }
            };

            let step_result: Result<(), String> = (|| -> Result<(), String> {
                match act {
                    ScheduledAction::Reward => {
                        let mut image = capturer.capture_game_roi(&bounds, None)?;
                        if is_dark_frame(&image, 18.0) {
                            scheduler.record_reward_result(false, now_secs(), true);
                            return Ok(());
                        }
                        mask_own_overlays(&mut image, &bounds, None, args.parent_pid);
                        let (lines, cards, used_scale) =
                            engine.recognize_reward_frame(&image, &aliases, &settings)?;
                        let matched = !cards.is_empty()
                            && relic_selection_era_with_scale(
                                &lines,
                                image.width,
                                image.height,
                                Some(&used_scale),
                            )
                            .is_none();
                        if matched {
                            emit_relic_event(
                                &mut capture,
                                scheduler.reward_session.as_deref(),
                                &cards,
                            );
                        }
                        if scheduler.record_reward_result(matched, now_secs(), false) {
                            emit_rewards_ended(&mut capture, "ocr");
                        }
                    }
                    ScheduledAction::Selection => {
                        // Capture STRICTLY the small top-left selection title ROI (never full 4K!).
                        let (x0, y0, x1, y1) = selection_title_crop_rect_for_scale(
                            bounds.width,
                            bounds.height,
                            &settings,
                        );
                        let roi = CaptureRoi {
                            x: x0,
                            y: y0,
                            w: x1.saturating_sub(x0).max(1),
                            h: y1.saturating_sub(y0).max(1),
                        };
                        let mut crop = capturer.capture_game_roi(&bounds, Some(roi))?;
                        mask_own_overlays(&mut crop, &bounds, Some(roi), args.parent_pid);
                        let lines = engine.selection_title_ocr_precrop(&crop, x0, y0)?;
                        let reward_visible =
                            reward_screen_visible_with_scale(&lines, bounds.height, Some(&settings))
                                && !signals.requiem;
                        if reward_visible {
                            if scheduler.reward_session.is_none() {
                                scheduler.open_reward(now_secs(), true);
                            }
                            let mut full_img = capturer.capture_game_roi(&bounds, None)?;
                            if !is_dark_frame(&full_img, 18.0) {
                                mask_own_overlays(&mut full_img, &bounds, None, args.parent_pid);
                                let (reward_lines, cards, used_scale) =
                                    engine.recognize_reward_frame(&full_img, &aliases, &settings)?;
                                let matched = !cards.is_empty()
                                    && relic_selection_era_with_scale(
                                        &reward_lines,
                                        full_img.width,
                                        full_img.height,
                                        Some(&used_scale),
                                    )
                                    .is_none();
                                if matched {
                                    emit_relic_event(
                                        &mut capture,
                                        scheduler.reward_session.as_deref(),
                                        &cards,
                                    );
                                }
                                if scheduler.record_reward_result(matched, now_secs(), false) {
                                    emit_rewards_ended(&mut capture, "ocr");
                                }
                            }
                        }
                        let detected_era = relic_selection_era_with_scale(
                            &lines,
                            bounds.width,
                            bounds.height,
                            Some(&settings),
                        );
                        let effective_era = if reward_visible {
                            detected_era
                        } else {
                            scheduler.resolve_selection_era(detected_era)
                        };
                        let selection =
                            selection_session.observe(effective_era.as_deref(), now_secs());
                        if selection_session.session_id.is_some() {
                            scheduler.selection_next = scheduler
                                .selection_next
                                .min(now_secs() + OcrScheduler::SELECTION_ACTIVE_INTERVAL);
                        }
                        if let Some(ev) = selection {
                            emit_selection_event(&mut capture, ev, "ocr");
                        }
                    }
                    ScheduledAction::Riven => {
                        let mode_hint = scheduler.riven_mode.clone();
                        let (x0, y0, x1, y1) = crop_riven_region_rect(
                            bounds.width,
                            bounds.height,
                            mode_hint.as_deref(),
                        );
                        let roi = CaptureRoi {
                            x: x0,
                            y: y0,
                            w: x1.saturating_sub(x0).max(1),
                            h: y1.saturating_sub(y0).max(1),
                        };
                        let mut crop = capturer.capture_game_roi(&bounds, Some(roi))?;
                        mask_own_overlays(&mut crop, &bounds, Some(roi), args.parent_pid);
                        let mut lines = engine.selection_title_ocr_precrop(&crop, x0, y0)?;
                        let mut found = emit_riven_events(
                            &mut capture,
                            riven_catalog.as_ref(),
                            &mut last_riven,
                            &lines,
                            bounds.width,
                            bounds.height,
                            mode_hint.as_deref(),
                            false,
                        );
                        if !found
                            && matches!(
                                mode_hint.as_deref(),
                                Some("chat" | "chat-riven" | "reroll" | "riven-reroll" | "comparison")
                            )
                        {
                            let mut full_img = capturer.capture_game_roi(&bounds, None)?;
                            mask_own_overlays(&mut full_img, &bounds, None, args.parent_pid);
                            lines = engine.full_ocr(&full_img)?;
                            found = emit_riven_events(
                                &mut capture,
                                riven_catalog.as_ref(),
                                &mut last_riven,
                                &lines,
                                full_img.width,
                                full_img.height,
                                mode_hint.as_deref(),
                                false,
                            );
                        }
                        scheduler.record_riven_result(found, now_secs());
                        emit_trade_candidates(&mut capture, &lines);
                    }
                    ScheduledAction::Inventory => {
                        let mut image = capturer.capture_game_roi(&bounds, None)?;
                        mask_own_overlays(&mut image, &bounds, None, args.parent_pid);
                        let lines = engine.full_ocr(&image)?;
                        let observations =
                            inventory_observations(&lines, &aliases, image.width, image.height);
                        if confirm.accept(observations.clone()) {
                            let mut fields = Map::new();
                            fields.insert("capturedAt".into(), Value::from(timestamp()));
                            fields.insert("source".into(), Value::from("screen-ocr"));
                            fields.insert(
                                "observations".into(),
                                serde_json::to_value(&observations)
                                    .unwrap_or_else(|_| Value::Array(Vec::new())),
                            );
                            capture.emit("inventory", fields);
                        }
                        emit_trade_candidates(&mut capture, &lines);
                    }
                }
                Ok(())
            })();

            match step_result {
                Ok(()) => {
                    update_status(if args.log.exists() {
                        "watching"
                    } else {
                        "waiting-log"
                    });
                }
                Err(err) => {
                    if err.contains("Foreground") || err.contains("game") || err.contains("bounds")
                    {
                        confirm.previous.clear();
                        update_status("waiting-game");
                        std::thread::sleep(Duration::from_millis(200));
                    } else {
                        confirm.previous.clear();
                        update_status("ocr-error");
                    }
                }
            }
        }

        std::thread::sleep(Duration::from_millis(100));
    }

    Ok(())
}

fn main() {
    if let Err(err) = run() {
        eprintln!("myframe-collector error: {err}");
        emit_status("ocr-error");
        std::process::exit(1);
    }
}
