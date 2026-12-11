use crate::AppState;
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Condvar, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};
fn content_lifetime(kind:&str)->Duration{Duration::from_millis(match kind{"game-notification"=>6500,"trade-finished"=>30000,"trade-whisper"=>45000,_=>35000})}
fn lifetime(kind:&str,p:&Preferences)->Duration{if matches!(kind,"relic-rewards"|"relic-recommendations"){Duration::from_secs(p.relic_timeout_seconds as u64)}else{content_lifetime(kind)}}
fn session_start(entries:&mut BTreeMap<String,(String,String,Instant)>,kind:&str,scope:&str,session:&str,now:Instant)->Instant{
    let entry=entries.entry(kind.into()).or_insert_with(||(scope.into(),session.into(),now));
    if entry.0!=scope||entry.1!=session{*entry=(scope.into(),session.into(),now);}
    entry.2
}
const KINDS: &[&str] = &[
    "relic-rewards",
    "relic-recommendations",
    "trade-finished",
    "trade-whisper",
    "riven-chat",
    "riven-reroll",
    "game-notification",
];
const OVERLAY_LABELS: &[&str] = &[
    "overlay-relic-rewards",
    "overlay-relic-recommendations",
    "overlay-trade-finished",
    "overlay-trade-whisper",
    "overlay-riven-chat",
    "overlay-riven-reroll",
    "overlay-game-notification",
];
#[derive(Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct Preferences {
    pub enabled: bool,
    pub relic_rewards: bool,
    pub relic_recommendations: bool,
    pub trade_finished: bool,
    pub trade_whisper: bool,
    pub riven_chat: bool,
    pub riven_reroll: bool,
    pub game_notifications: bool,
    pub show_balances: bool,
    pub copy_rewards: bool,
    pub click_through: bool,
    pub scale: u32,
    pub relic_timeout_seconds: u32,
    #[serde(default)]
    pub positions: BTreeMap<String, [i32; 2]>,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            enabled: true,
            relic_rewards: true,
            relic_recommendations: true,
            trade_finished: true,
            trade_whisper: true,
            riven_chat: true,
            riven_reroll: true,
            game_notifications: true,
            show_balances: true,
            copy_rewards: false,
            click_through: false,
            scale: 100,
            relic_timeout_seconds: 15,
            positions: BTreeMap::new(),
        }
    }
}
impl Preferences {
    fn allows(&self, kind: &str) -> bool {
        self.enabled
            && match kind {
                "relic-rewards" => self.relic_rewards,
                "relic-recommendations" => self.relic_recommendations,
                "trade-finished" => self.trade_finished,
                "trade-whisper" => self.trade_whisper,
                "riven-chat" => self.riven_chat,
                "riven-reroll" => self.riven_reroll,
                "game-notification" => self.game_notifications,
                _ => false,
            }
    }
    fn validate(&self) -> Result<(), String> {
        if !(1..=60).contains(&self.relic_timeout_seconds) {
            return Err(crate::i18n_error::code("OVERLAY_AUTO_HIDE_INVALID"));
        }
        if !(70..=150).contains(&self.scale) {
            return Err(crate::i18n_error::code("OVERLAY_SCALE_INVALID"));
        }
        for (kind, [x, y]) in &self.positions {
            if !KINDS.contains(&kind.as_str()) {
                return Err(crate::i18n_error::code("OVERLAY_POS_INVALID"));
            }
            if !(-32768..=32768).contains(x) || !(-32768..=32768).contains(y) {
                return Err(crate::i18n_error::code("OVERLAY_POS_INVALID"));
            }
        }
        Ok(())
    }
}
#[derive(Clone, Debug, PartialEq, Eq)]
struct AppliedLayout {
    bounds: Option<(i32, i32, i32, i32)>,
    scale: u32,
    custom_offset: Option<[i32; 2]>,
}
fn clamp_position(
    pos: (i32, i32),
    bounds: (i32, i32, i32, i32),
    win_size: (i32, i32),
) -> (i32, i32) {
    let (bx, by, bw, bh) = bounds;
    let (ww, wh) = win_size;
    let max_x = bx + (bw - ww).max(0);
    let max_y = by + (bh - wh).max(0);
    (pos.0.clamp(bx, max_x), pos.1.clamp(by, max_y))
}
fn default_position(
    kind: &str,
    bounds: (i32, i32, i32, i32),
    win_size: (i32, i32),
) -> (i32, i32) {
    let (x, y, gw, gh) = bounds;
    let (pw, ph) = win_size;
    let raw = if kind == "relic-rewards" {
        (
            x + (gw - pw).max(0) / 2,
            y + ((gh as f64 * 0.58) as i32).min((gh - ph).max(0)),
        )
    } else {
        (x + (gw - pw - 24).max(0), y + 50.min((gh - ph).max(0)))
    };
    clamp_position(raw, bounds, win_size)
}
fn resolve_position(
    kind: &str,
    bounds: (i32, i32, i32, i32),
    win_size: (i32, i32),
    custom_offset: Option<[i32; 2]>,
) -> (i32, i32) {
    if let Some([dx, dy]) = custom_offset {
        clamp_position((bounds.0 + dx, bounds.1 + dy), bounds, win_size)
    } else {
        default_position(kind, bounds, win_size)
    }
}
fn should_reposition(
    last: Option<&AppliedLayout>,
    bounds: Option<(i32, i32, i32, i32)>,
    scale: u32,
    custom_offset: Option<[i32; 2]>,
    was_visible: bool,
) -> bool {
    if !was_visible {
        return true;
    }
    match last {
        None => true,
        Some(prev) => {
            prev.bounds != bounds || prev.scale != scale || prev.custom_offset != custom_offset
        }
    }
}
fn logical_to_physical_size(width: f64, height: f64, dpi: f64) -> (i32, i32) {
    ((width * dpi).round() as i32, (height * dpi).round() as i32)
}
fn should_ignore_moved_event(
    visible: bool,
    ignore_cursor_events: bool,
    pos: (i32, i32),
    programmatic: Option<(i32, i32)>,
) -> bool {
    if !visible || ignore_cursor_events {
        return true;
    }
    programmatic.is_some_and(|(px, py)| (pos.0 - px).abs() <= 2 && (pos.1 - py).abs() <= 2)
}
fn persist_preferences(db: &rusqlite::Connection, preferences: &Preferences) -> Result<(), String> {
    preferences.validate()?;
    db.execute(
        "INSERT INTO settings(key,value)VALUES('overlay_preferences',?1)ON CONFLICT(key)DO UPDATE SET value=excluded.value",
        [serde_json::to_string(preferences).map_err(|e| e.to_string())?],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}
#[derive(Clone)]
struct Content {
    payload: Value,
    scope: String,
    created: Instant,
    preview: bool,
}
const RELIC_MANUAL_DISMISS_COOLDOWN: Duration = Duration::from_secs(30);
const RELIC_CLOSE_OCR_SUPPRESS: Duration = Duration::from_secs(6);
#[derive(Default)]
struct RelicSelection {
    scope: String,
    session: String,
    era: String,
    evidence: String,
    dismissed: bool,
    manual_dismiss_until: Option<Instant>,
    dismissed_scope: String,
    dismissed_era: String,
    ocr_suppress_until: Option<Instant>,
    ocr_suppress_scope: String,
}
impl RelicSelection {
    #[cfg(test)]
    fn accept(&mut self, scope: &str, session: &str, era: &str) -> bool {
        self.accept_at(scope, session, era, Instant::now())
    }
    #[cfg(test)]
    fn accept_at(&mut self, scope: &str, session: &str, era: &str, now: Instant) -> bool {
        self.accept_with_evidence_at(scope, session, era, "selection-title-ocr", now)
    }
    fn accept_with_evidence_at(
        &mut self,
        scope: &str,
        session: &str,
        era: &str,
        evidence: &str,
        now: Instant,
    ) -> bool {
        if let Some(until) = self.manual_dismiss_until {
            if now < until
                && self.dismissed_scope == scope
                && (self.dismissed_era.is_empty() || self.dismissed_era == era)
            {
                return false;
            }
            self.manual_dismiss_until = None;
            self.dismissed_scope.clear();
            self.dismissed_era.clear();
        }
        if evidence == "game-log" {
            self.ocr_suppress_until = None;
            self.ocr_suppress_scope.clear();
        } else if let Some(until) = self.ocr_suppress_until {
            if now < until
                && (self.ocr_suppress_scope.is_empty() || self.ocr_suppress_scope == scope)
            {
                return false;
            }
            self.ocr_suppress_until = None;
            self.ocr_suppress_scope.clear();
        }
        if self.scope != scope || self.session != session || self.era != era {
            self.scope = scope.into();
            self.session = session.into();
            self.era = era.into();
            self.evidence = evidence.into();
            self.dismissed = false;
        }
        !self.dismissed
    }
    fn dismiss_at(&mut self, scope: Option<&str>, era: Option<&str>, now: Instant) {
        self.dismissed = true;
        let (resolved_scope, resolved_era) = match scope.filter(|s| !s.is_empty()) {
            Some(s) => {
                let e = era
                    .filter(|e| !e.is_empty())
                    .or_else(|| {
                        (self.scope == s && !self.era.is_empty()).then_some(self.era.as_str())
                    })
                    .unwrap_or("");
                (s, e)
            }
            None if !self.scope.is_empty() => (self.scope.as_str(), self.era.as_str()),
            None => return,
        };
        self.dismissed_scope = resolved_scope.to_owned();
        self.dismissed_era = resolved_era.to_owned();
        self.manual_dismiss_until = Some(now + RELIC_MANUAL_DISMISS_COOLDOWN);
    }
    fn close_from_game_at(&mut self, scope: Option<&str>, now: Instant) {
        let resolved_scope = scope
            .filter(|s| !s.is_empty())
            .or_else(|| (!self.scope.is_empty()).then_some(self.scope.as_str()))
            .unwrap_or("")
            .to_owned();
        self.scope.clear();
        self.session.clear();
        self.era.clear();
        self.evidence.clear();
        self.dismissed = false;
        self.ocr_suppress_scope = resolved_scope;
        self.ocr_suppress_until = Some(now + RELIC_CLOSE_OCR_SUPPRESS);
        if self.manual_dismiss_until.is_some_and(|until| now >= until) {
            self.manual_dismiss_until = None;
            self.dismissed_scope.clear();
            self.dismissed_era.clear();
        }
    }
    fn end_session_at(&mut self, scope: &str, session: &str, now: Instant) -> bool {
        if self.scope != scope
            || (self.session != session && self.evidence != "selection-title-ocr")
        {
            return false;
        }
        self.scope.clear();
        self.session.clear();
        self.era.clear();
        self.evidence.clear();
        self.dismissed = false;
        if self.manual_dismiss_until.is_some_and(|until| now >= until) {
            self.manual_dismiss_until = None;
            self.dismissed_scope.clear();
            self.dismissed_era.clear();
        }
        true
    }
}
pub struct Service {
    preferences: Mutex<Preferences>,
    content: Mutex<BTreeMap<String, Content>>,
    stopped: AtomicBool,
    errors: Mutex<BTreeMap<String, String>>,
    relic_selection: Mutex<RelicSelection>,
    relic_deadlines: Mutex<BTreeMap<String, (String, String, Instant)>>,
    applied_layouts: Mutex<BTreeMap<String, AppliedLayout>>,
    programmatic_positions: Mutex<BTreeMap<String, (i32, i32)>>,
    pending_positions: Mutex<BTreeMap<String, [i32; 2]>>,
    wakeup: (Mutex<u64>, Condvar),
}
fn read(db: &rusqlite::Connection) -> Result<Preferences, String> {
    let s: Option<String> = db
        .query_row(
            "SELECT value FROM settings WHERE key='overlay_preferences'",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let p: Preferences = s
        .map(|s| serde_json::from_str(&s).map_err(|e| e.to_string()))
        .unwrap_or_else(|| Ok(Default::default()))?;
    p.validate()?;
    Ok(p)
}
impl Service {
    pub fn new(db: &rusqlite::Connection) -> Result<Self, String> {
        Ok(Self {
            preferences: Mutex::new(read(db)?),
            content: Mutex::new(BTreeMap::new()),
            stopped: AtomicBool::new(false),
            errors: Mutex::new(BTreeMap::new()),
            relic_selection: Mutex::new(Default::default()),
            relic_deadlines: Mutex::new(Default::default()),
            applied_layouts: Mutex::new(BTreeMap::new()),
            programmatic_positions: Mutex::new(BTreeMap::new()),
            pending_positions: Mutex::new(BTreeMap::new()),
            wakeup: (Mutex::new(0), Condvar::new()),
        })
    }
    #[allow(dead_code)]
    pub fn save_position(
        &self,
        db: &rusqlite::Connection,
        kind: &str,
        offset: Option<[i32; 2]>,
    ) -> Result<Preferences, String> {
        if !KINDS.contains(&kind) {
            return Err(crate::i18n_error::code("OVERLAY_UNKNOWN"));
        }
        let mut prefs = self
            .preferences
            .lock()
            .map_err(|_| crate::i18n_error::code("OVERLAY_LOCK_FAILED"))?;
        let mut next = prefs.clone();
        match offset {
            Some(pos) => {
                next.positions.insert(kind.to_string(), pos);
            }
            None => {
                next.positions.remove(kind);
            }
        }
        persist_preferences(db, &next)?;
        *prefs = next.clone();
        if let Ok(mut pending) = self.pending_positions.lock() {
            pending.remove(kind);
        }
        if let Ok(mut layouts) = self.applied_layouts.lock() {
            layouts.remove(kind);
        }
        Ok(next)
    }
    #[allow(dead_code)]
    pub fn reset_positions(&self, db: &rusqlite::Connection) -> Result<Preferences, String> {
        let mut prefs = self
            .preferences
            .lock()
            .map_err(|_| crate::i18n_error::code("OVERLAY_LOCK_FAILED"))?;
        let mut next = prefs.clone();
        next.positions.clear();
        persist_preferences(db, &next)?;
        *prefs = next.clone();
        if let Ok(mut pending) = self.pending_positions.lock() {
            pending.clear();
        }
        if let Ok(mut layouts) = self.applied_layouts.lock() {
            layouts.clear();
        }
        Ok(next)
    }
    fn set_preferences_locked(
        &self,
        db: &rusqlite::Connection,
        preferences: &Preferences,
    ) -> Result<Preferences, String> {
        let mut prefs = self
            .preferences
            .lock()
            .map_err(|_| crate::i18n_error::code("OVERLAY_LOCK_FAILED"))?;
        persist_preferences(db, preferences)?;
        *prefs = preferences.clone();
        if let Ok(mut pending) = self.pending_positions.lock() {
            pending.clear();
        }
        if let Ok(mut layouts) = self.applied_layouts.lock() {
            layouts.retain(|kind, layout| {
                layout.custom_offset == preferences.positions.get(kind).copied()
            });
        }
        Ok(preferences.clone())
    }
    fn notify_worker(&self) {
        if let Ok(mut seq) = self.wakeup.0.lock() {
            *seq = seq.wrapping_add(1);
            self.wakeup.1.notify_all();
        }
    }
    pub fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        self.notify_worker();
    }
    pub fn show(
        &self,
        app: &tauri::AppHandle,
        kind: &str,
        payload: Value,
        preview: bool,
    ) -> Result<(), String> {
        if !KINDS.contains(&kind) {
            return Err(crate::i18n_error::code("OVERLAY_UNKNOWN"));
        }
        let scope = payload["accountScope"]
            .as_str()
            .ok_or_else(|| crate::i18n_error::code("OVERLAY_ACCOUNT_MISSING"))?
            .to_owned();
        if payload.to_string().len() > 65536 {
            return Err(crate::i18n_error::code("OVERLAY_DATA_TOO_LARGE"));
        }
        let preferences = self
            .preferences
            .lock()
            .map_err(|_| crate::i18n_error::code("OVERLAY_LOCK_FAILED"))?
            .clone();
        if !preview && !preferences.allows(kind) {
            return Ok(());
        }
        if kind=="relic-recommendations"&&!preview{
            let session=payload["selectionSession"].as_str().ok_or_else(|| crate::i18n_error::code("OVERLAY_RELIC_SESSION_MISSING"))?;
            let era=payload["era"].as_str().ok_or_else(|| crate::i18n_error::code("OVERLAY_RELIC_SESSION_MISSING"))?;
            let evidence=payload["eraEvidence"].as_str().unwrap_or("");
            if !self.relic_selection.lock().map_err(|_|crate::i18n_error::code("OVERLAY_LOCK_FAILED"))?.accept_with_evidence_at(&scope,session,era,evidence,Instant::now()){return Ok(());}
        }
        let mut created=Instant::now();
        if !preview && matches!(kind,"relic-rewards"|"relic-recommendations"){
            let field=if kind=="relic-rewards"{"rewardSession"}else{"selectionSession"};
            let session=payload[field].as_str().unwrap_or("legacy-session");
            let mut deadlines=self.relic_deadlines.lock().map_err(|_|crate::i18n_error::code("OVERLAY_LOCK_FAILED"))?;
            created=session_start(&mut deadlines,kind,&scope,session,created);
            if created.elapsed()>=lifetime(kind,&preferences){return Ok(());}
        }
        let mut contents = self.content.lock().map_err(|_| crate::i18n_error::code("OVERLAY_LOCK_FAILED"))?;
        if kind == "relic-recommendations" {
            contents.remove("relic-rewards");
        }
        if kind=="game-notification" && !preview && contents.get(kind).is_some_and(|c|c.scope==scope && c.payload["id"]==payload["id"]){return Ok(());}
        contents.insert(
            kind.into(),
            Content {
                payload,
                scope,
                created,
                preview,
            },
        );
        drop(contents);
        self.notify_worker();
        let _ = app.emit_to(format!("overlay-{kind}"), "overlay-content-updated", ());
        Ok(())
    }
    fn clear_overlay_state(&self, kind: &str) {
        if let Ok(mut contents) = self.content.lock() {
            contents.remove(kind);
        }
        if let Ok(mut layouts) = self.applied_layouts.lock() {
            layouts.remove(kind);
        }
        if let Ok(mut positions) = self.programmatic_positions.lock() {
            positions.remove(kind);
        }
        if let Ok(mut deadlines) = self.relic_deadlines.lock() {
            deadlines.remove(kind);
        }
    }
    fn clear_dismissed_state_at(&self, kind: &str, now: Instant) {
        let (is_preview, relic_ctx) = self
            .content
            .lock()
            .ok()
            .and_then(|contents| {
                contents.get(kind).map(|c| {
                    if c.preview {
                        (true, None)
                    } else if kind == "relic-recommendations" {
                        (
                            false,
                            Some((
                                c.scope.clone(),
                                c.payload["era"].as_str().unwrap_or("").to_owned(),
                            )),
                        )
                    } else {
                        (false, None)
                    }
                })
            })
            .unwrap_or((false, None));
        if kind == "relic-recommendations" && !is_preview {
            if let Ok(mut selection) = self.relic_selection.lock() {
                let (scope, era) = match relic_ctx.as_ref() {
                    Some((s, e)) => (Some(s.as_str()), Some(e.as_str())),
                    None => (None, None),
                };
                selection.dismiss_at(scope, era, now);
            }
        }
        self.clear_overlay_state(kind);
    }
    fn close_relic_selection_state_at(&self, now: Instant) {
        let content_scope = self
            .content
            .lock()
            .ok()
            .and_then(|contents| {
                contents
                    .get("relic-recommendations")
                    .filter(|c| !c.preview)
                    .map(|c| c.scope.clone())
            });
        let is_preview = self
            .content
            .lock()
            .ok()
            .is_some_and(|contents| {
                contents
                    .get("relic-recommendations")
                    .is_some_and(|c| c.preview)
            });
        if is_preview {
            return;
        }
        if let Ok(mut selection) = self.relic_selection.lock() {
            selection.close_from_game_at(content_scope.as_deref(), now);
        }
        self.clear_overlay_state("relic-recommendations");
    }
    pub fn dismiss(&self, app: &tauri::AppHandle, kind: &str) {
        self.clear_dismissed_state_at(kind, Instant::now());
        let label = format!("overlay-{kind}");
        let app_handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(window) = app_handle.get_webview_window(&label) {
                if window.label() == "overlay-trade-finished"
                    && window.is_visible().unwrap_or(false)
                {
                    let _ = app_handle.emit_to("overlay-trade-finished", "trade-auto-cancel", ());
                }
                hide_overlay_window(&window);
            }
        });
    }
    pub fn close_relic_selection(&self, app: &tauri::AppHandle) {
        self.close_relic_selection_state_at(Instant::now());
        let app_handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(window) = app_handle.get_webview_window("overlay-relic-recommendations") {
                hide_overlay_window(&window);
            }
        });
    }
    pub fn end_relic_selection(&self, app: &tauri::AppHandle, scope: &str, session: &str) {
        let ended = match self.relic_selection.lock() {
            Ok(mut selection) => selection.end_session_at(scope, session, Instant::now()),
            Err(_) => return,
        };
        if !ended {
            return;
        }
        self.clear_overlay_state("relic-recommendations");
        let app_handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(window) = app_handle.get_webview_window("overlay-relic-recommendations") {
                hide_overlay_window(&window);
            }
        });
    }
    fn flush_pending_positions(
        &self,
        db: &crate::store::Store,
        drained_positions: BTreeMap<String, [i32; 2]>,
    ) {
        if drained_positions.is_empty() {
            return;
        }
        let committed_positions = {
            let mut prefs = self
                .preferences
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            let mut next = prefs.clone();
            let mut updated = Vec::new();
            for (kind, offset) in drained_positions {
                if next.positions.get(&kind).copied() != Some(offset) {
                    next.positions.insert(kind.clone(), offset);
                    updated.push((kind, offset));
                }
            }
            if !updated.is_empty() && next.validate().is_ok() && persist_preferences(&db.db, &next).is_ok() {
                *prefs = next;
                updated
            } else {
                Vec::new()
            }
        };
        if !committed_positions.is_empty() {
            if let Ok(mut layouts) = self.applied_layouts.lock() {
                for (kind, offset) in committed_positions {
                    if let Some(layout) = layouts.get_mut(&kind) {
                        layout.custom_offset = Some(offset);
                    }
                }
            }
        }
    }
    pub fn start(self: &Arc<Self>, app: tauri::AppHandle) {
        let service = Arc::clone(self);
        std::thread::spawn(move || {
            while !service.stopped.load(Ordering::SeqCst) {
                if let Ok(guard) = service.wakeup.0.lock() {
                    let _ = service.wakeup.1.wait_timeout(guard, Duration::from_millis(250));
                } else {
                    std::thread::sleep(Duration::from_millis(250));
                }
                if service.stopped.load(Ordering::SeqCst) {
                    break;
                }
                let has_pending_positions = !service
                    .pending_positions
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .is_empty();
                if has_pending_positions {
                    if let Ok(db) = app.state::<AppState>().0.lock() {
                        let drained_positions = {
                            let mut pending = service
                                .pending_positions
                                .lock()
                                .unwrap_or_else(|e| e.into_inner());
                            std::mem::take(&mut *pending)
                        };
                        service.flush_pending_positions(&db, drained_positions);
                    }
                }
                let has_content = !service
                    .content
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .is_empty();
                let has_visible_window = OVERLAY_LABELS.iter().any(|label| {
                    app.get_webview_window(label)
                        .is_some_and(|w| w.is_visible().unwrap_or(false))
                });
                if !has_content && !has_visible_window {
                    continue;
                }
                let active = app
                    .state::<AppState>()
                    .0
                    .lock()
                    .ok()
                    .and_then(|db| db.active_scope().ok());
                let preferences = service
                    .preferences
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .clone();
                let notice_settings=app.try_state::<Arc<crate::world::WorldService>>().and_then(|world|world.try_notice_status());
                let game = crate::world_notify::game_foreground();
                let foreground = game == Some(true)
                    || game.is_some()
                        && KINDS
                            .iter()
                            .filter_map(|kind| app.get_webview_window(&format!("overlay-{kind}")))
                            .any(|w| w.is_focused().unwrap_or(false));
                {
                    let mut contents = service.content.lock().unwrap_or_else(|e| e.into_inner());
                    contents.retain(|kind, c| {
                        active.as_deref() == Some(c.scope.as_str())
                            && c.created.elapsed()
                                < lifetime(kind,&preferences)
                            && (c.preview || preferences.allows(kind))
                            && (kind!="game-notification" || c.preview || notice_settings.as_ref().is_none_or(|status|crate::world::overlay_notice_allowed(c.payload["noticeKind"].as_str().unwrap_or(""),c.payload["id"].as_str().unwrap_or(""),status)))
                    });
                }
                let app_handle = app.clone();
                let service_main = Arc::clone(&service);
                let _ = app.run_on_main_thread(move || {
                    let bounds = game_bounds();
                    for kind in KINDS {
                        let label = format!("overlay-{kind}");
                        let content = service_main
                            .content
                            .lock()
                            .unwrap_or_else(|e| e.into_inner())
                            .get(*kind)
                            .cloned();
                        let show = content
                            .as_ref()
                            .is_some_and(|c| c.created.elapsed()<lifetime(kind,&preferences) && (c.preview || foreground && preferences.allows(kind)));
                        if !show {
                            service_main
                                .applied_layouts
                                .lock()
                                .unwrap_or_else(|e| e.into_inner())
                                .remove(*kind);
                            service_main
                                .programmatic_positions
                                .lock()
                                .unwrap_or_else(|e| e.into_inner())
                                .remove(*kind);
                            if let Some(w) = app_handle.get_webview_window(&label) {
                                if w.label() == "overlay-trade-finished"
                                    && w.is_visible().unwrap_or(false)
                                {
                                    let _ = app_handle.emit_to("overlay-trade-finished", "trade-auto-cancel", ());
                                    if content.as_ref().is_some_and(|c| !c.preview && c.created.elapsed() >= Duration::from_secs(3)) {
                                        service_main
                                            .content
                                            .lock()
                                            .unwrap_or_else(|e| e.into_inner())
                                            .remove(*kind);
                                    }
                                }
                                hide_overlay_window(&w);
                            }
                            continue;
                        }
                        let scale = preferences.scale as f64 / 100.;
                        let (width, height) = match *kind {
                            "relic-rewards" => (1000., 296.),
                            "relic-recommendations" => (760., 390.),
                            "trade-finished" => (444., 296.),
                            "trade-whisper" => (416., 188.),
                            "riven-reroll" => (850., 510.),
                            "riven-chat" => (450., 480.),
                            "game-notification" => (352., 128.),
                            _ => (444., 296.),
                        };
                        if app_handle.get_webview_window(&label).is_none() {
                            match tauri::WebviewWindowBuilder::new(
                                &app_handle,
                                &label,
                                tauri::WebviewUrl::App(format!("index.html?overlay={kind}").into()),
                            )
                            .title("TennoLedger · 游戏覆盖层")
                            .inner_size(width * scale, height * scale)
                            .decorations(false)
                            .transparent(true)
                            .always_on_top(true)
                            .skip_taskbar(true)
                            .resizable(false)
                            .focused(false)
                            .visible(false)
                            .build()
                            {
                                Ok(window) => {
                                    apply_no_activate(&window);
                                    let weak = Arc::downgrade(&service_main);
                                    let event_kind = kind.to_string();
                                    let tracked_window = window.clone();
                                    window.on_window_event(move |event| match event {
                                        tauri::WindowEvent::CloseRequested { .. } => {
                                            if let Some(service) = weak.upgrade() {
                                                service.clear_dismissed_state_at(
                                                    &event_kind,
                                                    Instant::now(),
                                                );
                                            }
                                        }
                                        tauri::WindowEvent::Moved(pos) => {
                                            if !tracked_window.is_visible().unwrap_or(false) {
                                                return;
                                            }
                                            if let Some(service) = weak.upgrade() {
                                                let is_preview = service
                                                    .content
                                                    .lock()
                                                    .unwrap_or_else(|e| e.into_inner())
                                                    .get(&event_kind)
                                                    .is_some_and(|c| c.preview);
                                                let click_through = service
                                                    .preferences
                                                    .lock()
                                                    .unwrap_or_else(|e| e.into_inner())
                                                    .click_through;
                                                let ignore_cursor =
                                                    (click_through || event_kind == "game-notification")
                                                        && !is_preview;
                                                let programmatic = service
                                                    .programmatic_positions
                                                    .lock()
                                                    .unwrap_or_else(|e| e.into_inner())
                                                    .get(&event_kind)
                                                    .copied();
                                                if should_ignore_moved_event(
                                                    true,
                                                    ignore_cursor,
                                                    (pos.x, pos.y),
                                                    programmatic,
                                                ) {
                                                    return;
                                                }
                                                let ref_bounds = service
                                                    .applied_layouts
                                                    .lock()
                                                    .unwrap_or_else(|e| e.into_inner())
                                                    .get(&event_kind)
                                                    .and_then(|layout| layout.bounds)
                                                    .or_else(|| {
                                                        tracked_window
                                                            .current_monitor()
                                                            .ok()
                                                            .flatten()
                                                            .map(|m| {
                                                                (
                                                                    m.position().x,
                                                                    m.position().y,
                                                                    m.size().width as i32,
                                                                    m.size().height as i32,
                                                                )
                                                            })
                                                    });
                                                if let Some(rb) = ref_bounds {
                                                    let win_size = tracked_window
                                                        .outer_size()
                                                        .map_or((0, 0), |s| {
                                                            (s.width as i32, s.height as i32)
                                                        });
                                                    let clamped = clamp_position(
                                                        (pos.x, pos.y),
                                                        rb,
                                                        win_size,
                                                    );
                                                    let offset =
                                                        [clamped.0 - rb.0, clamped.1 - rb.1];
                                                    service
                                                        .pending_positions
                                                        .lock()
                                                        .unwrap_or_else(|e| e.into_inner())
                                                        .insert(event_kind.clone(), offset);
                                                }
                                            }
                                        }
                                        _ => {}
                                    });
                                    service_main
                                        .errors
                                        .lock()
                                        .unwrap_or_else(|e| e.into_inner())
                                        .remove(*kind);
                                }
                                Err(error) => {
                                    service_main
                                        .errors
                                        .lock()
                                        .unwrap_or_else(|e| e.into_inner())
                                        .insert(kind.to_string(), error.to_string());
                                    service_main
                                        .content
                                        .lock()
                                        .unwrap_or_else(|e| e.into_inner())
                                        .remove(*kind);
                                    continue;
                                }
                            }
                        }
                        if let Some(w) = app_handle.get_webview_window(&label) {
                            let _ = w.set_ignore_cursor_events(
                                (preferences.click_through || *kind=="game-notification")
                                    && !content.as_ref().is_some_and(|c| c.preview),
                            );
                            apply_no_activate(&w);
                            let was_visible = w.is_visible().unwrap_or(false);
                            let custom_offset = preferences.positions.get(*kind).copied();
                            let last_layout = service_main
                                .applied_layouts
                                .lock()
                                .unwrap_or_else(|e| e.into_inner())
                                .get(*kind)
                                .cloned();
                            let effective_bounds = bounds.or_else(|| {
                                if custom_offset.is_some() {
                                    w.current_monitor().ok().flatten().map(|m| {
                                        (
                                            m.position().x,
                                            m.position().y,
                                            m.size().width as i32,
                                            m.size().height as i32,
                                        )
                                    })
                                } else {
                                    None
                                }
                            });
                            if should_reposition(
                                last_layout.as_ref(),
                                effective_bounds,
                                preferences.scale,
                                custom_offset,
                                was_visible,
                            ) {
                                let mut target = tauri::LogicalSize {
                                    width: width * scale,
                                    height: height * scale,
                                };
                                let dpi = w.scale_factor().unwrap_or(1.);
                                if let Some((_, _, gw, gh)) = effective_bounds {
                                    target.width =
                                        target.width.min((gw as f64 / dpi - 16.).max(160.));
                                    target.height =
                                        target.height.min((gh as f64 / dpi - 16.).max(100.));
                                }
                                let _ = w.set_size(target);
                                if let Some(rb) = effective_bounds {
                                    let (physical_width, physical_height) =
                                        logical_to_physical_size(target.width, target.height, dpi);
                                    let (px, py) = resolve_position(
                                        kind,
                                        rb,
                                        (physical_width, physical_height),
                                        custom_offset,
                                    );
                                    service_main
                                        .programmatic_positions
                                        .lock()
                                        .unwrap_or_else(|e| e.into_inner())
                                        .insert((*kind).to_string(), (px, py));
                                    let _ =
                                        w.set_position(tauri::PhysicalPosition { x: px, y: py });
                                } else if content.as_ref().is_some_and(|c| c.preview) {
                                    let _ = w.center();
                                    if let Ok(pos) = w.outer_position() {
                                        service_main
                                            .programmatic_positions
                                            .lock()
                                            .unwrap_or_else(|e| e.into_inner())
                                            .insert((*kind).to_string(), (pos.x, pos.y));
                                    }
                                }
                                service_main
                                    .applied_layouts
                                    .lock()
                                    .unwrap_or_else(|e| e.into_inner())
                                    .insert(
                                        (*kind).to_string(),
                                        AppliedLayout {
                                            bounds: effective_bounds,
                                            scale: preferences.scale,
                                            custom_offset,
                                        },
                                    );
                            }
                            if !was_visible {
                                apply_no_activate(&w);
                                if let Err(error) = show_without_activating(&w) {
                                    service_main
                                        .errors
                                        .lock()
                                        .unwrap_or_else(|e| e.into_inner())
                                        .insert(kind.to_string(), error.to_string());
                                }
                            }
                        }
                    }
                });
            }
        });
    }
}
fn with_no_activate_ex_style(existing: isize) -> isize {
    const WS_EX_NOACTIVATE_BITS: isize = 0x0800_0000;
    existing | WS_EX_NOACTIVATE_BITS
}

#[cfg(windows)]
fn apply_no_activate(window: &tauri::WebviewWindow) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, SWP_FRAMECHANGED,
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER,
    };
    let Ok(raw_hwnd) = window.hwnd() else {
        return;
    };
    let hwnd = HWND(raw_hwnd.0);
    unsafe {
        let current = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let next = with_no_activate_ex_style(current);
        if next != current {
            let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next);
            let _ = SetWindowPos(
                hwnd,
                None,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }
    }
}

#[cfg(not(windows))]
fn apply_no_activate(_window: &tauri::WebviewWindow) {}

#[cfg(windows)]
fn show_without_activating(window: &tauri::WebviewWindow) -> Result<(), String> {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE};
    if let Ok(raw_hwnd) = window.hwnd() {
        unsafe {
            let _ = ShowWindow(HWND(raw_hwnd.0), SW_SHOWNOACTIVATE);
        }
        return Ok(());
    }
    window.show().map_err(|e| e.to_string())
}

#[cfg(not(windows))]
fn show_without_activating(window: &tauri::WebviewWindow) -> Result<(), String> {
    window.show().map_err(|e| e.to_string())
}

#[cfg(windows)]
fn hide_overlay_window(window: &tauri::WebviewWindow) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
    let _ = window.hide();
    if let Ok(raw_hwnd) = window.hwnd() {
        unsafe {
            let _ = ShowWindow(HWND(raw_hwnd.0), SW_HIDE);
        }
    }
}

#[cfg(not(windows))]
fn hide_overlay_window(window: &tauri::WebviewWindow) {
    let _ = window.hide();
}

#[cfg(windows)]
fn game_bounds() -> Option<(i32, i32, i32, i32)> {
    #[repr(C)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }
    #[link(name = "user32")]
    extern "system" {
        fn GetForegroundWindow() -> *mut std::ffi::c_void;
        fn GetWindowRect(w: *mut std::ffi::c_void, r: *mut Rect) -> i32;
    }
    if crate::world_notify::game_foreground() != Some(true) {
        return None;
    }
    let mut r = Rect {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    unsafe {
        if GetWindowRect(GetForegroundWindow(), &mut r) == 0 {
            return None;
        }
    }
    Some((r.left, r.top, r.right - r.left, r.bottom - r.top))
}
#[cfg(not(windows))]
fn game_bounds() -> Option<(i32, i32, i32, i32)> {
    None
}
#[tauri::command]
pub fn overlay_preferences(service: tauri::State<Arc<Service>>) -> Preferences {
    service
        .preferences
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}
#[tauri::command]
pub async fn overlay_set_preferences(
    preferences: Preferences,
    app: tauri::AppHandle,
) -> Result<Preferences, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let service = app.state::<Arc<Service>>();
        let db = state.0.lock().map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
        service.set_preferences_locked(&db.db, &preferences)
    })
    .await
    .map_err(|_| crate::i18n_error::code("OVERLAY_TASK_FAILED"))?
}
#[tauri::command]
pub async fn overlay_content(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<Value, String> {
    let kind = window
        .label()
        .strip_prefix("overlay-")
        .filter(|kind| KINDS.contains(kind))
        .ok_or_else(|| crate::i18n_error::code("OVERLAY_NOT_OVERLAY_WINDOW"))?
        .to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let service = app.state::<Arc<Service>>();
        let scope = state
            .0
            .lock()
            .map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?
            .active_scope()?;
        let c = service
            .content
            .lock()
            .map_err(|_| crate::i18n_error::code("OVERLAY_LOCK_FAILED"))?
            .get(&kind)
            .filter(|c| c.scope == scope)
            .cloned();
        let preferences = service
            .preferences
            .lock()
            .map_err(|_| crate::i18n_error::code("OVERLAY_LOCK_FAILED"))?
            .clone();
        let game = crate::world_notify::game_foreground();
        let active = preferences.allows(&kind)
            && (game == Some(true) || game.is_some() && window.is_focused().unwrap_or(false))
            && c.as_ref().is_some_and(|c| {
                !c.preview && c.created.elapsed() < lifetime(&kind, &preferences)
            });
        Ok(
            json!({"expiresInMs":c.as_ref().map(|c|lifetime(&kind,&preferences).saturating_sub(c.created.elapsed()).as_millis() as u64),"kind":kind,"active":active,"visible":window.is_visible().unwrap_or(false),"preferences":preferences,"payload":c.as_ref().map(|c|&c.payload),"preview":c.as_ref().is_some_and(|c|c.preview)}),
        )
    })
    .await
    .map_err(|_| crate::i18n_error::code("OVERLAY_TASK_FAILED"))?
}
#[tauri::command]
pub async fn overlay_touch(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<(), String> {
    let kind = window
        .label()
        .strip_prefix("overlay-")
        .filter(|kind| KINDS.contains(kind))
        .ok_or_else(|| crate::i18n_error::code("OVERLAY_NOT_OVERLAY_WINDOW"))?
        .to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let service = app.state::<Arc<Service>>();
        let scope = state
            .0
            .lock()
            .map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?
            .active_scope()?;
        if let Some(content) = service
            .content
            .lock()
            .map_err(|_| crate::i18n_error::code("OVERLAY_LOCK_FAILED"))?
            .get_mut(&kind)
            .filter(|c| c.scope == scope)
        {
            if !matches!(
                kind.as_str(),
                "game-notification" | "relic-rewards" | "relic-recommendations"
            ) {
                content.created = Instant::now();
            }
        }
        Ok(())
    })
    .await
    .map_err(|_| crate::i18n_error::code("OVERLAY_TASK_FAILED"))?
}
#[tauri::command]
pub fn overlay_close(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    service: tauri::State<Arc<Service>>,
) -> Result<(), String> {
    let kind = window
        .label()
        .strip_prefix("overlay-")
        .filter(|kind| KINDS.contains(kind))
        .ok_or_else(|| crate::i18n_error::code("OVERLAY_NOT_OVERLAY_WINDOW"))?;
    service.dismiss(&app, kind);
    Ok(())
}
#[tauri::command]
pub fn overlay_open_market(
    event_id: String,
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    service: tauri::State<Arc<Service>>,
) -> Result<(), String> {
    if window.label() != "overlay-trade-finished" || event_id.len() > 100 {
        return Err(crate::i18n_error::code("OVERLAY_TRADE_ID_INVALID"));
    }
    service.dismiss(&app, "trade-finished");
    if let Some(main) = app.get_webview_window("main") {
        main.show().map_err(|e| e.to_string())?;
        main.set_focus().map_err(|e| e.to_string())?;
    }
    app.emit_to("main", "open-trade-finish", json!({"eventId":event_id}))
        .map_err(|e| e.to_string())
}
#[tauri::command]
pub fn overlay_dismiss_notifications(app:tauri::AppHandle,service:tauri::State<Arc<Service>>)->Result<(),String>{service.dismiss(&app,"game-notification");Ok(())}
#[tauri::command]
pub fn overlay_status(service: tauri::State<Arc<Service>>) -> BTreeMap<String, String> {
    service
        .errors
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}
#[tauri::command]
pub async fn overlay_preview(
    kind: String,
    app: tauri::AppHandle,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let service = app.state::<Arc<Service>>();
        let scope = state
            .0
            .lock()
            .map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?
            .active_scope()?;
        let samples: Value = serde_json::from_str(include_str!("../../public/qa/overlay-preview.json"))
            .map_err(|e| e.to_string())?;
        let mut payload = samples
            .get(&kind)
            .cloned()
            .ok_or_else(|| crate::i18n_error::code("OVERLAY_UNKNOWN"))?;
        payload["accountScope"] = json!(scope);
        payload["capturedAt"] = json!(chrono::Utc::now().to_rfc3339());
        service.show(&app, &kind, payload, true)
    })
    .await
    .map_err(|_| crate::i18n_error::code("OVERLAY_TASK_FAILED"))?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recommendation_heartbeat_respects_close_but_new_visit_or_era_reopens(){
        let mut s=RelicSelection::default();
        assert!(s.accept("a","visit1","Meso"));s.dismissed=true;
        assert!(!s.accept("a","visit1","Meso"));
        assert!(s.accept("a","visit1","Axi"));s.dismissed=true;
        assert!(s.accept("a","visit2","Meso"));s.dismissed=true;
        assert!(s.accept("b","visit2","Meso"));
    }
    #[test]
    fn relic_deadline_does_not_extend_on_ocr_refresh_and_old_settings_default_to_fifteen(){
        let p:Preferences=serde_json::from_str("{}").unwrap();
        assert_eq!(lifetime("relic-rewards",&p),Duration::from_secs(15));
        assert_eq!(lifetime("relic-recommendations",&p),Duration::from_secs(15));
        assert!(p.positions.is_empty());
        let start=Instant::now();let mut entries=BTreeMap::new();
        assert_eq!(session_start(&mut entries,"relic-rewards","account","round1",start),start);
        assert_eq!(session_start(&mut entries,"relic-rewards","account","round1",start+Duration::from_secs(9)),start);
        assert_eq!(session_start(&mut entries,"relic-rewards","account","round2",start+Duration::from_secs(10)),start+Duration::from_secs(10));
        let mut custom=p;custom.relic_timeout_seconds=12;assert!(custom.validate().is_ok());
        assert_eq!(lifetime("relic-rewards",&custom),Duration::from_secs(12));custom.relic_timeout_seconds=0;assert!(custom.validate().is_err());
        custom.relic_timeout_seconds=61;assert!(custom.validate().is_err());
    }
    #[test]
    fn overlay_reposition_only_runs_on_initial_show_bounds_scale_or_offset_change() {
        let bounds = Some((100, 50, 1920, 1080));
        let layout = AppliedLayout {
            bounds,
            scale: 100,
            custom_offset: None,
        };
        assert!(should_reposition(None, bounds, 100, None, false));
        assert!(should_reposition(Some(&layout), bounds, 100, None, false));
        assert!(!should_reposition(Some(&layout), bounds, 100, None, true));
        assert!(should_reposition(
            Some(&layout),
            Some((120, 50, 1920, 1080)),
            100,
            None,
            true
        ));
        assert!(should_reposition(Some(&layout), bounds, 110, None, true));
        assert!(should_reposition(
            Some(&layout),
            bounds,
            100,
            Some([200, 150]),
            true
        ));
    }
    #[test]
    fn custom_overlay_positions_clamp_inside_bounds_and_persist() {
        let bounds = (100, 50, 1920, 1080);
        let size = (450, 480);
        assert_eq!(
            resolve_position("riven-chat", bounds, size, Some([300, 200])),
            (400, 250)
        );
        assert_eq!(
            resolve_position("riven-chat", bounds, size, Some([-500, 5000])),
            (100, 50 + 1080 - 480)
        );
        assert_eq!(
            resolve_position("riven-chat", bounds, size, Some([5000, -100])),
            (100 + 1920 - 450, 50)
        );
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT);")
            .unwrap();
        let service = Service::new(&db).unwrap();
        let saved = service
            .save_position(&db, "riven-chat", Some([120, 80]))
            .unwrap();
        assert_eq!(saved.positions.get("riven-chat"), Some(&[120, 80]));
        assert_eq!(read(&db).unwrap().positions.get("riven-chat"), Some(&[120, 80]));
        assert!(service
            .save_position(&db, "unknown-kind", Some([10, 10]))
            .is_err());
        let reset = service.reset_positions(&db).unwrap();
        assert!(reset.positions.is_empty());
        assert!(read(&db).unwrap().positions.is_empty());
    }
    #[test]
    fn notices_have_a_fixed_short_deadline() {
        assert_eq!(content_lifetime("game-notification"),Duration::from_millis(6500));
        assert!(Duration::from_millis(6499)<content_lifetime("game-notification"));
        assert!(!(Duration::from_millis(6500)<content_lifetime("game-notification")));
    }
    #[test]
    fn reference_defaults_enable_known_overlays_and_invalid_geometry_is_rejected() {
        let p = Preferences::default();
        assert!(p.allows("relic-rewards"));
        assert!(!p.allows("other"));
        let mut p = p;
        p.enabled = true;
        assert!(p.allows("trade-finished"));
        p.scale = 20;
        assert!(p.validate().is_err());
    }
    #[test]
    fn preferences_survive_storage_without_private_capture_content() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT);")
            .unwrap();
        assert!(read(&db).unwrap().enabled);
        let mut p = Preferences::default();
        p.enabled = true;
        db.execute(
            "INSERT INTO settings VALUES('overlay_preferences',?1)",
            [serde_json::to_string(&p).unwrap()],
        )
        .unwrap();
        assert!(read(&db).unwrap().enabled);
    }
    #[test]
    fn no_activate_extended_style_sets_ws_ex_noactivate_bit() {
        const WS_EX_NOACTIVATE_BITS: isize = 0x0800_0000;
        let base: isize = 0x0008_0008; // WS_EX_TOPMOST | WS_EX_LAYERED
        let updated = with_no_activate_ex_style(base);
        assert_eq!(updated & WS_EX_NOACTIVATE_BITS, WS_EX_NOACTIVATE_BITS);
        assert_eq!(updated & base, base);
        assert_eq!(with_no_activate_ex_style(updated), updated);
    }
    #[test]
    fn manual_dismiss_blocks_reopen_across_end_session_during_cooldown() {
        let t0 = Instant::now();
        let mut s = RelicSelection::default();
        assert!(s.accept_at("a", "visit1", "Meso", t0));
        s.dismiss_at(Some("a"), Some("Meso"), t0 + Duration::from_secs(2));
        assert!(s.end_session_at("a", "visit1", t0 + Duration::from_secs(3)));
        assert!(!s.accept_at("a", "visit2", "Meso", t0 + Duration::from_secs(4)));
        assert!(!s.accept_at("a", "visit3", "Meso", t0 + Duration::from_secs(31)));
        assert!(s.accept_at("a", "visit3", "Meso", t0 + Duration::from_secs(32)));
    }
    #[test]
    fn manual_dismiss_cooldown_clears_on_era_or_scope_change() {
        let t0 = Instant::now();
        let mut s = RelicSelection::default();
        assert!(s.accept_at("a", "visit1", "Meso", t0));
        s.dismiss_at(Some("a"), Some("Meso"), t0 + Duration::from_secs(1));
        assert!(s.end_session_at("a", "visit1", t0 + Duration::from_secs(2)));
        assert!(s.accept_at("a", "visit2", "Axi", t0 + Duration::from_secs(3)));
        s.dismiss_at(Some("a"), Some("Axi"), t0 + Duration::from_secs(4));
        assert!(s.end_session_at("a", "visit2", t0 + Duration::from_secs(5)));
        assert!(s.accept_at("b", "visit3", "Axi", t0 + Duration::from_secs(6)));
    }
    #[test]
    fn clear_dismissed_state_anchors_cooldown_from_content_and_clears_deadlines() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT);")
            .unwrap();
        let service = Service::new(&db).unwrap();
        let t0 = Instant::now();
        service.content.lock().unwrap().insert(
            "relic-recommendations".into(),
            Content {
                payload: json!({"era": "Meso", "selectionSession": "visit1"}),
                scope: "a".into(),
                created: t0,
                preview: false,
            },
        );
        service.applied_layouts.lock().unwrap().insert(
            "relic-recommendations".into(),
            AppliedLayout {
                bounds: None,
                scale: 100,
                custom_offset: None,
            },
        );
        service
            .programmatic_positions
            .lock()
            .unwrap()
            .insert("relic-recommendations".into(), (10, 20));
        service.relic_deadlines.lock().unwrap().insert(
            "relic-recommendations".into(),
            ("a".into(), "visit1".into(), t0),
        );

        service.clear_dismissed_state_at("relic-recommendations", t0);

        assert!(!service.content.lock().unwrap().contains_key("relic-recommendations"));
        assert!(!service.applied_layouts.lock().unwrap().contains_key("relic-recommendations"));
        assert!(!service
            .programmatic_positions
            .lock()
            .unwrap()
            .contains_key("relic-recommendations"));
        assert!(!service.relic_deadlines.lock().unwrap().contains_key("relic-recommendations"));

        let mut selection = service.relic_selection.lock().unwrap();
        assert!(!selection.accept_at("a", "visit2", "Meso", t0 + Duration::from_secs(5)));
        assert!(selection.accept_at("a", "visit2", "Axi", t0 + Duration::from_secs(5)));
        drop(selection);

        service.content.lock().unwrap().insert(
            "relic-recommendations".into(),
            Content {
                payload: json!({"era": "Axi"}),
                scope: "a".into(),
                created: t0 + Duration::from_secs(6),
                preview: true,
            },
        );
        service.clear_dismissed_state_at("relic-recommendations", t0 + Duration::from_secs(6));
        assert!(service
            .relic_selection
            .lock()
            .unwrap()
            .accept_at("a", "visit3", "Axi", t0 + Duration::from_secs(7)));
    }
    #[test]
    fn close_relic_selection_suppresses_ocr_briefly_but_allows_new_game_log_open() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT);")
            .unwrap();
        let service = Service::new(&db).unwrap();
        let t0 = Instant::now();
        {
            let mut selection = service.relic_selection.lock().unwrap();
            assert!(selection.accept_with_evidence_at(
                "a",
                "log-1",
                "Lith",
                "game-log",
                t0
            ));
        }
        service.content.lock().unwrap().insert(
            "relic-recommendations".into(),
            Content {
                payload: json!({"era": "Lith", "selectionSession": "log-1", "eraEvidence": "game-log"}),
                scope: "a".into(),
                created: t0,
                preview: false,
            },
        );
        service.close_relic_selection_state_at(t0 + Duration::from_secs(2));
        assert!(!service.content.lock().unwrap().contains_key("relic-recommendations"));

        let mut selection = service.relic_selection.lock().unwrap();
        assert!(!selection.accept_with_evidence_at(
            "a",
            "ocr-2",
            "Lith",
            "selection-title-ocr",
            t0 + Duration::from_secs(4)
        ));
        assert!(selection.accept_with_evidence_at(
            "a",
            "log-2",
            "Lith",
            "game-log",
            t0 + Duration::from_secs(4)
        ));
        drop(selection);

        service.content.lock().unwrap().insert(
            "relic-recommendations".into(),
            Content {
                payload: json!({"era": "Lith"}),
                scope: "a".into(),
                created: t0 + Duration::from_secs(5),
                preview: true,
            },
        );
        service.close_relic_selection_state_at(t0 + Duration::from_secs(5));
        assert!(service.content.lock().unwrap().contains_key("relic-recommendations"));
    }

    #[test]
    fn flush_pending_positions_preserves_concurrent_preference_edits() {
        let store = crate::store::Store::open(std::path::Path::new(":memory:")).unwrap();
        let service = Service::new(&store.db).unwrap();
        let mut user_prefs = Preferences::default();
        user_prefs.enabled = false;
        persist_preferences(&store.db, &user_prefs).unwrap();
        *service.preferences.lock().unwrap() = user_prefs;

        let mut drained = BTreeMap::new();
        drained.insert("relic-rewards".to_string(), [100, 120]);
        service.flush_pending_positions(&store, drained);

        let live = service.preferences.lock().unwrap().clone();
        assert!(!live.enabled);
        assert_eq!(live.positions.get("relic-rewards").copied(), Some([100, 120]));
        let stored = read(&store.db).unwrap();
        assert!(!stored.enabled);
        assert_eq!(stored.positions.get("relic-rewards").copied(), Some([100, 120]));
    }

    #[test]
    fn set_preferences_and_reset_positions_clear_pending_drag_offsets() {
        let store = crate::store::Store::open(std::path::Path::new(":memory:")).unwrap();
        let service = Service::new(&store.db).unwrap();
        service
            .pending_positions
            .lock()
            .unwrap()
            .insert("relic-rewards".into(), [120, 80]);

        let reset = Preferences::default();
        service.set_preferences_locked(&store.db, &reset).unwrap();
        assert!(service.pending_positions.lock().unwrap().is_empty());

        let drained = std::mem::take(&mut *service.pending_positions.lock().unwrap());
        service.flush_pending_positions(&store, drained);
        assert!(service.preferences.lock().unwrap().positions.is_empty());
        assert!(read(&store.db).unwrap().positions.is_empty());

        service
            .pending_positions
            .lock()
            .unwrap()
            .insert("trade-whisper".into(), [40, 50]);
        service.reset_positions(&store.db).unwrap();
        assert!(service.pending_positions.lock().unwrap().is_empty());
    }

    #[test]
    fn logical_to_physical_size_scales_and_moved_event_ignores_jitter_and_click_through() {
        assert_eq!(logical_to_physical_size(444.0, 296.0, 1.5), (666, 444));
        assert_eq!(logical_to_physical_size(416.5, 188.4, 1.25), (521, 236));

        assert!(should_ignore_moved_event(false, false, (500, 500), None));
        assert!(should_ignore_moved_event(true, true, (500, 500), None));
        assert!(should_ignore_moved_event(true, false, (101, 202), Some((100, 200))));
        assert!(should_ignore_moved_event(true, false, (98, 198), Some((100, 200))));
        assert!(!should_ignore_moved_event(true, false, (103, 200), Some((100, 200))));
        assert!(!should_ignore_moved_event(true, false, (100, 203), Some((100, 200))));
        assert!(!should_ignore_moved_event(true, false, (300, 400), None));
    }
}
