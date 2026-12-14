use crate::{collection, AppState};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet, VecDeque},
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};

const STDERR_RING_CAPACITY: usize = 64;
const STDERR_LINE_MAX_BYTES: usize = 512;
const MAX_WORKER_RESTARTS: u32 = 5;
const HEALTHY_RUN_RESET_SECS: u64 = 60;

fn push_stderr_line(ring: &mut VecDeque<String>, raw: &str) {
    let cleaned: String = raw
        .trim_end_matches(['\r', '\n'])
        .chars()
        .filter(|c| !c.is_control() || *c == '\t')
        .take(240)
        .collect();
    if cleaned.trim().is_empty() {
        return;
    }
    if ring.len() >= STDERR_RING_CAPACITY {
        ring.pop_front();
    }
    ring.push_back(cleaned);
}

fn restart_backoff_ms(attempt: u32, jitter_seed: u64) -> Option<u64> {
    if attempt == 0 || attempt > MAX_WORKER_RESTARTS {
        return None;
    }
    let base = 1000u64.saturating_mul(1u64 << (attempt - 1).min(4)); // 1s, 2s, 4s, 8s, 16s
    let jitter_span = (base / 4).max(1);
    let jitter = jitter_seed % jitter_span;
    Some(base.saturating_add(jitter))
}

fn should_reset_restart_counter(started_at: Option<Instant>, now: Instant) -> bool {
    started_at.is_some_and(|t| now.saturating_duration_since(t) >= Duration::from_secs(HEALTHY_RUN_RESET_SECS))
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub enabled: bool,
    pub running: bool,
    pub code: String,
    pub ocr_gate: String,
    pub account_code: String,
    pub inventory_source: Option<String>,
    pub scan_code: String,
    pub last_read_at: Option<String>,
    pub scan: serde_json::Value,
    pub last_inventory_at: Option<String>,
    pub observed_items: usize,
    pub last_relic: Option<serde_json::Value>,
    pub restart_count: u32,
    pub safe_mode: bool,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ArbitrationState {
    pub binding: Option<(String, u64)>,
    pub scope_epoch: u64,
    pub game_exiting: bool,
}
fn is_valid_store_scope(scope: &str) -> bool {
    scope == crate::account_scope::LEGACY || crate::account_scope::valid(scope)
}

#[derive(Clone)]
struct CaptureBinding { scope:String, epoch:u64, started_at:String }
struct Runtime { refresh_requested:bool, manual_refresh_requested:bool, child: Option<Child>, stdin_tx: Option<std::sync::mpsc::SyncSender<String>>, account_watcher_started: bool, helper_active:bool, game_exiting:bool, generation: u64, account_generation:u64, scope_epoch:u64, live_scope:Option<String>, safe_scope:Option<String>, captures:BTreeMap<String,CaptureBinding>, last_live_read: Option<std::time::Instant>, worker_started_at: Option<Instant>, consecutive_restarts: u32, stderr_ring: VecDeque<String>, status: Status }
impl Runtime {
 fn effective_scope(&self) -> Option<&str> {
  if let Some(scope) = self.live_scope.as_deref() {
   Some(scope)
  } else if self.status.safe_mode {
   self.safe_scope.as_deref().filter(|s| is_valid_store_scope(s))
  } else {
   None
  }
 }
 fn set_safe_scope(&mut self, scope: Option<&str>) {
  self.safe_scope = scope.filter(|s| is_valid_store_scope(s)).map(str::to_owned);
 }
 fn sync_safe_scope(&mut self, active: Option<&str>) {
  let valid = active.filter(|s| is_valid_store_scope(s));
  if self.live_scope.is_none() && self.safe_scope.as_deref() != valid {
   if self.safe_scope.is_some() || !self.captures.is_empty() {
    self.scope_epoch += 1;
    self.captures.clear();
   }
   self.set_safe_scope(valid);
  }
 }
 fn matches_arbitration_binding(
  &self,
  expected: &(String, u64),
  store_active_scope: Option<&str>,
 ) -> bool {
  if !self.status.enabled || self.scope_epoch != expected.1 {
   return false;
  }
  if let Some(live) = self.live_scope.as_deref() {
   live == expected.0.as_str()
  } else if self.status.safe_mode {
   let Some(safe) = self.safe_scope.as_deref().filter(|s| is_valid_store_scope(s)) else {
    return false;
   };
   if safe != expected.0.as_str() {
    return false;
   }
   store_active_scope.is_none_or(|active| is_valid_store_scope(active) && active == safe)
  } else {
   false
  }
 }
 fn compute_ocr_gate_with_safe_mode(enabled: bool, live_scope: Option<&str>, safe_mode: bool) -> &'static str {
  if !enabled {
   "stopped"
  } else if live_scope.is_some() || safe_mode {
   "ready"
  } else {
   "waiting-live-sync"
  }
 }
 fn sync_ocr_gate(&mut self) -> bool {
  let next = Self::compute_ocr_gate_with_safe_mode(self.status.enabled, self.live_scope.as_deref(), self.status.safe_mode);
  if self.status.ocr_gate != next {
   self.status.ocr_gate = next.into();
   true
  } else {
   false
  }
 }
 fn reject(&mut self,reason:&str)->bool{self.status.scan_code=format!("helper-invalid-inventory:{reason}");false}
 fn reject_precedence(&mut self,source:&str,reason:&str)->bool{
  if source=="alecaframe-cache"{return false;}
  self.reject(reason)
 }
 fn token(&self)->(u64,u64){(self.generation,self.account_generation)}
 fn request_current(&self,token:(u64,u64))->bool{self.status.enabled&&self.token()==token}
 fn cancel_helper_fetch(&mut self)->bool{
  self.helper_active=false;
  if !self.status.enabled&&self.status.scan_code!="stopped"{self.status.scan_code="stopped".into();return true;}
  if self.status.scan_code=="helper-fetching"{self.status.scan_code=if self.status.enabled{"waiting-data"}else{"stopped"}.into();return true;}
  false
 }
 fn invalidate_account(&mut self){self.account_generation+=1;self.scope_epoch+=1;self.game_exiting=false;self.live_scope=None;self.safe_scope=None;self.captures.clear();self.last_live_read=None;self.status.last_read_at=None;self.status.last_inventory_at=None;self.status.inventory_source=None;self.status.last_relic=None;self.status.observed_items=0;self.status.account_code="waiting-data".into();self.status.scan_code=if self.status.safe_mode{"safe-mode-ocr-only"}else{"waiting-data"}.into();self.refresh_requested=true;self.manual_refresh_requested=true;self.sync_ocr_gate();}
 fn begin_game_exit(&mut self) -> bool {
  if self.effective_scope().is_some() && !self.game_exiting {
   self.game_exiting = true;
   return true;
  }
  false
 }
 fn finish_game_exit(&mut self) -> bool {
  let was_live = self.live_scope.is_some()
   || self.safe_scope.is_some()
   || !self.captures.is_empty()
   || self.game_exiting;
  self.game_exiting = false;
  self.last_live_read = None;
  self.live_scope = None;
  self.safe_scope = None;
  self.captures.clear();
  if was_live {
   self.scope_epoch += 1;
  }
  let next_scan_code = "game-not-running";
  let next_account_code = if self.status.inventory_source.as_deref() == Some("alecaframe-cache") {
   "cached"
  } else if self.status.inventory_source.is_some() {
   "saved"
  } else {
   "game-not-running"
  };
  let gate_changed = self.sync_ocr_gate();
  let changed = gate_changed
   || self.status.scan_code != next_scan_code
   || self.status.account_code != next_account_code;
  if self.status.scan_code != next_scan_code {
   self.status.scan_code = next_scan_code.into();
  }
  if self.status.account_code != next_account_code {
   self.status.account_code = next_account_code.into();
  }
  changed
 }
 fn invalidate_if_epoch(&mut self, expected_epoch: u64) -> bool {
  if !self.status.enabled || self.scope_epoch != expected_epoch {
   return false;
  }
  self.invalidate_account();
  true
 }
 fn capture_start(&mut self,id:&str,started:&str,active:&str){
  if id.is_empty()||id.len()>80||!id.bytes().all(|c|c.is_ascii_alphanumeric()||b":-_".contains(&c)){return;}
  let Ok(time)=chrono::DateTime::parse_from_rfc3339(started) else{return;};
  let age=chrono::Utc::now().signed_duration_since(time).num_seconds();if !(-2..=120).contains(&age){return;}
  let scope_allowed = if let Some(live) = self.live_scope.as_deref() {
   live == active && crate::account_scope::valid(active)
  } else {
   self.status.enabled && self.status.safe_mode && is_valid_store_scope(active)
  };
  if !scope_allowed {return;}
  if self.live_scope.is_none() && self.status.safe_mode {
   self.sync_safe_scope(Some(active));
  }
  if self.captures.len()>=64{self.captures.clear();}
  self.captures.insert(id.into(),CaptureBinding{scope:active.into(),epoch:self.scope_epoch,started_at:started.into()});
 }
 fn capture_result(&self,id:&str,active:&str)->Option<CaptureBinding>{
  self.captures.get(id).filter(|b|{
   b.epoch == self.scope_epoch
    && b.scope == active
    && if let Some(live) = self.live_scope.as_deref() {
     live == b.scope
    } else {
     self.status.enabled
      && self.status.safe_mode
      && self.safe_scope.as_deref() == Some(b.scope.as_str())
      && is_valid_store_scope(&b.scope)
    }
  }).cloned()
 }
}
#[derive(Clone)]
pub struct Collector(Arc<Mutex<Runtime>>);
impl Default for Collector {
    fn default() -> Self { Self(Arc::new(Mutex::new(Runtime { refresh_requested:false, manual_refresh_requested:false, child: None, stdin_tx: None, account_watcher_started: false, helper_active:false, game_exiting:false, generation: 0, account_generation:0,scope_epoch:0,live_scope:None,safe_scope:None,captures:BTreeMap::new(),last_live_read:None, worker_started_at: None, consecutive_restarts: 0, stderr_ring: VecDeque::with_capacity(STDERR_RING_CAPACITY), status: Status {enabled:false,running:false,code:"stopped".into(),ocr_gate:"stopped".into(),account_code:"waiting-data".into(),inventory_source:None,scan_code:"waiting-data".into(),last_read_at:None,scan:serde_json::json!({}),last_inventory_at:None,observed_items:0,last_relic:None,restart_count:0,safe_mode:false} }))) }
}
#[derive(Deserialize)]
#[serde(rename_all="camelCase")]
struct Observation { item_id: String, quantity: u64 }
#[derive(Deserialize)]
#[serde(rename_all="camelCase")]
struct InventoryEvent { schema_version: u32, captured_at: String, observations: Vec<Observation> }

// Preserve only the name, never stale balances, and never borrow across account scopes.
fn login_invalidated(
    before: Option<&crate::player_identity::LoginIdentity>,
    after: Option<&crate::player_identity::LoginIdentity>,
) -> bool {
    match (before, after) {
        (None, Some(_)) | (None, None) => false,
        (Some(a), Some(b)) => a != b,
        (Some(_), None) => true,
    }
}
fn next_refresh_delay(accepted: bool, scan_code: &str) -> std::time::Duration {
    std::time::Duration::from_secs(if accepted {
        120
    } else if scan_code == "memory-scan-consent-required" {
        60
    } else if scan_code == "helper-session-unavailable" {
        10
    } else {
        15
    })
}
fn should_emit_collection_updated(
    switched: bool,
    decision: crate::acquisition::Decision,
) -> bool {
    switched || decision != crate::acquisition::Decision::Unchanged
}
fn should_latch_cache_stamp(applied: bool, current: bool, scan_code: &str) -> bool {
    if applied {
        return true;
    }
    if !current {
        return false;
    }
    !matches!(
        scan_code,
        "helper-invalid-inventory:storage-lock"
            | "helper-invalid-inventory:storage-active-scope"
            | "helper-invalid-inventory:storage-load"
            | "helper-invalid-inventory:storage-save"
    )
}
fn retain_known_player_name(old:Option<&collection::Snapshot>,snapshot:&mut collection::Snapshot){
    let Some(old)=old.filter(|old|snapshot.account_scope.is_some()&&old.account_scope==snapshot.account_scope) else{return;};
    let Some(name)=old.player_profile.as_ref().and_then(|profile|profile.name.as_ref()).filter(|name|!name.trim().is_empty()) else{return;};
    let profile=snapshot.player_profile.get_or_insert_with(Default::default);
    if profile.name.as_ref().is_none_or(|value|value.trim().is_empty()){profile.name=Some(name.clone());}
}

fn parse_card_box(card: &serde_json::Value) -> Option<[f64; 4]> {
    let arr = card.get("box")?.as_array()?;
    if arr.len() != 4 {
        return None;
    }
    let x = arr[0].as_f64()?;
    let y = arr[1].as_f64()?;
    let w = arr[2].as_f64()?;
    let h = arr[3].as_f64()?;
    if !x.is_finite() || !y.is_finite() || !w.is_finite() || !h.is_finite() || w <= 0.0 || h <= 0.0 {
        return None;
    }
    Some([x, y, w, h])
}

fn clean_relic_cards(cards: &[serde_json::Value], catalog: &collection::Catalog) -> Vec<serde_json::Value> {
    struct Entry {
        bbox: Option<[f64; 4]>,
        matched: bool,
        conf: f64,
        text_len: usize,
        value: serde_json::Value,
    }
    let mut entries: Vec<Entry> = Vec::with_capacity(cards.len());
    for c in cards {
        let id = c["itemId"]
            .as_str()
            .filter(|id| catalog.items.iter().any(|i| i.id == *id));
        let text: String = c["text"].as_str().unwrap_or("").chars().take(160).collect();
        let mut card = serde_json::json!({
            "itemId": id,
            "text": text,
            "matchStatus": if id.is_some() { "matched" } else { "unresolved" }
        });
        if let Some(qty) = c["quantity"].as_u64().filter(|&q| (1..=99).contains(&q)) {
            card["quantity"] = serde_json::json!(qty);
        }
        let bbox = parse_card_box(c);
        let conf = c["ocrConfidence"].as_f64().filter(|v| v.is_finite()).unwrap_or(0.0);
        let next = Entry {
            bbox,
            matched: id.is_some(),
            conf,
            text_len: text.chars().count(),
            value: card,
        };
        if let (Some(curr_box), Some(prev)) = (bbox, entries.last_mut()) {
            if let Some(prev_box) = prev.bbox {
                let overlap_w = ((prev_box[0] + prev_box[2]).min(curr_box[0] + curr_box[2])
                    - prev_box[0].max(curr_box[0]))
                .max(0.0);
                let min_w = prev_box[2].min(curr_box[2]).max(1.0);
                if overlap_w >= 0.25 * min_w {
                    let better = (next.matched, next.conf, next.text_len)
                        > (prev.matched, prev.conf, prev.text_len);
                    if better {
                        *prev = next;
                    }
                    continue;
                }
            }
        }
        entries.push(next);
    }
    entries.into_iter().map(|e| e.value).collect()
}

// Screen observations are absolute counts, never deltas or a complete inventory.
fn merge_inventory(old: Option<collection::Snapshot>, input: &str, catalog: &collection::Catalog) -> Result<collection::Snapshot,String> {
    if old.as_ref().is_some_and(|snapshot|snapshot.account_scope.is_some()){return Err("unknown-account-observation".into());}
    let e:InventoryEvent=serde_json::from_str(input).map_err(|_|"invalid-event")?;
    let date=chrono::DateTime::parse_from_rfc3339(&e.captured_at).map_err(|_|"invalid-time")?;
    let age=chrono::Utc::now().signed_duration_since(date);
    if e.schema_version!=1 || e.observations.is_empty() || e.observations.len()>1000 || age.num_seconds() < -120 || age.num_minutes()>10 { return Err("invalid-observation".into()); }
    let known:BTreeSet<_>=catalog.items.iter().map(|i|i.id.as_str()).collect();
    let mut seen=BTreeSet::new();
    for o in &e.observations { if !known.contains(o.item_id.as_str()) || o.quantity>1_000_000_000 || !seen.insert(o.item_id.as_str()) { return Err("invalid-item-count".into()); } }
    let mut s=old.unwrap_or_default();
    if !s.captured_at.is_empty() && chrono::DateTime::parse_from_rfc3339(&s.captured_at).is_ok_and(|t|t>date) { return Err("stale-observation".into()); }
    s.schema_version=1; s.captured_at=e.captured_at; s.source="screen-ocr".into(); s.complete=false;
    for o in e.observations { s.counts.insert(o.item_id,o.quantity); }
    collection::validate(&s,catalog)?; Ok(s)
}
impl Collector {
    pub fn arbitration_state(&self) -> ArbitrationState {
        let Some(r) = self.0.lock().ok() else {
            return ArbitrationState {
                binding: None,
                scope_epoch: 0,
                game_exiting: false,
            };
        };
        ArbitrationState {
            binding: if r.status.enabled {
                r.effective_scope().map(|scope| (scope.to_owned(), r.scope_epoch))
            } else {
                None
            },
            scope_epoch: r.scope_epoch,
            game_exiting: r.status.enabled && r.game_exiting,
        }
    }
    pub fn arbitration_binding(&self) -> Option<(String, u64)> {
        self.arbitration_state().binding
    }
    pub fn invalidate_if_epoch(&self, app: &tauri::AppHandle, expected_epoch: u64) -> bool {
        let mut r = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if !r.invalidate_if_epoch(expected_epoch) {
            return false;
        }
        let _ = app.emit("collector-updated", &r.status);
        true
    }
    pub fn with_arbitration_binding<T>(
        &self,
        app: &tauri::AppHandle,
        expected: &(String, u64),
        action: impl FnOnce(&crate::store::Store) -> Result<T, String>,
    ) -> Result<Option<T>, String> {
        // Lock Collector.0 -> AppState.0 in the same order as select_account and apply_account.
        let r = self.0.lock().map_err(|_| crate::i18n_error::code("COLLECTOR_LOCK_FAILED"))?;
        if !r.matches_arbitration_binding(expected, None) {
            return Ok(None);
        }
        let state = app.state::<AppState>();
        let db = state.0.lock().map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
        let active = db.active_scope()?;
        if !r.matches_arbitration_binding(expected, Some(&active)) {
            return Ok(None);
        }
        action(&db).map(Some)
    }
    pub fn select_account(&self,app:&tauri::AppHandle,scope:&str,expected:Option<&str>)->Result<Option<collection::Snapshot>,String>{
        // Same lock order as apply_account: selection and helper invalidation are atomic.
        let mut r=self.0.lock().map_err(|_|crate::i18n_error::code("COLLECTOR_LOCK_FAILED"))?;
        let state=app.state::<AppState>();let db=state.0.lock().map_err(|_|crate::i18n_error::code("DB_LOCK_FAILED"))?;
        db.require_expected_scope(expected)?;let snapshot=db.load_collection_for_scope(Some(scope))?;db.select_account(scope)?;
        r.invalidate_account();
        if r.status.safe_mode {
            r.set_safe_scope(Some(scope));
        }
        if let Some(s)=&snapshot{r.status.inventory_source=Some(s.source.clone());r.status.last_inventory_at=Some(s.captured_at.clone());r.status.observed_items=s.counts.len();r.status.account_code="saved".into();}
        let _=app.emit("ledger-updated",());let _=app.emit("collection-updated",());let _=app.emit("collector-updated",&r.status);Ok(snapshot)
    }
    pub fn mutate_account_storage<T>(&self,app:&tauri::AppHandle,expected:Option<&str>,action:impl FnOnce(&mut crate::store::Store)->Result<T,String>)->Result<T,String>{
        let mut r=self.0.lock().map_err(|_|crate::i18n_error::code("COLLECTOR_LOCK_FAILED"))?;let state=app.state::<AppState>();let mut db=state.0.lock().map_err(|_|crate::i18n_error::code("DB_LOCK_FAILED"))?;
        db.require_expected_scope(expected)?;let before=db.active_scope()?;let result=action(&mut db)?;
        let after=db.active_scope()?;
        if before!=after{r.invalidate_account();if r.status.safe_mode{r.set_safe_scope(Some(&after));}if let Some(s)=db.load_collection()?{r.status.inventory_source=Some(s.source);r.status.last_inventory_at=Some(s.captured_at);r.status.observed_items=s.counts.len();r.status.account_code="saved".into();}let _=app.emit("collector-updated",&r.status);}
        Ok(result)
    }
    pub fn apply_safety_policy(
        &self,
        app: &tauri::AppHandle,
        safety: crate::helper_inventory::InventorySyncSafety,
    ) {
        let mut r = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let was_safe = r.status.safe_mode;
        r.status.safe_mode = safety.inventory_safe_mode;
        if safety.inventory_safe_mode || !safety.allow_memory_scan_fallback {
            r.account_generation = r.account_generation.wrapping_add(1);
        }
        if safety.inventory_safe_mode {
            let active = app
                .try_state::<AppState>()
                .and_then(|state| state.0.lock().ok().and_then(|db| db.active_scope().ok()));
            r.sync_safe_scope(active.as_deref());
            r.status.scan_code = "safe-mode-ocr-only".into();
        } else {
            if was_safe && r.live_scope.is_none() && (r.safe_scope.is_some() || !r.captures.is_empty()) {
                r.scope_epoch += 1;
                r.captures.clear();
            }
            r.safe_scope = None;
            if r.status.enabled {
                r.refresh_requested = true;
                r.manual_refresh_requested = true;
            }
        }
        r.sync_ocr_gate();
        let _ = app.emit("collector-updated", &r.status);
    }
    pub fn stderr_tail(&self) -> Vec<String> {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .stderr_ring
            .iter()
            .cloned()
            .collect()
    }
    pub fn restore(&self,snapshot:&collection::Snapshot){let mut r=self.0.lock().unwrap_or_else(|e|e.into_inner());r.status.inventory_source=Some(snapshot.source.clone());r.status.last_inventory_at=Some(snapshot.captured_at.clone());r.status.observed_items=snapshot.counts.len();r.status.account_code=if snapshot.source=="alecaframe-cache"{"cached"}else{"saved"}.into();}
    pub fn watch_account(&self,app:&tauri::AppHandle) {
        {
            let mut r = self.0.lock().unwrap_or_else(|e| e.into_inner());
            if r.account_watcher_started {
                return;
            }
            r.account_watcher_started = true;
        }
        let this=self.clone();let app=app.clone();
        std::thread::spawn(move||{
            let Ok(catalog)=collection::catalog_arc() else{return;};
            let mut cache_stamp=None;
            let mut helper=crate::helper_inventory::Client::new();
            let mut signals=crate::account_signals::Tail::default();
            let log_path=std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_default().join("Warframe/EE.log");
            let mut last_attempt:Option<std::time::Instant>=None;
            let mut due=std::time::Instant::now();
            let mut previous_pid=None;
            loop {
                std::thread::sleep(std::time::Duration::from_secs(1));
                if !this.status().enabled {helper.reset();signals=Default::default();previous_pid=None;due=std::time::Instant::now();continue;}
                if let Some(local)=std::env::var_os("LOCALAPPDATA") {
                    let path=PathBuf::from(local).join("AlecaFrame/lastData.dat");
                    if let Ok(meta)=std::fs::metadata(&path) {
                        if let Ok(stamp)=meta.modified() {
                            if cache_stamp!=Some(stamp) {
                                let token=this.0.lock().unwrap_or_else(|e|e.into_inner()).token();
                                if let Ok(value)=crate::inventory_data::read_cache(&path) {
                                    let time:chrono::DateTime<chrono::Utc>=stamp.into();
                                    let applied=this.apply_account(&app,&catalog,&value,"alecaframe-cache",&time.to_rfc3339(),token);
                                    let r=this.0.lock().unwrap_or_else(|e|e.into_inner());
                                    if should_latch_cache_stamp(applied,r.request_current(token),&r.status.scan_code) {
                                        cache_stamp=Some(stamp);
                                    }
                                }
                            }
                        }
                    }
                }
                let pid=crate::helper_inventory::game_pid();
                if pid!=previous_pid {
                    helper.reset();
                    signals=Default::default();
                    due=std::time::Instant::now();
                    if should_invalidate_on_pid_change(previous_pid, pid) {
                        let mut r = this.0.lock().unwrap_or_else(|e|e.into_inner());
                        r.invalidate_account();
                        let _ = app.emit("collector-updated", &r.status);
                    }
                    previous_pid=pid;
                }
                let event=signals.poll(&log_path);
                if event.login {helper.reset();this.0.lock().unwrap_or_else(|e|e.into_inner()).invalidate_account();}
                let (requested,manual_requested)={let mut r=this.0.lock().unwrap_or_else(|e|e.into_inner());(std::mem::take(&mut r.refresh_requested),std::mem::take(&mut r.manual_refresh_requested))};
                if manual_requested {
                    due=std::time::Instant::now();
                } else if event.refresh || requested {
                    let mut trigger=std::time::Instant::now()+std::time::Duration::from_secs(2);
                    if let Some(last)=last_attempt {trigger=trigger.max(last+std::time::Duration::from_secs(15));}
                    due=due.min(trigger);
                }
                if pid.is_none() {
                    helper.reset();
                    let mut r=this.0.lock().unwrap_or_else(|e|e.into_inner());
                    if r.begin_game_exit() {
                        let _=app.emit("collector-updated",&r.status);continue;
                    }
                    if r.finish_game_exit() {
                        let _=app.emit("collector-updated",&r.status);
                    }
                    continue;
                }
                this.0.lock().unwrap_or_else(|e|e.into_inner()).game_exiting=false;
                let safety = crate::helper_inventory::cached_safety();
                if safety.inventory_safe_mode {
                    helper.reset();
                    let mut r = this.0.lock().unwrap_or_else(|e| e.into_inner());
                    let active = app
                        .try_state::<AppState>()
                        .and_then(|state| state.0.lock().ok().and_then(|db| db.active_scope().ok()));
                    r.sync_safe_scope(active.as_deref());
                    let changed = !r.status.safe_mode || r.status.scan_code != "safe-mode-ocr-only";
                    r.status.safe_mode = true;
                    r.status.scan_code = "safe-mode-ocr-only".into();
                    let gate_changed = r.sync_ocr_gate();
                    if changed || gate_changed {
                        let _ = app.emit("collector-updated", &r.status);
                    }
                    continue;
                }
                if std::time::Instant::now()<due {continue;}
                last_attempt=Some(std::time::Instant::now());
                let generation={let mut r=this.0.lock().unwrap_or_else(|e|e.into_inner());r.helper_active=true;r.status.safe_mode=false;r.status.scan_code="helper-fetching".into();r.status.scan=serde_json::json!({"provider":"warframe-api-helper","pid":pid,"refreshSeconds":120,"allowMemoryScanFallback":safety.allow_memory_scan_fallback});let _=app.emit("collector-updated",&r.status);r.token()};
                let cancelled=||{let r=this.0.lock().unwrap_or_else(|e|e.into_inner());!r.request_current(generation)};
                let login_before=crate::player_identity::read(&log_path);
                let exe=crate::helper_inventory::resolve_executable();
                let result=helper.refresh_with_policy(exe.as_deref(),pid.unwrap(),safety,cancelled);
                if cancelled(){let mut r=this.0.lock().unwrap_or_else(|e|e.into_inner());if r.cancel_helper_fetch(){let _=app.emit("collector-updated",&r.status);}continue;}
                let accepted=match result {
                    Ok(mut value)=>{
                        let now=chrono::Utc::now().to_rfc3339();
                        let scope=crate::account_scope::from_value(&value).ok().flatten();
                        let previous=app.state::<AppState>().0.lock().ok().and_then(|db|db.load_collection_for_scope(scope.as_deref()).ok().flatten()).and_then(|s|s.vendors).unwrap_or_default();
                        let mut vendors=Vec::new();
                        for (id,manifest) in collection::vendor_data::MANIFESTS {
                            if cancelled(){break;}
                            let old=previous.iter().find(|v|v.id==id);
                            let fresh=old.is_some_and(|v|v.error.is_none()&&chrono::DateTime::parse_from_rfc3339(&v.captured_at).is_ok_and(|t|chrono::Utc::now().signed_duration_since(t).num_seconds()<900)&&v.expiry.as_ref().and_then(|s|chrono::DateTime::parse_from_rfc3339(s).ok()).is_some_and(|t|t>chrono::Utc::now()));
                            if fresh {vendors.push(old.unwrap().clone());continue;}
                            let next=helper.vendor_info(manifest,cancelled).and_then(|raw|collection::vendor_data::normalize(id,&raw,&now));
                            vendors.push(match next {Ok(v)=>v,Err(error)=>{let mut v=old.cloned().unwrap_or_else(||collection::VendorSnapshot{id:id.into(),captured_at:now.clone(),..Default::default()});v.error=Some(error);v}});
                        }
                        if cancelled(){false}else if crate::account_scope::from_value(&value).is_err(){this.0.lock().unwrap_or_else(|e|e.into_inner()).reject("identity-invalid")}else{
                            let verified_account=value.get("AccountId").cloned();
                            // The helper normally returns unwrapped inventory; support both legacy envelopes too.
                            for key in ["InventoryJSON","InventoryJson"] {if value[key].is_object(){value=value[key].take();break;}if let Some(text)=value[key].as_str(){if let Ok(inner)=serde_json::from_str::<serde_json::Value>(text){value=inner;}break;}}
                            if let Some(account)=verified_account{value["AccountId"]=account;}
                            let login_after=crate::player_identity::read(&log_path);
                            if login_invalidated(login_before.as_ref(),login_after.as_ref()) {this.0.lock().unwrap_or_else(|e|e.into_inner()).reject("login-changed-during-read")}else{
                                if let Some(identity)=login_after {if value["DisplayName"].as_str().is_none_or(|name|name.trim().is_empty()){value["DisplayName"]=serde_json::Value::String(identity.name);}}
                                value["MyFrameVendors"]=serde_json::to_value(vendors).unwrap_or_default();
                                this.apply_account(&app,&catalog,&value,"warframe-api-helper",&now,generation)
                            }
                        }
                    },
                    Err(ref code)=>{let mut r=this.0.lock().unwrap_or_else(|e|e.into_inner());if r.request_current(generation){r.status.scan_code=code.clone();}false}
                };
                let mut r=this.0.lock().unwrap_or_else(|e|e.into_inner());
                r.helper_active=false;
                if !r.request_current(generation){if r.cancel_helper_fetch(){let _=app.emit("collector-updated",&r.status);}continue;}
                if accepted {r.status.scan_code="helper-current".into();} else if r.status.scan_code=="helper-fetching" {r.status.scan_code="helper-invalid-inventory:account-not-accepted".into();}
                r.status.account_code=if accepted{"synced"}else if r.status.inventory_source.as_deref()==Some("alecaframe-cache"){"cached"}else if r.status.inventory_source.is_some(){"saved"}else{&r.status.scan_code}.into();
                crate::diagnostics::inventory_result(&r.status.scan_code,r.status.scan["attemptInventoryComplete"].as_bool(),last_attempt.map(|t|t.elapsed().as_millis() as u64).unwrap_or(0));
                due=std::time::Instant::now()+next_refresh_delay(accepted,&r.status.scan_code);
                let _=app.emit("collector-updated",&r.status);
            }
        });
    }
    fn apply_account(&self,app:&tauri::AppHandle,catalog:&collection::Catalog,value:&serde_json::Value,source:&str,fallback:&str,token:(u64,u64)) -> bool {
        let mut runtime=self.0.lock().unwrap_or_else(|e|e.into_inner());if !runtime.request_current(token){return false;}
        let state=app.state::<AppState>();let Ok(db)=state.0.lock() else{return runtime.reject("storage-lock");};
        let Ok(scope)=crate::account_scope::from_value(value) else{return runtime.reject("identity-invalid");};
        let Ok(active)=db.active_scope() else{return runtime.reject("storage-active-scope");};
        let target=scope.as_deref().unwrap_or(crate::account_scope::LEGACY);
        // A cache cannot establish a change away from an identified live/imported account.
        // Only an explicit live identity may switch; unknown input never claims that account.
        if !crate::account_scope::source_may_select(&active,scope.as_deref(),source){return runtime.reject_precedence(source,"identity-selection-blocked");}
        let switched=active!=target;
        let Ok(old)=db.load_collection_for_scope(scope.as_deref()) else{return runtime.reject("storage-load");};
        let mut snapshot=match crate::inventory_data::from_value(value,catalog,old.as_ref(),source,fallback) {
            Ok(snapshot)=>snapshot,
            Err(error)=>{
                // Only fixed validation categories leave the native layer; never export raw data.
                let reason=match error.as_str(){
                    "ERR::INV_STRUCTURE_INCOMPLETE"=>"normalize-core-structure",
                    "ERR::INV_TIME_INVALID"=>"normalize-timestamp",
                    "ERR::INV_ITEM_MISSING_TYPE"|"ERR::INV_EQUIP_MISSING_TYPE"|"ERR::INV_MOD_TYPE_MISSING"|"ERR::INV_MASTERY_MISSING_TYPE"=>"normalize-item-type",
                    "ERR::INV_ITEM_MISSING_COUNT"|"ERR::INV_MOD_COUNT_MISSING"=>"normalize-quantity",
                    "ERR::INV_QUANTITY_EXCEEDED"|"ERR::INV_MOD_COUNT_EXCEEDED"=>"normalize-quantity-limit",
                    "ERR::INV_LIST_INVALID"|"ERR::INV_EQUIP_LIST_INVALID"=>"normalize-list-type",
                    "ERR::INV_MASTERY_XP_INVALID"=>"normalize-xp",
                    _=>"normalize-validation",
                };
                runtime.status.scan_code=format!("helper-invalid-inventory:{reason}");
                return false;
            }
        };
        retain_known_player_name(old.as_ref(),&mut snapshot);
        if source=="warframe-api-helper" {
            runtime.status.scan["attemptInventoryComplete"]=snapshot.complete.into();
            runtime.status.scan["missingInventoryGroups"]=serde_json::json!(crate::inventory_data::missing_owned_groups(value));
        }
        let recent=!switched&&runtime.last_live_read.is_some_and(|t|t.elapsed()<std::time::Duration::from_secs(60));
        let decision=crate::acquisition::choose(old.as_ref(),&snapshot,recent);
        if let Some(reason)=decision.rejection_code(){return runtime.reject_precedence(source,reason);}
        let live=source=="game-memory"||source=="warframe-api-helper";
        if live {
            match db.save_live_collection(&snapshot) {Ok(true)=>{let _=app.emit("ledger-updated",());},Ok(false)=>{},Err(_)=>{runtime.status.scan_code="history-save-failed".into();return false;}}
        } else if (decision!=crate::acquisition::Decision::Unchanged||switched) && db.save_collection(&snapshot).is_err(){return runtime.reject("storage-save");}
        if switched{runtime.scope_epoch+=1;runtime.game_exiting=false;runtime.captures.clear();runtime.live_scope=None;runtime.safe_scope=None;runtime.last_live_read=None;runtime.status.last_read_at=None;runtime.status.last_relic=None;let _=app.emit("ledger-updated",());}
        if live {runtime.game_exiting=false;runtime.live_scope=snapshot.account_scope.clone();runtime.last_live_read=Some(std::time::Instant::now());runtime.status.last_read_at=Some(chrono::Utc::now().to_rfc3339());} else if runtime.status.safe_mode {runtime.set_safe_scope(Some(target));}
        runtime.sync_ocr_gate();
        runtime.status.account_code=if live{"synced"}else{"cached"}.into();
        let live_vitus=if live {crate::arbitration_run::vitus_from_snapshot(&snapshot)} else {None};
        runtime.status.inventory_source=Some(source.into());runtime.status.last_inventory_at=Some(snapshot.captured_at);runtime.status.observed_items=snapshot.counts.len();
        let target_scope=target.to_string();
        if should_emit_collection_updated(switched,decision) {let _=app.emit("collection-updated",());}
        let _=app.emit("collector-updated",&runtime.status);
        drop(db);
        drop(runtime);
        if live {
            if let Some(after)=live_vitus {
                if let Some(cap)=app.try_state::<std::sync::Arc<crate::arbitration_capture::Capture>>() {
                    cap.on_live_vitus_snapshot(app,&target_scope,after);
                }
            }
        }
        true
    }
    pub fn request_refresh(&self) -> bool {
        let mut r = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if !r.status.enabled || r.status.safe_mode {
            return false;
        }
        if r.helper_active || r.status.scan_code == "helper-fetching" {
            return true;
        }
        r.refresh_requested = true;
        r.manual_refresh_requested = true;
        true
    }
    pub fn status(&self)->Status { self.0.lock().unwrap_or_else(|e|e.into_inner()).status.clone() }
    pub fn send_control(&self, payload: serde_json::Value) {
        let Ok(mut line) = serde_json::to_string(&payload) else {
            return;
        };
        line.push('\n');
        let tx = {
            let r = self.0.lock().unwrap_or_else(|e| e.into_inner());
            r.stdin_tx.clone()
        };
        if let Some(tx) = tx {
            let _ = tx.try_send(line);
        }
    }
    pub fn stop(&self) {
        let child_to_kill = {
            let mut r=self.0.lock().unwrap_or_else(|e|e.into_inner());
            r.generation+=1;r.game_exiting=false;r.last_live_read=None;r.live_scope=None;r.safe_scope=None;r.captures.clear();r.scope_epoch+=1;
            r.stdin_tx=None;
            r.worker_started_at=None;
            r.consecutive_restarts=0;
            r.status.restart_count=0;
            let prev = r.child.take();
            r.status.enabled=false;r.status.running=false;r.status.code="stopped".into();r.status.scan_code="stopped".into();
            r.sync_ocr_gate();
            prev
        };
        if let Some(mut child) = child_to_kill {
            let _ = child.kill();
            let _ = child.wait();
        }
        // Give the cancelled helper thread time to kill/wait and remove raw output.
        let until=std::time::Instant::now()+std::time::Duration::from_secs(2);
        while std::time::Instant::now()<until {
            if !self.0.lock().unwrap_or_else(|e|e.into_inner()).helper_active {break;}
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
    }
    fn begin_start(&self) -> u64 {
        self.begin_start_with_mode(None).expect("manual start always yields generation")
    }
    fn begin_start_with_mode(&self, auto_restart_expected_gen: Option<u64>) -> Option<u64> {
        let (expected_gen, prev_child) = {
            let mut r = self.0.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(expected) = auto_restart_expected_gen {
                if !r.status.enabled || r.generation != expected || r.status.running {
                    return None;
                }
            }
            r.generation += 1;
            r.stdin_tx = None;
            let prev = r.child.take();
            if auto_restart_expected_gen.is_none() {
                r.consecutive_restarts = 0;
                r.status.restart_count = 0;
                if !r.status.enabled {
                    r.status.enabled = true;
                    r.refresh_requested = true;
                    r.manual_refresh_requested = true;
                }
            }
            if r.status.scan_code == "stopped" {
                r.status.scan_code = if r.status.safe_mode {
                    "safe-mode-ocr-only"
                } else {
                    "waiting-data"
                }
                .into();
            }
            r.status.running = false;
            r.status.code = "starting".into();
            r.sync_ocr_gate();
            (r.generation, prev)
        };
        if let Some(mut child) = prev_child {
            let _ = child.kill();
            let _ = child.wait();
        }
        Some(expected_gen)
    }
    fn attach_child(
        &self,
        expected_gen: u64,
        mut child: Child,
        child_stdin: Option<ChildStdin>,
    ) -> Option<u64> {
        let stdin_tx = child_stdin.map(|mut stdin| {
            let (tx, rx) = std::sync::mpsc::sync_channel::<String>(64);
            let _ = std::thread::Builder::new()
                .name(format!("collector-stdin-{expected_gen}"))
                .spawn(move || {
                    while let Ok(line) = rx.recv() {
                        if stdin.write_all(line.as_bytes()).is_err() || stdin.flush().is_err() {
                            break;
                        }
                    }
                });
            tx
        });
        let leftover = {
            let mut r = self.0.lock().unwrap_or_else(|e| e.into_inner());
            if !r.status.enabled || r.generation != expected_gen {
                drop(r);
                drop(stdin_tx);
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
            let prev = r.child.take();
            r.worker_started_at = Some(Instant::now());
            r.status.running = true;
            r.status.code = "starting".into();
            r.sync_ocr_gate();
            r.stdin_tx = stdin_tx;
            r.child = Some(child);
            prev
        };
        if let Some(mut prev) = leftover {
            let _ = prev.kill();
            let _ = prev.wait();
        }
        Some(expected_gen)
    }
    pub fn start(&self, app:&tauri::AppHandle)->Result<(),String> {
        self.start_internal(app, None)
    }
    fn start_internal(&self, app:&tauri::AppHandle, auto_restart_expected_gen: Option<u64>)->Result<(),String> {
        let Some(expected_gen) = self.begin_start_with_mode(auto_restart_expected_gen) else {
            return Ok(());
        };
        let catalog_path=app.path().app_data_dir().map_err(|e|{self.fail(expected_gen,"worker-start-failed");e.to_string()})?.join("collector-catalog.json");
        write_if_size_differs(&catalog_path,crate::collection::catalog_cache::BUNDLED_CATALOG_JSON.as_bytes()).map_err(|e|{self.fail(expected_gen,"worker-start-failed");e.to_string()})?;
        let riven_catalog_path=catalog_path.with_file_name("riven-capture-catalog.json");write_if_size_differs(&riven_catalog_path,include_bytes!("../../public/riven-capture-catalog.json")).map_err(|e|{self.fail(expected_gen,"worker-start-failed");e.to_string()})?;
        let exe=std::env::current_exe().map_err(|e|{self.fail(expected_gen,"worker-start-failed");e.to_string()})?;
        let resource_dir=app.path().resource_dir().ok();
        let mut cmd=if let Some(sidecar)=resolve_sidecar(&exe,resource_dir.as_deref()) { Command::new(sidecar) } else {
            let manifest=PathBuf::from(env!("CARGO_MANIFEST_DIR"));
            if !cfg!(debug_assertions) || !exe.starts_with(manifest.join("target")) { self.fail(expected_gen,"worker-missing");return Err("worker-missing".into()); }
            if let Some(rust_sidecar)=resolve_dev_rust_sidecar(&manifest) {
                Command::new(rust_sidecar)
            } else {
                let mut c=Command::new(manifest.join("../../.venv/Scripts/python.exe"));
                c.arg(manifest.join("../../collector/auto.py"));c
            }
        };
        cmd.arg("--menu-scale-config").arg(crate::menu_scale::path(app).inspect_err(|_|self.fail(expected_gen,"worker-start-failed"))?).arg("--catalog").arg(catalog_path).arg("--riven-catalog").arg(riven_catalog_path).arg("--parent-pid").arg(std::process::id().to_string()).stdout(Stdio::piped()).stderr(Stdio::piped()).stdin(Stdio::piped());
        #[cfg(windows)] { use std::os::windows::process::CommandExt; cmd.creation_flags(0x08000000); }
        let mut child=cmd.spawn().map_err(|_|{self.fail(expected_gen,"worker-start-failed");"worker-start-failed".to_string()})?;
        let Some(stdout)=child.stdout.take() else {
            let _=child.kill();
            let _=child.wait();
            self.fail(expected_gen,"worker-start-failed");
            return Err("missing-worker-output".to_string());
        };
        let child_stderr = child.stderr.take();
        let child_stdin=child.stdin.take();
        let Some(generation)=self.attach_child(expected_gen,child,child_stdin) else {
            return Ok(());
        };
        if let Some(stderr) = child_stderr {
            let stderr_collector = self.clone();
            std::thread::Builder::new()
                .name(format!("collector-stderr-{generation}"))
                .spawn(move || {
                    let mut reader = BufReader::new(stderr);
                    let mut logged_stderr_error = false;
                    loop {
                        match read_bounded_stderr_line(&mut reader, STDERR_LINE_MAX_BYTES) {
                            Ok(None) | Err(_) => break,
                            Ok(Some(line)) => {
                                let mut r = stderr_collector.0.lock().unwrap_or_else(|e| e.into_inner());
                                if r.generation != generation {
                                    break;
                                }
                                push_stderr_line(&mut r.stderr_ring, &line);
                                if !logged_stderr_error && !line.trim().is_empty() {
                                    logged_stderr_error = true;
                                    crate::diagnostics::collector_worker_event("worker-stderr", None);
                                }
                            }
                        }
                    }
                })
                .ok();
        }
        let this=self.clone();let handle=app.clone();
        std::thread::spawn(move||{
            let catalog=match collection::catalog_arc(){Ok(c)=>c,Err(_)=>{this.fail(generation,"catalog-error");return;}};
            let mut reader=BufReader::new(stdout);
            let mut protocol_error = false;
            loop {
                let mut bytes=Vec::new();
                // Bound each worker record before allocating a full line.
                let read=std::io::Read::take(&mut reader,262145).read_until(b'\n',&mut bytes);
                match read {Ok(0)|Err(_)=>break,_=>{}}
                if bytes.len()>262144 || bytes.last()!=Some(&b'\n'){protocol_error = true; this.fail(generation,"worker-protocol-error");break;}
                let input=match std::str::from_utf8(&bytes){Ok(v)=>v,Err(_)=>continue};
                let v:serde_json::Value=match serde_json::from_str(input){Ok(v)=>v,Err(_)=>continue};
                let mut r=this.0.lock().unwrap_or_else(|e|e.into_inner());
                if r.generation!=generation {break;}
                if v["schemaVersion"]!=1 {continue;}
                let active=if matches!(v["type"].as_str(),Some("capture-start"|"inventory"|"trade-candidate"|"relic"|"relic-selection"|"relic-selection-ended"|"relic-rewards-ended"|"riven-capture")){handle.state::<AppState>().0.lock().ok().and_then(|db|db.active_scope().ok())}else{None};
                match v["type"].as_str() {
                    Some("capture-start")=>{if let (Some(id),Some(started),Some(active))=(v["captureId"].as_str(),v["startedAt"].as_str(),active.as_deref()){r.capture_start(id,started,active);}}
                    Some("capture-end")=>{if let Some(id)=v["captureId"].as_str(){r.captures.remove(id);}}
                    Some("status")=> {let code=v["code"].as_str().unwrap_or("watching");r.status.code=if ["starting","watching","waiting-game","waiting-log","ocr-error","capturing","inventory-observed","relic-detected"].contains(&code){code}else{"watching"}.into();}
                    Some("inventory")=> {
                        if v["captureId"].as_str().and_then(|id|active.as_deref().and_then(|scope|r.capture_result(id,scope))).is_none(){continue;}
                        let state=handle.state::<AppState>();
                        if let Ok(db)=state.0.lock() {
                            if let Ok(old)=db.load_collection() {
                                if let Ok(s)=merge_inventory(old,input,&catalog) {
                                    if db.save_collection(&s).is_ok() {r.status.last_inventory_at=Some(s.captured_at.clone());r.status.observed_items=s.counts.len();r.status.code="inventory-observed".into();let _=handle.emit("collection-updated",());}
                                }
                            }
                        };
                    }
                    Some("trade-candidate")=> {
                        let Some(binding)=v["captureId"].as_str().and_then(|id|active.as_deref().and_then(|scope|r.capture_result(id,scope))) else{continue;};
                        if v["candidate"].is_object(){
                            let mut event=v.clone();
                            event["accountScope"]=binding.scope.clone().into();
                            event["captureStartedAt"]=binding.started_at.into();
                            let _=handle.emit("trade-candidate",&event);
                            let cand=&event["candidate"];
                            if let (Some(name),Some(platinum))=(cand["name"].as_str(),cand["platinum"].as_u64()){
                                crate::game_events::notify_trade_whisper(
                                    &handle,
                                    &binding.scope,
                                    cand["id"].as_str().unwrap_or(""),
                                    cand["partner"].as_str(),
                                    cand["intent"].as_str().unwrap_or("buy"),
                                    name,
                                    platinum,
                                    cand["quantity"].as_u64().unwrap_or(1) as u32,
                                    "chat-ocr",
                                    event["capturedAt"].as_str(),
                                );
                            }
                        }
                    }
                    Some("relic-rewards-ended")=>{
                        let Some(_binding)=v["captureId"].as_str().and_then(|id|active.as_deref().and_then(|scope|r.capture_result(id,scope)))else{continue;};
                        if matches!(v["evidence"].as_str(),Some("ocr"|"game-log")){if let Some(overlays)=handle.try_state::<Arc<crate::overlays::Service>>(){overlays.dismiss(&handle,"relic-rewards");}let _=handle.emit("game-relic-rewards-ended",());}
                    }
                    Some("relic-selection")=>{
                        let Some(binding)=v["captureId"].as_str().and_then(|id|active.as_deref().and_then(|scope|r.capture_result(id,scope)))else{continue;};
                        if v["evidence"]!="ocr"||!matches!(v["era"].as_str(),Some("Lith"|"Meso"|"Neo"|"Axi"|"Requiem")){continue;}
                        let Some(session)=v["selectionSession"].as_str().filter(|s|!s.is_empty()&&s.len()<=100&&s.bytes().all(|c|c.is_ascii_alphanumeric()||c==b'-'))else{continue;};
                        let payload=serde_json::json!({"accountScope":binding.scope,"capturedAt":v["capturedAt"],"era":v["era"],"selectionSession":session,"eraEvidence":"selection-title-ocr"});
                        if let Some(overlays)=handle.try_state::<Arc<crate::overlays::Service>>(){overlays.dismiss(&handle,"relic-rewards");let _=overlays.show(&handle,"relic-recommendations",payload,false);}
                    }
                    Some("relic-selection-ended")=>{
                        let Some(binding)=v["captureId"].as_str().and_then(|id|active.as_deref().and_then(|scope|r.capture_result(id,scope)))else{continue;};
                        if v["evidence"]!="ocr"{continue;}
                        if let (Some(overlays),Some(session))=(handle.try_state::<Arc<crate::overlays::Service>>(),v["selectionSession"].as_str()){
                            overlays.end_relic_selection(&handle,&binding.scope,session);
                        }
                    }
                    Some("riven-capture")=>{
                        let Some(binding)=v["captureId"].as_str().and_then(|id|active.as_deref().and_then(|scope|r.capture_result(id,scope)))else{continue;};
                        if v["evidence"]!="ocr"||!matches!(v["mode"].as_str(),Some("single"|"comparison"|"unknown"))||v["cards"].as_array().is_none_or(|cards|cards.is_empty()||cards.len()>2)||input.len()>65536{continue;}
                        let Some(cards)=v["cards"].as_array()else{continue;};
                        if cards.iter().any(|card|card["weaponId"].as_str().is_none_or(|id|!catalog.items.iter().any(|i|i.id==id))||card["attributes"].as_array().is_none_or(|a|!(2..=4).contains(&a.len()))){continue;}
                        let mut payload=v.clone();payload["accountScope"]=binding.scope.into();payload["captureStartedAt"]=binding.started_at.into();
                        if let Some(overlays)=handle.try_state::<Arc<crate::overlays::Service>>(){let kind=if payload["mode"]=="comparison"{"riven-reroll"}else{"riven-chat"};let _=overlays.show(&handle,kind,payload.clone(),false);}
                        let _=handle.emit("riven-capture",payload);
                    }
                    Some("relic")=> {
                        let Some(binding)=v["captureId"].as_str().and_then(|id|active.as_deref().and_then(|scope|r.capture_result(id,scope))) else{continue;};
                        // Persist only catalogue IDs, recognised labels and scalar confidence.
                        if let Some(cards)=v["cards"].as_array().filter(|a|a.len()<=4) {
                            let clean=clean_relic_cards(cards,&catalog);
                            r.status.last_relic=Some(serde_json::json!({"capturedAt":v["capturedAt"].as_str(),"captureId":v["captureId"].as_str(),"captureStartedAt":binding.started_at,"accountScope":binding.scope,"cards":clean,"rewardSession":v["rewardSession"].as_str()}));r.status.code="relic-detected".into();
                            if let Some(payload)=r.status.last_relic.clone(){let _=handle.emit("game-relic-rewards",&payload);if let Some(overlays)=handle.try_state::<Arc<crate::overlays::Service>>(){let _=overlays.show(&handle,"relic-rewards",payload,false);}}
                        }
                    }
                    _=>{}
                }
                let _=handle.emit("collector-updated",&r.status);
            }
            let (exited_child, schedule_restart) = {
                let mut r = this.0.lock().unwrap_or_else(|e| e.into_inner());
                if r.generation == generation {
                    r.stdin_tx = None;
                    let taken_child = r.child.take();
                    r.status.running = false;
                    let now = Instant::now();
                    if should_reset_restart_counter(r.worker_started_at, now) {
                        r.consecutive_restarts = 0;
                    }
                    r.worker_started_at = None;
                    if r.status.enabled && !protocol_error {
                        let next_attempt = r.consecutive_restarts.saturating_add(1);
                        let jitter_seed = chrono::Utc::now()
                            .timestamp_nanos_opt()
                            .unwrap_or(0)
                            .unsigned_abs();
                        if let Some(delay_ms) = restart_backoff_ms(next_attempt, jitter_seed) {
                            r.consecutive_restarts = next_attempt;
                            r.status.restart_count = next_attempt;
                            r.status.code = "worker-restarting".into();
                            crate::diagnostics::collector_worker_event(
                                "worker-restarting",
                                Some(next_attempt),
                            );
                            let _ = handle.emit("collector-updated", &r.status);
                            (taken_child, Some((generation, delay_ms)))
                        } else {
                            r.status.code = "worker-exited".into();
                            crate::diagnostics::collector_worker_event(
                                "worker-crashed-limit",
                                Some(r.consecutive_restarts),
                            );
                            let _ = handle.emit("collector-updated", &r.status);
                            (taken_child, None)
                        }
                    } else {
                        if !protocol_error {
                            r.status.code = "worker-exited".into();
                        }
                        let _ = handle.emit("collector-updated", &r.status);
                        (taken_child, None)
                    }
                } else {
                    (None, None)
                }
            };
            if let Some(mut c) = exited_child {
                let _ = c.kill();
                let _ = c.wait();
            }
            if let Some((expected_gen, delay_ms)) = schedule_restart {
                let restart_collector = this.clone();
                let restart_handle = handle.clone();
                let _ = std::thread::Builder::new()
                    .name(format!("collector-restart-{expected_gen}"))
                    .spawn(move || {
                        let deadline = Instant::now() + Duration::from_millis(delay_ms);
                        while Instant::now() < deadline {
                            std::thread::sleep(Duration::from_millis(100));
                            let still_pending = {
                                let r = restart_collector.0.lock().unwrap_or_else(|e| e.into_inner());
                                r.status.enabled && r.generation == expected_gen
                            };
                            if !still_pending {
                                return;
                            }
                        }
                        if restart_collector
                            .start_internal(&restart_handle, Some(expected_gen))
                            .is_err()
                        {
                            let status = restart_collector.status();
                            let _ = restart_handle.emit("collector-updated", &status);
                        }
                    });
            }
        });
        Ok(())
    }
    fn fail(&self,expected_gen:u64,code:&str){
        let child_to_kill = {
            let mut r=self.0.lock().unwrap_or_else(|e|e.into_inner());
            if !r.status.enabled || r.generation!=expected_gen {return;}
            r.stdin_tx=None;
            let prev = r.child.take();
            r.status.running=false;
            r.status.code=code.into();
            r.sync_ocr_gate();
            prev
        };
        if let Some(mut child) = child_to_kill {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}
fn write_if_size_differs(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if std::fs::metadata(path).is_ok_and(|meta| meta.is_file() && meta.len() == bytes.len() as u64)
        && std::fs::read(path).ok().as_deref() == Some(bytes)
    {
        return Ok(());
    }
    std::fs::write(path, bytes)
}
fn resolve_sidecar(exe: &Path, resource_dir: Option<&Path>) -> Option<PathBuf> {
    [
        exe.parent().map(|p| p.join("collector/myframe-collector.exe")),
        resource_dir.map(|p| p.join("collector/myframe-collector.exe")),
    ]
    .into_iter()
    .flatten()
    .find(|p| p.is_file())
}
fn resolve_dev_rust_sidecar(manifest: &Path) -> Option<PathBuf> {
    [
        manifest.join("../../collector-rs/dist/myframe-collector/myframe-collector.exe"),
        manifest.join("../../collector-rs/target/release/myframe-collector.exe"),
        manifest.join("collector-bin/myframe-collector/myframe-collector.exe"),
    ]
    .into_iter()
    .find(|p| p.is_file())
}
static COLLECTOR_TOGGLE_LOCK: Mutex<()> = Mutex::new(());

fn should_invalidate_on_pid_change(previous_pid: Option<u32>, pid: Option<u32>) -> bool {
    previous_pid.is_some() && pid.is_some() && previous_pid != pid
}

fn read_bounded_stderr_line<R: BufRead>(
    reader: &mut R,
    max_bytes: usize,
) -> std::io::Result<Option<String>> {
    let mut kept = Vec::new();
    let mut saw_any = false;
    loop {
        let buf = reader.fill_buf()?;
        if buf.is_empty() {
            break;
        }
        saw_any = true;
        let (consume, found_nl) = match buf.iter().position(|&b| b == b'\n') {
            Some(pos) => (pos + 1, true),
            None => (buf.len(), false),
        };
        if kept.len() < max_bytes {
            let take = consume.min(max_bytes - kept.len());
            kept.extend_from_slice(&buf[..take]);
        }
        reader.consume(consume);
        if found_nl {
            break;
        }
    }
    if !saw_any {
        return Ok(None);
    }
    trim_incomplete_utf8_tail(&mut kept);
    Ok(Some(String::from_utf8_lossy(&kept).into_owned()))
}

fn trim_incomplete_utf8_tail(bytes: &mut Vec<u8>) {
    let len = bytes.len();
    if len == 0 {
        return;
    }
    let min_start = len.saturating_sub(4);
    let mut lead = len - 1;
    while lead > min_start && (bytes[lead] & 0xC0) == 0x80 {
        lead -= 1;
    }
    if let Err(err) = std::str::from_utf8(&bytes[lead..]) {
        if err.error_len().is_none() {
            bytes.truncate(lead);
        }
    }
}

#[tauri::command]
pub fn collector_status(state:tauri::State<Collector>)->Status {state.status()}
#[tauri::command]
pub async fn collector_set_enabled(enabled:bool,app:tauri::AppHandle)->Result<Status,String>{
    tauri::async_runtime::spawn_blocking(move||{
        let _perf=crate::diagnostics::perf_scope("collector_set_enabled");
        let _toggle_guard = COLLECTOR_TOGGLE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let state=app.state::<Collector>();
        let active = {
            let app_state = app.state::<AppState>();
            let db = app_state.0.lock().map_err(|_| "database-lock")?;
            db.set_auto_collect(enabled)?;
            db.active_scope().ok()
        };
        if enabled {
            let already_running={
                let mut r=state.0.lock().unwrap_or_else(|e|e.into_inner());
                let was_enabled=r.status.enabled;
                r.status.enabled=true;
                if r.status.safe_mode && r.live_scope.is_none() {
                    r.set_safe_scope(active.as_deref());
                }
                r.sync_ocr_gate();
                if r.status.scan_code=="stopped"{r.status.scan_code=if r.status.safe_mode{"safe-mode-ocr-only"}else{"waiting-data"}.into();}
                if !was_enabled{r.refresh_requested=true;r.manual_refresh_requested=true;}
                was_enabled&&r.status.running&&r.child.is_some()
            };
            if !already_running {let _=state.start(&app);}
        } else {state.stop();}
        let status=state.status();let _=app.emit("collector-updated",&status);Ok(status)
    }).await.map_err(|_|crate::i18n_error::code("COLLECTOR_TOGGLE_TASK_FAILED"))?
}

#[tauri::command]
pub fn collector_request_refresh(state:tauri::State<Collector>)->bool {
 state.request_refresh()
}

#[tauri::command]
pub fn collector_stderr_tail(state: tauri::State<Collector>) -> Vec<String> {
    state.stderr_tail()
}

#[cfg(test)] mod tests {
    use super::*;
    fn input(count:u64)->String{serde_json::json!({"schemaVersion":1,"capturedAt":chrono::Utc::now().to_rfc3339(),"observations":[{"itemId":"a","quantity":count}]}).to_string()}
    fn catalog()->collection::Catalog{serde_json::from_value(serde_json::json!({"items":[{"id":"a","name":"A","zh":"甲","category":"resource","prime":false,"masteryReq":0,"maxRank":0,"xpPerRank":0,"vaulted":null}]})).unwrap()}
    #[test] fn absolute_partial_counts_preserve_other_data(){let mut old=collection::Snapshot{schema_version:1,captured_at:"2026-01-01T00:00:00Z".into(),source:"import".into(),complete:true,..Default::default()};old.counts.insert("other".into(),8);old.favorites.insert("a".into());let s=merge_inventory(Some(old),&input(4),&catalog()).unwrap();let s=merge_inventory(Some(s),&input(4),&catalog()).unwrap();assert_eq!(s.counts["a"],4);assert_eq!(s.counts["other"],8);assert!(s.favorites.contains("a"));assert!(!s.complete);assert_eq!(collection::count(&s,"unseen"),None);}
    #[test] fn rejects_unknown_duplicate_and_stale_observations(){let c=catalog();let mut v:serde_json::Value=serde_json::from_str(&input(1)).unwrap();v["observations"][0]["itemId"]="foreign".into();assert!(merge_inventory(None,&v.to_string(),&c).is_err());let mut v:serde_json::Value=serde_json::from_str(&input(1)).unwrap();let row=v["observations"][0].clone();v["observations"].as_array_mut().unwrap().push(row);assert!(merge_inventory(None,&v.to_string(),&c).is_err());v["capturedAt"]="2020-01-01T00:00:00Z".into();assert!(merge_inventory(None,&v.to_string(),&c).is_err());}
    #[test] fn unidentified_screen_observations_cannot_modify_identified_account(){let mut old=collection::Snapshot::default();old.account_scope=crate::account_scope::from_value(&serde_json::json!({"AccountId":"synthetic-A"})).unwrap();assert!(merge_inventory(Some(old),&input(4),&catalog()).is_err());}

    #[test]fn manual_account_change_cancels_only_old_helper_token_without_stopping_worker(){
        let collector=Collector::default();let mut r=collector.0.lock().unwrap();r.status.enabled=true;r.status.running=true;r.generation=17;
        let old=r.token();assert!(r.request_current(old));r.invalidate_account();
        assert!(!r.request_current(old));assert!(r.request_current(r.token()));assert_eq!(r.generation,17);assert!(r.status.running);assert!(r.status.enabled);assert!(r.refresh_requested);
    }
    #[test]fn capture_results_require_confirmed_identity_at_start_and_same_epoch_at_completion(){
        let collector=Collector::default();let mut r=collector.0.lock().unwrap();
        let a=crate::account_scope::from_value(&serde_json::json!({"AccountId":"A"})).unwrap().unwrap();let b=crate::account_scope::from_value(&serde_json::json!({"AccountId":"B"})).unwrap().unwrap();let now=chrono::Utc::now().to_rfc3339();
        r.capture_start("1:unknown",&now,&a);assert!(r.capture_result("1:unknown",&a).is_none());
        r.live_scope=Some(a.clone());r.capture_start("1:first",&now,&a);assert!(r.capture_result("1:first",&a).is_some());assert!(r.capture_result("1:first",&b).is_none());
        r.invalidate_account();assert!(r.capture_result("1:first",&a).is_none());
        r.capture_start("1:unconfirmed",&now,&b);assert!(r.capture_result("1:unconfirmed",&b).is_none());
        r.live_scope=Some(b.clone());r.capture_start("1:second",&now,&b);let binding=r.capture_result("1:second",&b).unwrap();assert_eq!(binding.scope,b);assert_eq!(binding.started_at,now);assert!(r.capture_result("1:first",&b).is_none());
        r.captures.remove("1:second");assert!(r.capture_result("1:second",&b).is_none());
    }

    #[test]fn confirmed_player_name_survives_missing_log_only_within_the_same_account(){
        let mut old=collection::Snapshot::default();old.account_scope=Some("account-A".into());old.player_profile=Some(collection::PlayerProfile{name:Some("Actual.Name".into()),platinum:Some(999),..Default::default()});
        let mut fresh=collection::Snapshot::default();fresh.account_scope=old.account_scope.clone();
        retain_known_player_name(Some(&old),&mut fresh);assert_eq!(fresh.player_profile.as_ref().unwrap().name.as_deref(),Some("Actual.Name"));assert_eq!(fresh.player_profile.as_ref().unwrap().platinum,None);
        fresh.player_profile.as_mut().unwrap().name=Some("Renamed.Name".into());retain_known_player_name(Some(&old),&mut fresh);assert_eq!(fresh.player_profile.as_ref().unwrap().name.as_deref(),Some("Renamed.Name"));
        for scope in [None,Some("account-B".into())]{let mut other=collection::Snapshot::default();other.account_scope=scope;retain_known_player_name(Some(&old),&mut other);assert!(other.player_profile.is_none());}
    }

    #[test]
    fn login_invalidation_allows_initial_log_flush_and_catches_switches_or_logout() {
        let dir = std::env::temp_dir().join(format!(
            "myframe-login-inv-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let p_a = dir.join("a.log");
        let p_b = dir.join("b.log");
        std::fs::write(&p_a, b"1 Sys [Info]: Logged in TennoA (account)\n").unwrap();
        std::fs::write(&p_b, b"2 Sys [Info]: Logged in TennoB (account)\n").unwrap();
        let id_a = crate::player_identity::read(&p_a).unwrap();
        let id_b = crate::player_identity::read(&p_b).unwrap();
        let _ = std::fs::remove_dir_all(&dir);

        assert!(!login_invalidated(None, None));
        assert!(!login_invalidated(None, Some(&id_a)));
        assert!(!login_invalidated(Some(&id_a), Some(&id_a)));
        assert!(login_invalidated(Some(&id_a), Some(&id_b)));
        assert!(login_invalidated(Some(&id_a), None));
    }

    #[test]
    fn stop_resets_stuck_helper_fetching_and_backoff_is_snappy() {
        let collector = Collector::default();
        {
            let mut r = collector.0.lock().unwrap();
            r.status.enabled = true;
            r.status.scan_code = "helper-fetching".into();
        }
        collector.stop();
        assert_eq!(collector.status().scan_code, "stopped");
        assert_eq!(next_refresh_delay(true, "helper-current").as_secs(), 120);
        assert_eq!(next_refresh_delay(false, "helper-session-unavailable").as_secs(), 10);
        assert_eq!(next_refresh_delay(false, "helper-network-failed").as_secs(), 15);
    }

    #[test]
    fn account_switch_emits_collection_updated_even_when_unchanged_and_transient_cache_errors_do_not_latch() {
        assert!(should_emit_collection_updated(true, crate::acquisition::Decision::Unchanged));
        assert!(!should_emit_collection_updated(false, crate::acquisition::Decision::Unchanged));
        assert!(should_emit_collection_updated(false, crate::acquisition::Decision::Accept));
        assert!(should_latch_cache_stamp(true, true, "helper-current"));
        assert!(!should_latch_cache_stamp(false, false, "waiting-data"));
        assert!(!should_latch_cache_stamp(false, true, "helper-invalid-inventory:storage-lock"));
        assert!(should_latch_cache_stamp(false, true, "helper-invalid-inventory:identity-selection-blocked"));
    }

    #[test]
    fn invalidate_if_epoch_clears_live_scope_only_when_enabled_and_epoch_matches() {
        let collector = Collector::default();
        let mut r = collector.0.lock().unwrap();
        r.status.enabled = false;
        r.live_scope = Some("acct-v1-a".into());
        r.scope_epoch = 3;
        assert!(!r.invalidate_if_epoch(3));
        assert_eq!(r.live_scope.as_deref(), Some("acct-v1-a"));
        assert_eq!(r.scope_epoch, 3);

        r.status.enabled = true;
        assert!(!r.invalidate_if_epoch(2));
        assert_eq!(r.live_scope.as_deref(), Some("acct-v1-a"));
        assert_eq!(r.scope_epoch, 3);

        assert!(r.invalidate_if_epoch(3));
        assert!(r.live_scope.is_none());
        assert_eq!(r.scope_epoch, 4);
        assert_eq!(r.account_generation, 1);
        assert!(r.refresh_requested);
        assert!(r.manual_refresh_requested);
    }

    #[test]
    fn game_exit_grace_preserves_binding_for_one_tick_and_clears_on_finish_or_invalidate() {
        let collector = Collector::default();
        {
            let mut r = collector.0.lock().unwrap();
            r.status.enabled = true;
            r.live_scope = Some("acct-v1-a".into());
            r.scope_epoch = 2;
            assert!(r.begin_game_exit());
            assert!(r.game_exiting);
        }
        let s1 = collector.arbitration_state();
        assert_eq!(s1.binding, Some(("acct-v1-a".into(), 2)));
        assert!(s1.game_exiting);

        {
            let mut r = collector.0.lock().unwrap();
            assert!(!r.begin_game_exit());
            assert!(r.finish_game_exit());
            assert!(!r.game_exiting);
            assert_eq!(r.scope_epoch, 3);
            assert!(r.live_scope.is_none());
            // Subsequent finish_game_exit while closed does not spin scope_epoch or report a change.
            assert!(!r.finish_game_exit());
            assert_eq!(r.scope_epoch, 3);
        }
    }

    #[test]
    fn finish_game_exit_reports_changed_only_on_status_transition() {
        let collector = Collector::default();
        let mut r = collector.0.lock().unwrap();
        // First closed tick transitions waiting-data -> game-not-running.
        assert!(r.finish_game_exit());
        assert_eq!(r.status.scan_code, "game-not-running");
        assert_eq!(r.status.account_code, "game-not-running");
        // Repeated idle ticks while Warframe is closed produce no status diff (no IPC spam).
        assert!(!r.finish_game_exit());
        assert!(!r.finish_game_exit());

        // Cached/saved inventory source updates account_code once, then stays quiet.
        r.status.inventory_source = Some("alecaframe-cache".into());
        assert!(r.finish_game_exit());
        assert_eq!(r.status.account_code, "cached");
        assert!(!r.finish_game_exit());
    }

    #[test]
    fn clean_relic_cards_preserves_valid_quantity_and_filters_unknown_ids() {
        let c = catalog();
        let raw = vec![
            serde_json::json!({"itemId": "a", "text": "2x Forma Blueprint", "quantity": 2}),
            serde_json::json!({"itemId": "a", "text": "Forma Blueprint"}),
            serde_json::json!({"itemId": "unknown", "text": "2x Unknown Prime", "quantity": 2}),
            serde_json::json!({"itemId": "a", "text": "Bad qty", "quantity": 0}),
        ];
        let cleaned = clean_relic_cards(&raw, &c);
        assert_eq!(cleaned[0]["itemId"], "a");
        assert_eq!(cleaned[0]["matchStatus"], "matched");
        assert_eq!(cleaned[0]["quantity"], 2);
        assert_eq!(cleaned[1]["matchStatus"], "matched");
        assert!(cleaned[1].get("quantity").is_none());
        assert!(cleaned[2]["itemId"].is_null());
        assert_eq!(cleaned[2]["matchStatus"], "unresolved");
        assert_eq!(cleaned[2]["quantity"], 2);
        assert!(cleaned[3].get("quantity").is_none());

        let overlapping = vec![
            serde_json::json!({"itemId": "a", "text": "Vadarya Prime Barrel", "ocrConfidence": 0.91, "box": [1130.0, 640.0, 290.0, 42.0]}),
            serde_json::json!({"itemId": "a", "text": "Vadarya Prime Barrel", "ocrConfidence": 0.97, "box": [1142.0, 644.0, 285.0, 42.0]}),
        ];
        let deduped = clean_relic_cards(&overlapping, &c);
        assert_eq!(deduped.len(), 1);
        assert_eq!(deduped[0]["itemId"], "a");
    }

    #[test]
    fn ocr_gate_transitions_across_enabled_live_sync_exit_and_stop() {
        let collector = Collector::default();
        assert_eq!(collector.status().ocr_gate, "stopped");
        let serialized = serde_json::to_value(collector.status()).unwrap();
        assert_eq!(serialized["ocrGate"], "stopped");

        {
            let mut r = collector.0.lock().unwrap();
            r.status.enabled = true;
            assert!(r.sync_ocr_gate());
            assert_eq!(r.status.ocr_gate, "waiting-live-sync");

            r.live_scope = Some("acct-v1-a".into());
            assert!(r.sync_ocr_gate());
            assert_eq!(r.status.ocr_gate, "ready");

            r.invalidate_account();
            assert_eq!(r.status.ocr_gate, "waiting-live-sync");
            assert!(r.live_scope.is_none());

            r.live_scope = Some("acct-v1-a".into());
            r.sync_ocr_gate();
            assert_eq!(r.status.ocr_gate, "ready");

            assert!(r.finish_game_exit());
            assert_eq!(r.status.ocr_gate, "waiting-live-sync");
        }

        collector.stop();
        assert_eq!(collector.status().ocr_gate, "stopped");
        // Best-effort control channel when no worker stdin is attached must not panic.
        collector.send_control(serde_json::json!({"type": "reward-close"}));
    }

    #[test]
    fn resolve_sidecar_checks_exe_parent_and_resource_dir() {
        let dir = std::env::temp_dir().join(format!(
            "myframe-sidecar-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let exe_dir = dir.join("bin");
        let res_dir = dir.join("resources");
        std::fs::create_dir_all(&exe_dir).unwrap();
        std::fs::create_dir_all(res_dir.join("collector")).unwrap();
        let exe = exe_dir.join("myframe-desktop.exe");

        assert!(resolve_sidecar(&exe, Some(&res_dir)).is_none());

        let res_sidecar = res_dir.join("collector/myframe-collector.exe");
        std::fs::write(&res_sidecar, b"stub").unwrap();
        assert_eq!(
            resolve_sidecar(&exe, Some(&res_dir)).as_deref(),
            Some(res_sidecar.as_path())
        );

        std::fs::create_dir_all(exe_dir.join("collector")).unwrap();
        let exe_sidecar = exe_dir.join("collector/myframe-collector.exe");
        std::fs::write(&exe_sidecar, b"stub").unwrap();
        assert_eq!(
            resolve_sidecar(&exe, Some(&res_dir)).as_deref(),
            Some(exe_sidecar.as_path())
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn resolve_dev_rust_sidecar_prefers_dist_then_target_release() {
        let dir = std::env::temp_dir().join(format!(
            "myframe-dev-rust-sidecar-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let manifest = dir.join("desktop/src-tauri");
        std::fs::create_dir_all(&manifest).unwrap();
        assert!(resolve_dev_rust_sidecar(&manifest).is_none());

        let staged = manifest.join("collector-bin/myframe-collector/myframe-collector.exe");
        std::fs::create_dir_all(staged.parent().unwrap()).unwrap();
        std::fs::write(&staged, b"staged").unwrap();
        assert_eq!(resolve_dev_rust_sidecar(&manifest).as_deref(), Some(staged.as_path()));

        let target_rel = dir.join("collector-rs/target/release/myframe-collector.exe");
        std::fs::create_dir_all(target_rel.parent().unwrap()).unwrap();
        std::fs::write(&target_rel, b"release").unwrap();
        assert_eq!(
            resolve_dev_rust_sidecar(&manifest).unwrap().canonicalize().unwrap(),
            target_rel.canonicalize().unwrap()
        );

        let dist_exe = dir.join("collector-rs/dist/myframe-collector/myframe-collector.exe");
        std::fs::create_dir_all(dist_exe.parent().unwrap()).unwrap();
        std::fs::write(&dist_exe, b"dist").unwrap();
        assert_eq!(
            resolve_dev_rust_sidecar(&manifest).unwrap().canonicalize().unwrap(),
            dist_exe.canonicalize().unwrap()
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn request_refresh_skips_duplicate_when_helper_active_and_write_if_size_differs_skips_unchanged()
    {
        let collector = Collector::default();
        assert!(!collector.request_refresh());
        {
            let mut r = collector.0.lock().unwrap();
            r.status.enabled = true;
            r.helper_active = true;
        }
        assert!(collector.request_refresh());
        {
            let mut r = collector.0.lock().unwrap();
            assert!(!r.refresh_requested);
            assert!(!r.manual_refresh_requested);
            r.helper_active = false;
            r.status.scan_code = "helper-fetching".into();
        }
        assert!(collector.request_refresh());
        {
            let mut r = collector.0.lock().unwrap();
            assert!(!r.refresh_requested);
            assert!(!r.manual_refresh_requested);
            r.status.scan_code = "helper-current".into();
        }
        assert!(collector.request_refresh());
        {
            let r = collector.0.lock().unwrap();
            assert!(r.refresh_requested);
            assert!(r.manual_refresh_requested);
        }

        let dir = std::env::temp_dir().join(format!(
            "myframe-write-size-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("catalog.json");
        write_if_size_differs(&file, b"abcd").unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"abcd");
        write_if_size_differs(&file, b"wxyz").unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"wxyz");
        write_if_size_differs(&file, b"abcdef").unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"abcdef");
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn spawn_idle_child() -> Child {
        let mut cmd = if cfg!(windows) {
            let mut c = Command::new("cmd");
            c.args(["/C", "findstr", "^"]);
            c
        } else {
            Command::new("cat")
        };
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn dummy child")
    }

    #[test]
    fn start_generation_guards_stale_attach_and_fail_without_re_enabling() {
        let collector = Collector::default();
        // Unconditionally bumps generation even when no prior child exists.
        let g1 = collector.begin_start();
        assert_eq!(g1, 1);
        let g2 = collector.begin_start();
        assert_eq!(g2, 2);

        // Stale generation attach is rejected and kills the newly spawned child.
        let mut stale_child = spawn_idle_child();
        let stale_stdin = stale_child.stdin.take();
        assert!(collector.attach_child(g1, stale_child, stale_stdin).is_none());
        assert!(collector.0.lock().unwrap().child.is_none());
        assert!(!collector.status().running);

        // Stop while start g2 is in flight: attach must bail, kill child, and stay disabled.
        collector.stop();
        assert!(!collector.status().enabled);
        assert_eq!(collector.status().code, "stopped");
        let mut stopped_child = spawn_idle_child();
        let stopped_stdin = stopped_child.stdin.take();
        assert!(collector.attach_child(g2, stopped_child, stopped_stdin).is_none());
        assert!(!collector.status().enabled);
        assert!(!collector.status().running);
        assert_eq!(collector.status().code, "stopped");

        // fail() with stale generation is a no-op and never forces enabled = true.
        collector.fail(g2, "worker-start-failed");
        assert!(!collector.status().enabled);
        assert_eq!(collector.status().code, "stopped");

        // Even if generation matches while disabled, fail() does NOT force enabled = true.
        let current_gen = collector.0.lock().unwrap().generation;
        collector.fail(current_gen, "worker-start-failed");
        assert!(!collector.status().enabled);
        assert_eq!(collector.status().code, "stopped");

        // Valid start + attach kills any leftover child before storing the new one.
        let g3 = collector.begin_start();
        let leftover = spawn_idle_child();
        let leftover_pid = leftover.id();
        collector.0.lock().unwrap().child = Some(leftover);
        let mut fresh_child = spawn_idle_child();
        let fresh_pid = fresh_child.id();
        let fresh_stdin = fresh_child.stdin.take();
        assert_eq!(collector.attach_child(g3, fresh_child, fresh_stdin), Some(g3));
        assert!(collector.status().running);
        assert_eq!(
            collector.0.lock().unwrap().child.as_ref().map(|c| c.id()),
            Some(fresh_pid)
        );
        assert_ne!(fresh_pid, leftover_pid);

        // Matching enabled generation fail() updates code and marks not running.
        collector.fail(g3, "worker-protocol-error");
        assert!(collector.status().enabled);
        assert!(!collector.status().running);
        assert_eq!(collector.status().code, "worker-protocol-error");

        collector.stop();
    }

    #[test]
    fn alecaframe_cache_precedence_rejection_preserves_scan_code() {
        let collector = Collector::default();
        let mut r = collector.0.lock().unwrap();
        r.status.scan_code = "helper-current".into();

        // Scope or acquisition precedence rejections from alecaframe-cache must not clobber scan_code.
        assert!(!r.reject_precedence("alecaframe-cache", "identity-selection-blocked"));
        assert_eq!(r.status.scan_code, "helper-current");
        assert!(!r.reject_precedence("alecaframe-cache", "acquisition-live-preferred"));
        assert_eq!(r.status.scan_code, "helper-current");
        assert!(!r.reject_precedence("alecaframe-cache", "acquisition-older"));
        assert_eq!(r.status.scan_code, "helper-current");

        // Live helper rejections still surface on scan_code.
        assert!(!r.reject_precedence("warframe-api-helper", "acquisition-incomplete"));
        assert_eq!(r.status.scan_code, "helper-invalid-inventory:acquisition-incomplete");
    }

    #[test]
    fn worker_restart_backoff_and_stderr_ring_are_bounded() {
        // Exponential backoff with jitter up to 5 attempts, None after 5.
        for attempt in 1..=MAX_WORKER_RESTARTS {
            let min_ms = 1000u64 << (attempt - 1);
            let max_ms = min_ms + (min_ms / 4);
            let d0 = restart_backoff_ms(attempt, 0).unwrap();
            let d1 = restart_backoff_ms(attempt, 999_999).unwrap();
            assert_eq!(d0, min_ms);
            assert!(d1 >= min_ms && d1 < max_ms);
        }
        assert!(restart_backoff_ms(0, 0).is_none());
        assert!(restart_backoff_ms(MAX_WORKER_RESTARTS + 1, 0).is_none());

        // Healthy run reset after >= 60s
        let now = Instant::now();
        assert!(!should_reset_restart_counter(None, now));
        assert!(!should_reset_restart_counter(
            Some(now - Duration::from_secs(HEALTHY_RUN_RESET_SECS - 1)),
            now
        ));
        assert!(should_reset_restart_counter(
            Some(now - Duration::from_secs(HEALTHY_RUN_RESET_SECS)),
            now
        ));

        // Stderr ring buffer keeps strictly latest 64 sanitized non-empty lines.
        let mut ring = VecDeque::new();
        push_stderr_line(&mut ring, "   \r\n");
        assert!(ring.is_empty());
        for i in 0..(STDERR_RING_CAPACITY + 10) {
            push_stderr_line(&mut ring, &format!("err-line-{i}\x07\n"));
        }
        assert_eq!(ring.len(), STDERR_RING_CAPACITY);
        assert_eq!(ring.front().unwrap(), "err-line-10");
        assert_eq!(
            ring.back().unwrap(),
            &format!("err-line-{}", STDERR_RING_CAPACITY + 9)
        );
    }

    #[test]
    fn safe_mode_binds_validated_store_scope_for_ocr_and_arbitration_and_invalidates_on_switch() {
        let collector = Collector::default();
        let acct_a = crate::account_scope::from_value(&serde_json::json!({"AccountId": "SafeA"}))
            .unwrap()
            .unwrap();
        let acct_b = crate::account_scope::from_value(&serde_json::json!({"AccountId": "SafeB"}))
            .unwrap()
            .unwrap();
        let now = chrono::Utc::now().to_rfc3339();

        {
            let mut r = collector.0.lock().unwrap();
            r.status.enabled = true;
            r.status.safe_mode = true;
            assert!(r.sync_ocr_gate());
            assert_eq!(r.status.ocr_gate, "ready");

            // Empty or malformed scopes are rejected in safe mode.
            r.capture_start("safe:empty", &now, "");
            assert!(r.capture_result("safe:empty", "").is_none());
            r.capture_start("safe:bad", &now, "not-a-valid-scope");
            assert!(r.capture_result("safe:bad", "not-a-valid-scope").is_none());
            r.sync_safe_scope(Some("not-a-valid-scope"));
            assert!(r.safe_scope.is_none());

            // Validated Store scope binds OCR captures and arbitration without live_scope.
            r.capture_start("safe:a1", &now, &acct_a);
            let bound = r.capture_result("safe:a1", &acct_a).unwrap();
            assert_eq!(bound.scope, acct_a);
            assert!(r.live_scope.is_none());
            assert!(r.capture_result("safe:a1", &acct_b).is_none());

            let epoch_a = bound.epoch;
            assert!(r.matches_arbitration_binding(&(acct_a.clone(), epoch_a), Some(&acct_a)));
            assert!(!r.matches_arbitration_binding(&(acct_a.clone(), epoch_a), Some(&acct_b)));
            assert!(!r.matches_arbitration_binding(&(acct_a.clone(), epoch_a), Some("")));
            assert!(!r.matches_arbitration_binding(&(acct_a.clone(), epoch_a + 1), Some(&acct_a)));
        }

        let state_a = collector.arbitration_state();
        assert_eq!(state_a.binding, Some((acct_a.clone(), 0)));

        // Switching accounts invalidates prior captures and bumps scope_epoch.
        {
            let mut r = collector.0.lock().unwrap();
            r.invalidate_account();
            assert!(r.capture_result("safe:a1", &acct_a).is_none());
            assert_eq!(r.scope_epoch, 1);
            assert!(!r.matches_arbitration_binding(&(acct_a.clone(), 0), Some(&acct_a)));

            r.set_safe_scope(Some(&acct_b));
            assert!(r.matches_arbitration_binding(&(acct_b.clone(), 1), Some(&acct_b)));
            assert!(!r.matches_arbitration_binding(&(acct_a.clone(), 1), Some(&acct_b)));
            r.capture_start("safe:b1", &now, &acct_b);
            let bound_b = r.capture_result("safe:b1", &acct_b).unwrap();
            assert_eq!(bound_b.scope, acct_b);
            assert_eq!(bound_b.epoch, 1);

            // Legacy unassigned Store scope is also valid in safe mode.
            r.sync_safe_scope(Some(crate::account_scope::LEGACY));
            assert_eq!(r.scope_epoch, 2);
            assert!(r.capture_result("safe:b1", &acct_b).is_none());
            r.capture_start("safe:legacy", &now, crate::account_scope::LEGACY);
            let bound_legacy = r
                .capture_result("safe:legacy", crate::account_scope::LEGACY)
                .unwrap();
            assert_eq!(bound_legacy.scope, crate::account_scope::LEGACY);
            assert_eq!(bound_legacy.epoch, 2);
            assert!(r.matches_arbitration_binding(
                &(crate::account_scope::LEGACY.to_string(), 2),
                Some(crate::account_scope::LEGACY)
            ));
        }

        // Disabled collector never exposes or accepts safe-mode bindings.
        collector.stop();
        assert!(collector.arbitration_binding().is_none());
        {
            let mut r = collector.0.lock().unwrap();
            r.capture_start("safe:stopped", &now, &acct_a);
            assert!(r.capture_result("safe:stopped", &acct_a).is_none());
        }
    }

    #[test]
    fn auto_restart_never_resurrects_stopped_collector() {
        let collector = Collector::default();
        let gen1 = collector.begin_start();
        assert!(collector.status().enabled);
        collector.stop();
        assert!(!collector.status().enabled);
        assert!(collector.begin_start_with_mode(Some(gen1)).is_none());
        assert!(!collector.status().enabled);
        assert_eq!(collector.status().code, "stopped");
    }

    #[test]
    fn send_control_does_not_block_when_stdin_channel_is_full() {
        let collector = Collector::default();
        let (tx, _rx) = std::sync::mpsc::sync_channel::<String>(1);
        tx.send("prefill\n".into()).unwrap();
        {
            let mut r = collector.0.lock().unwrap();
            r.stdin_tx = Some(tx);
        }
        let started = Instant::now();
        collector.send_control(serde_json::json!({"type": "ping"}));
        assert!(started.elapsed() < Duration::from_millis(200));
        collector.stop();
    }

    #[test]
    fn request_refresh_returns_false_in_safe_mode() {
        let collector = Collector::default();
        {
            let mut r = collector.0.lock().unwrap();
            r.status.enabled = true;
            r.status.safe_mode = true;
        }
        assert!(!collector.request_refresh());
    }

    #[test]
    fn normal_game_exit_enters_grace_window_while_pid_switch_invalidates_immediately() {
        assert!(!should_invalidate_on_pid_change(Some(100), None));
        assert!(!should_invalidate_on_pid_change(None, Some(100)));
        assert!(should_invalidate_on_pid_change(Some(100), Some(200)));

        let collector = Collector::default();
        let mut r = collector.0.lock().unwrap();
        r.live_scope = Some("acct-1".into());
        r.status.account_code = "saved".into();
        r.status.observed_items = 42;
        if should_invalidate_on_pid_change(Some(100), None) {
            r.invalidate_account();
        }
        assert!(r.begin_game_exit());
        assert!(r.game_exiting);
        assert_eq!(r.live_scope.as_deref(), Some("acct-1"));
        assert_eq!(r.status.observed_items, 42);
    }

    #[test]
    fn bounded_stderr_reader_caps_memory_drains_line_and_trims_partial_utf8() {
        let prefix = "a".repeat(510);
        let huge = format!("{prefix}中文内容{}\nsecond\n", "x".repeat(20_000));
        let mut reader = BufReader::new(huge.as_bytes());
        let first = read_bounded_stderr_line(&mut reader, STDERR_LINE_MAX_BYTES)
            .unwrap()
            .unwrap();
        assert!(first.len() <= STDERR_LINE_MAX_BYTES);
        assert!(!first.contains('\u{FFFD}'));
        assert_eq!(first, prefix);
        let second = read_bounded_stderr_line(&mut reader, STDERR_LINE_MAX_BYTES)
            .unwrap()
            .unwrap();
        assert_eq!(second, "second\n");
        assert!(read_bounded_stderr_line(&mut reader, STDERR_LINE_MAX_BYTES)
            .unwrap()
            .is_none());
    }
}
