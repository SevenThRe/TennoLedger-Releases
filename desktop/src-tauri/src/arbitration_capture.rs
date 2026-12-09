//! Local log watcher, checkpoints and user-driven streamed imports share one reducer.
use crate::{
    arbitration_history as history,
    arbitration_run::{Metadata, Parser, Run},
    game_events::dbwin_log,
    player_identity::LoginIdentity,
    AppState,
};
use serde::Serialize;
use std::{
    fs::File,
    io::{ErrorKind, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime},
};
use tauri::{Emitter, Manager};

#[derive(Debug, PartialEq, Eq)]
enum PollError {
    NotFound,
    Io(String),
}

struct Import {
    id: String,
    scope: String,
    parser: Parser,
    bytes: u64,
    runs: Vec<Run>,
}
fn summary_candidate(parser:&Parser)->Option<Run>{
    if parser.active.as_ref().is_some_and(|r|r.status=="recording"){return None;}
    parser.active.clone().or_else(||parser.finished.last().cloned())
}
fn can_save_arbitration_runs(
    expected_binding: &(String, u64),
    current_binding: Option<&(String, u64)>,
    account_boundary: bool,
) -> bool {
    !account_boundary && current_binding == Some(expected_binding)
}
fn can_promote_unlinked(
    tail_initialized: bool,
    account_boundary: bool,
    unlinked_login: Option<&LoginIdentity>,
    current_login: Option<&LoginIdentity>,
) -> bool {
    tail_initialized
        && !account_boundary
        && unlinked_login.is_some()
        && unlinked_login == current_login
}
fn visible_for_scope(
    binding: Option<&(String, u64)>,
    unlinked_scope: Option<&str>,
    account_boundary: bool,
    observed_epoch: u64,
    collector_epoch: u64,
    expected_scope: &str,
) -> bool {
    if observed_epoch != collector_epoch {
        return false;
    }
    if let Some((scope, _)) = binding {
        scope == expected_scope
    } else {
        !account_boundary && unlinked_scope == Some(expected_scope)
    }
}
struct PendingVitus {
    scope: String,
    run_id: String,
    vitus_start: u32,
    ended_at: Instant,
    refresh_sent: bool,
}
struct Runtime {
    parser: Parser,
    latest: Option<Run>,
    binding: Option<(String, u64)>,
    unlinked_scope: Option<String>,
    unlinked_login: Option<LoginIdentity>,
    last_login_scan_stamp: Option<(u64, Option<SystemTime>)>,
    observed_epoch: u64,
    error: Option<String>,
    code: String,
    import: Option<Import>,
    pending_vitus: Option<PendingVitus>,
}
pub struct Capture(Mutex<Runtime>);
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub code: String,
    pub error: Option<String>,
    pub current: Option<Run>,
    pub auto_open: bool,
    pub live_window_visible: bool,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LiveWindowWake {
    was_hidden: bool,
    prefer_mini: bool,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportProgress {
    pub id: String,
    pub bytes: u64,
    pub runs: usize,
    pub added: usize,
    pub duplicates: usize,
}
fn active_tail_after_login(slice: &[u8]) -> &[u8] {
    let mut cut = 0usize;
    let mut pos = 0usize;
    while pos < slice.len() {
        let line_end = slice[pos..]
            .iter()
            .position(|&b| b == b'\n')
            .map_or(slice.len(), |n| pos + n + 1);
        let line = String::from_utf8_lossy(&slice[pos..line_end]);
        if line.contains("LoginDone result=true")
            || crate::account_signals::is_sys_info_event(&line, "Logged in ")
            || crate::account_signals::is_sys_info_event(&line, "Logged out")
        {
            cut = line_end;
        }
        pos = line_end;
    }
    &slice[cut..]
}

fn feed_time_origin(parser: &mut Parser, header: &[u8]) {
    // Bootstrap time anchor only. Old missions and credentials are not replayed into a new account.
    for line in String::from_utf8_lossy(header)
        .lines()
        .filter(|s| s.contains("Current time:") && s.contains("[UTC:"))
    {
        parser.line(line);
    }
}

fn feed_bootstrap(parser: &mut Parser, header: &[u8], bootstrap: &[u8]) -> bool {
    let prior_finished = parser.finished.len();
    feed_time_origin(parser, header);
    if bootstrap.is_empty() {
        return false;
    }
    parser.feed(bootstrap);
    parser.finished.truncate(prior_finished);
    if !parser.active.as_ref().is_some_and(|r| r.status == "recording") {
        parser.active = None;
        return false;
    }
    true
}

#[derive(Default)]
pub struct Tail {
    offset: u64,
    created: Option<SystemTime>,
    initialized: bool,
    prefix: Vec<u8>,
    has_more: bool,
}
impl Tail {
    fn poll_with_bootstrap(
        &mut self,
        path: &Path,
    ) -> Result<(bool, Vec<u8>, Vec<u8>, Vec<u8>), PollError> {
        let mut file = File::open(path).map_err(|e| {
            if e.kind() == ErrorKind::NotFound {
                PollError::NotFound
            } else {
                PollError::Io(crate::i18n_error::code("ARB_EELOG_OPEN_FAILED"))
            }
        })?;
        let meta = file
            .metadata()
            .map_err(|_| PollError::Io(crate::i18n_error::code("ARB_EELOG_STAT_FAILED")))?;
        let prefix_len = if self.prefix.is_empty() {
            64.min(meta.len()) as usize
        } else {
            self.prefix.len().min(meta.len() as usize)
        };
        let mut first = vec![0; prefix_len];
        file.read_exact(&mut first)
            .map_err(|_| PollError::Io(crate::i18n_error::code("ARB_EELOG_READ_FAILED")))?;
        let reset = self.initialized
            && (meta.created().ok() != self.created
                || meta.len() < self.offset
                || first != self.prefix);
        let mut header = vec![];
        let mut bootstrap = vec![];
        if !self.initialized || reset {
            file.seek(SeekFrom::Start(0))
                .map_err(|_| PollError::Io(crate::i18n_error::code("ARB_EELOG_READ_FAILED")))?;
            file.by_ref()
                .take(65536)
                .read_to_end(&mut header)
                .map_err(|_| PollError::Io(crate::i18n_error::code("ARB_EELOG_READ_FAILED")))?;
            const BOOTSTRAP_LIMIT: u64 = 32 * 1024 * 1024;
            let start = meta.len().saturating_sub(BOOTSTRAP_LIMIT);
            file.seek(SeekFrom::Start(start))
                .map_err(|_| PollError::Io(crate::i18n_error::code("ARB_EELOG_READ_FAILED")))?;
            let mut tail_buf = vec![];
            file.by_ref()
                .take(BOOTSTRAP_LIMIT)
                .read_to_end(&mut tail_buf)
                .map_err(|_| PollError::Io(crate::i18n_error::code("ARB_EELOG_READ_FAILED")))?;
            let last_newline_end = tail_buf
                .iter()
                .rposition(|&b| b == b'\n')
                .map_or(0, |i| i + 1);
            tail_buf.truncate(last_newline_end);
            let aligned = if start > 0 {
                tail_buf
                    .iter()
                    .position(|&b| b == b'\n')
                    .map_or(&tail_buf[tail_buf.len()..], |i| &tail_buf[i + 1..])
            } else {
                &tail_buf[..]
            };
            bootstrap = active_tail_after_login(aligned).to_vec();
            self.offset = start + last_newline_end as u64;
            self.initialized = true;
        }
        self.created = meta.created().ok();
        self.prefix = first;
        file.seek(SeekFrom::Start(self.offset))
            .map_err(|_| PollError::Io(crate::i18n_error::code("ARB_EELOG_SEEK_FAILED")))?;
        let mut bytes = vec![];
        file.take(512 * 1024)
            .read_to_end(&mut bytes)
            .map_err(|_| PollError::Io(crate::i18n_error::code("ARB_EELOG_READ_FAILED")))?;
        self.offset += bytes.len() as u64;
        self.has_more = self.offset < meta.len();
        Ok((reset, header, bootstrap, bytes))
    }

    pub fn poll(&mut self, path: &Path) -> Result<(bool, Vec<u8>, Vec<u8>), String> {
        let (reset, header, bootstrap, bytes) =
            self.poll_with_bootstrap(path).map_err(|e| match e {
                PollError::NotFound => crate::i18n_error::code("ARB_EELOG_NOT_FOUND"),
                PollError::Io(msg) => msg,
            })?;
        Ok((
            reset,
            header,
            if reset && bytes.is_empty() {
                bootstrap
            } else {
                bytes
            },
        ))
    }
}
#[derive(Default)]
struct DiskLineSplitter {
    pending: Vec<u8>,
    discard: bool,
}

impl DiskLineSplitter {
    fn clear(&mut self) {
        self.pending.clear();
        self.discard = false;
    }

    fn feed_bytes(
        &mut self,
        bytes: &[u8],
        dedup: &mut dbwin_log::LineDeduplicator,
        parser: &mut Parser,
    ) -> usize {
        let mut fed = 0usize;
        for &b in bytes {
            if b == b'\n' {
                if !self.discard {
                    let line = String::from_utf8_lossy(&self.pending).into_owned();
                    let trimmed = line.trim_end_matches('\r');
                    if !dedup.consume_disk_echo(trimmed) {
                        dedup.record_disk_fed(trimmed);
                        parser.line(trimmed);
                        fed += 1;
                    }
                }
                self.pending.clear();
                self.discard = false;
            } else if !self.discard {
                if self.pending.len() < 1024 * 1024 {
                    self.pending.push(b);
                } else {
                    self.pending.clear();
                    self.discard = true;
                    if let Some(r) = &mut parser.active {
                        r.gap("日志单行超限，已跳过");
                    }
                }
            }
        }
        fed
    }
}

fn feed_live_lines(
    lines: &[dbwin_log::LiveLine],
    dedup: &mut dbwin_log::LineDeduplicator,
    parser: &mut Parser,
) -> usize {
    let mut fed = 0usize;
    for entry in lines {
        if dedup.consume_live_echo(&entry.text) {
            continue;
        }
        dedup.record_live(&entry.text);
        parser.line(&entry.text);
        fed += 1;
    }
    fed
}

fn feed_disk_then_live(
    bytes: &[u8],
    live_lines: &[dbwin_log::LiveLine],
    just_initialized: bool,
    disk_caught_up: bool,
    disk_lines: &mut DiskLineSplitter,
    dedup: &mut dbwin_log::LineDeduplicator,
    parser: &mut Parser,
) -> (usize, usize) {
    dedup.clear_disk_fed();
    let disk_fed = disk_lines.feed_bytes(bytes, dedup, parser);
    let live_fed = if just_initialized || !disk_caught_up {
        0
    } else {
        feed_live_lines(live_lines, dedup, parser)
    };
    dedup.clear_disk_fed();
    (disk_fed, live_fed)
}

#[derive(Default, Debug, Clone, Copy, PartialEq, Eq)]
struct DirtyFlags {
    ui: bool,
    db: bool,
}

impl DirtyFlags {
    fn mark_all(&mut self) {
        self.ui = true;
        self.db = true;
    }

    fn clear_all(&mut self) {
        self.ui = false;
        self.db = false;
    }

    fn should_save(
        &self,
        changed: bool,
        has_finished: bool,
        has_active: bool,
        since_save: Duration,
    ) -> bool {
        changed || has_finished || (self.db && has_active && since_save > Duration::from_secs(2))
    }

    fn should_emit_ui(&self, has_active: bool, since_emit: Duration) -> bool {
        self.ui && has_active && since_emit >= Duration::from_secs(1)
    }

    fn on_saved(&mut self) {
        self.db = false;
        self.ui = false;
    }

    fn on_ui_emitted(&mut self) {
        self.ui = false;
    }
}

struct StreamState {
    tail: Tail,
    live: dbwin_log::Subscription,
    dedup: dbwin_log::LineDeduplicator,
    disk_lines: DiskLineSplitter,
    last_pid: Option<u32>,
    last_disk_poll: Option<Instant>,
}

impl StreamState {
    fn new() -> Self {
        Self {
            tail: Tail::default(),
            live: dbwin_log::subscribe(),
            dedup: dbwin_log::LineDeduplicator::new(4096),
            disk_lines: DiskLineSplitter::default(),
            last_pid: None,
            last_disk_poll: None,
        }
    }

    fn reset(&mut self) {
        self.tail = Tail::default();
        self.dedup.clear();
        self.disk_lines.clear();
        self.live.skip_to_latest();
        self.last_disk_poll = None;
    }
}

impl Capture {
    pub fn new() -> Self {
        Self(Mutex::new(Runtime {
            parser: Parser::new("live-ee-log", &format!("live-{}", UtcNow::key())),
            latest: None,
            binding: None,
            unlinked_scope: None,
            unlinked_login: None,
            last_login_scan_stamp: None,
            observed_epoch: 0,
            error: None,
            code: "waiting-account".into(),
            import: None,
            pending_vitus: None,
        }))
    }
    pub fn on_live_vitus_snapshot(&self, app: &tauri::AppHandle, scope: &str, after: u32) {
        let matched = {
            let Ok(mut rt) = self.0.lock() else {
                return;
            };
            let Some(pending) = rt.pending_vitus.as_ref() else {
                return;
            };
            if pending.ended_at.elapsed() > Duration::from_secs(180) {
                rt.pending_vitus = None;
                return;
            }
            if pending.scope != scope {
                return;
            }
            if after < pending.vitus_start {
                // Player spent Vitus Essence before post-mission sync; never record negative delta.
                rt.pending_vitus = None;
                return;
            }
            // Wait at least 8s before locking in a 0-delta so a pre-extraction snapshot doesn't prematurely record 0.
            if after == pending.vitus_start && pending.ended_at.elapsed() < Duration::from_secs(8) {
                return;
            }
            let info = (pending.scope.clone(), pending.run_id.clone());
            rt.pending_vitus = None;
            info
        };
        let state = app.state::<AppState>();
        let updated = {
            let Ok(db) = state.0.lock() else {
                return;
            };
            history::record_actual_vitus(&db, &matched.0, &matched.1, after).ok().flatten()
        };
        if let Some(run) = updated {
            if let Ok(mut rt) = self.0.lock() {
                if rt.latest.as_ref().is_some_and(|r| r.id == run.id) {
                    rt.latest = Some(run);
                }
            }
            let _ = app.emit("arbitration-updated", ());
        }
    }
    pub fn start(self: &Arc<Self>, app: tauri::AppHandle) {
        let this = Arc::clone(self);
        std::thread::spawn(move || {
            let path = PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_default())
                .join("Warframe/EE.log");
            let mut stream = StreamState::new();
            let mut last_save = Instant::now();
            let mut last_emit = Instant::now();
            let mut dirty = DirtyFlags::default();
            let mut last_auto_opened_id: Option<String> = None;
            let mut last_completed_emitted_id: Option<String> = None;
            let mut previous_status = String::new();
            loop {
                let wait = if stream.tail.has_more {
                    Duration::from_millis(10)
                } else if stream.live.is_active() {
                    Duration::from_millis(200)
                } else {
                    Duration::from_millis(500)
                };
                stream.live.wait_timeout(wait);
                let batch = stream.live.poll();
                let pid_changed = batch.warframe_pid != stream.last_pid;
                stream.last_pid = batch.warframe_pid;
                let arb_state = app
                    .state::<crate::collector::Collector>()
                    .arbitration_state();
                let binding = arb_state.binding.clone();
                let Ok(mut rt) = this.0.lock() else {
                    continue;
                };
                let mut changed = false;
                if rt.binding.is_none() && binding.is_some() {
                    let current_login = crate::player_identity::read(&path);
                    if can_promote_unlinked(
                        stream.tail.initialized,
                        rt.parser.account_boundary,
                        rt.unlinked_login.as_ref(),
                        current_login.as_ref(),
                    ) {
                        rt.binding = binding.clone();
                        rt.unlinked_scope = None;
                        rt.unlinked_login = None;
                        rt.last_login_scan_stamp = None;
                        rt.observed_epoch = arb_state.scope_epoch;
                        changed = true;
                        dirty.mark_all();
                    } else {
                        rt.parser = Parser::new("live-ee-log", &UtcNow::key());
                        rt.latest = None;
                        rt.pending_vitus = None;
                        rt.binding = binding.clone();
                        rt.unlinked_scope = None;
                        rt.unlinked_login = None;
                        rt.last_login_scan_stamp = None;
                        rt.observed_epoch = arb_state.scope_epoch;
                        stream.reset();
                        dirty.clear_all();
                        last_auto_opened_id = None;
                        changed = true;
                    }
                } else if rt.binding != binding
                    || (rt.binding.is_none()
                        && binding.is_none()
                        && rt.observed_epoch != arb_state.scope_epoch)
                {
                    rt.parser = Parser::new("live-ee-log", &UtcNow::key());
                    rt.latest = None;
                    rt.pending_vitus = None;
                    rt.binding = binding.clone();
                    rt.unlinked_scope = None;
                    rt.unlinked_login = None;
                    rt.last_login_scan_stamp = None;
                    rt.observed_epoch = arb_state.scope_epoch;
                    stream.reset();
                    dirty.clear_all();
                    last_auto_opened_id = None;
                    changed = true;
                }
                let was_initialized = stream.tail.initialized;
                let do_disk_poll = !was_initialized
                    || !batch.active
                    || batch.dropped > 0
                    || stream.tail.has_more
                    || pid_changed
                    || arb_state.game_exiting
                    || stream
                        .last_disk_poll
                        .is_none_or(|t| t.elapsed() >= Duration::from_millis(500));
                let poll_result = if do_disk_poll {
                    stream.last_disk_poll = Some(Instant::now());
                    stream.tail.poll_with_bootstrap(&path)
                } else {
                    Ok((false, Vec::new(), Vec::new(), Vec::new()))
                };
                match poll_result {
                    Ok((reset, header, bootstrap, bytes)) => {
                        let just_initialized = !was_initialized || reset;
                        if reset {
                            rt.parser.reset("日志被截断或轮换");
                            rt.unlinked_login = None;
                            rt.last_login_scan_stamp = None;
                            dirty.mark_all();
                            last_auto_opened_id = None;
                            changed = true;
                        }
                        if just_initialized {
                            stream.dedup.clear();
                            stream.disk_lines.clear();
                            stream.live.skip_to_latest();
                        }
                        if !bootstrap.is_empty() {
                            if feed_bootstrap(&mut rt.parser, &header, &bootstrap) {
                                changed = true;
                                dirty.mark_all();
                            }
                        } else {
                            feed_time_origin(&mut rt.parser, &header);
                        }
                        let before = rt.parser.active.as_ref().map(|r| {
                            (r.id.clone(), r.status.clone(), r.gameplay_start.is_some())
                        });
                        let (disk_fed, live_fed) = feed_disk_then_live(
                            &bytes,
                            &batch.lines,
                            just_initialized,
                            !stream.tail.has_more,
                            &mut stream.disk_lines,
                            &mut stream.dedup,
                            &mut rt.parser,
                        );
                        let had_input = live_fed > 0 || disk_fed > 0;
                        let after = rt.parser.active.as_ref().map(|r| {
                            (r.id.clone(), r.status.clone(), r.gameplay_start.is_some())
                        });
                        changed |= before != after;
                        if had_input
                            && (rt.parser.active.is_some()
                                || !rt.parser.finished.is_empty()
                                || changed)
                        {
                            dirty.mark_all();
                        }
                        if let Some((scope, epoch)) = binding.clone() {
                            if arb_state.game_exiting
                                && !had_input
                                && do_disk_poll
                                && rt
                                    .parser
                                    .active
                                    .as_ref()
                                    .is_some_and(|r| r.status == "recording")
                            {
                                rt.parser.interrupt(&crate::i18n_error::code("ARB_GAME_EXITED"));
                                changed = true;
                                dirty.mark_all();
                            }
                            if rt.parser.account_boundary {
                                rt.parser = Parser::new("live-ee-log", &UtcNow::key());
                                rt.latest = None;
                                rt.pending_vitus = None;
                                rt.binding = None;
                                rt.unlinked_scope = None;
                                rt.unlinked_login = None;
                                rt.last_login_scan_stamp = None;
                                rt.code = "waiting-account".into();
                                rt.error = None;
                                stream.reset();
                                dirty.clear_all();
                                last_auto_opened_id = None;
                                previous_status = format!("{}:{:?}", rt.code, rt.error);
                                drop(rt);
                                app.state::<crate::collector::Collector>()
                                    .invalidate_if_epoch(&app, epoch);
                                let _ = app.emit("arbitration-updated", ());
                                continue;
                            }
                            rt.code = "watching".into();
                            rt.error = None;
                            if dirty.should_save(
                                changed,
                                !rt.parser.finished.is_empty(),
                                rt.parser.active.is_some(),
                                last_save.elapsed(),
                            ) {
                                let expected_binding = (scope.clone(), epoch);
                                let collector = app.state::<crate::collector::Collector>();
                                if !can_save_arbitration_runs(
                                    &expected_binding,
                                    collector.arbitration_binding().as_ref(),
                                    rt.parser.account_boundary,
                                ) {
                                    rt.parser = Parser::new("live-ee-log", &UtcNow::key());
                                    rt.latest = None;
                                    rt.pending_vitus = None;
                                    rt.binding = None;
                                    rt.unlinked_scope = None;
                                    rt.unlinked_login = None;
                                    rt.last_login_scan_stamp = None;
                                    rt.code = "waiting-account".into();
                                    rt.error = None;
                                    stream.reset();
                                    dirty.clear_all();
                                    last_auto_opened_id = None;
                                } else {
                                    let mut trigger_refresh = false;
                                    let result = collector.with_arbitration_binding(
                                        &app,
                                        &expected_binding,
                                        |db| {
                                            let current_vitus = db
                                                .load_collection_for_scope(Some(&scope))
                                                .ok()
                                                .flatten()
                                                .and_then(|s| crate::arbitration_run::vitus_from_snapshot(&s));
                                            if let Some(r) = rt.parser.active.as_mut() {
                                                if r.vitus_start.is_none() {
                                                    r.vitus_start = current_vitus;
                                                }
                                            }
                                            for r in &mut rt.parser.finished {
                                                if r.vitus_start.is_none() {
                                                    r.vitus_start = current_vitus;
                                                }
                                                history::save(db, &scope, r)?;
                                            }
                                            if let Some(r) = &rt.parser.active {
                                                history::save(db, &scope, r)?;
                                            } else if let Some(r) = &rt.latest {
                                                history::save(db, &scope, r)?;
                                            }
                                            Ok::<_, String>(())
                                        },
                                    );
                                    match result {
                                        Ok(Some(())) => {
                                            if rt
                                                .parser
                                                .active
                                                .as_ref()
                                                .is_some_and(|r| r.status == "recording")
                                            {
                                                rt.latest = None;
                                                rt.pending_vitus = None;
                                            } else if let Some(ended) =
                                                summary_candidate(&rt.parser)
                                            {
                                                if ended.actual_vitus.is_none()
                                                    && matches!(ended.status.as_str(), "completed" | "ended")
                                                {
                                                    if let Some(vitus_start) = ended.vitus_start {
                                                        let same_pending = rt
                                                            .pending_vitus
                                                            .as_ref()
                                                            .is_some_and(|p| p.run_id == ended.id);
                                                        if !same_pending {
                                                            rt.pending_vitus = Some(PendingVitus {
                                                                scope: scope.clone(),
                                                                run_id: ended.id.clone(),
                                                                vitus_start,
                                                                ended_at: Instant::now(),
                                                                refresh_sent: false,
                                                            });
                                                        }
                                                    }
                                                }
                                                rt.latest = Some(ended.clone());
                                                if matches!(
                                                    ended.status.as_str(),
                                                    "completed" | "ended"
                                                ) && last_completed_emitted_id.as_deref()
                                                    != Some(ended.id.as_str())
                                                {
                                                    last_completed_emitted_id =
                                                        Some(ended.id.clone());
                                                    let duration_sec = ended
                                                        .gameplay_end
                                                        .and_then(|e| {
                                                            ended
                                                                .gameplay_start
                                                                .map(|s| (e - s).max(0.0))
                                                        })
                                                        .unwrap_or_else(|| {
                                                            (ended.last_log_seconds
                                                                - ended.start_log_seconds)
                                                                .max(0.0)
                                                        });
                                                    let _ = app.emit(
                                                        "ordis-arbitration-completed",
                                                        serde_json::json!({
                                                            "accountScope": scope,
                                                            "runId": ended.id,
                                                            "node": ended.node,
                                                            "missionType": ended.mission_type,
                                                            "durationSec": duration_sec,
                                                            "actualVitus": ended.actual_vitus.or(ended.metadata.manual_vitus),
                                                            "drones": ended.drone_spawns,
                                                            "waves": ended.waves_completed,
                                                        }),
                                                    );
                                                }
                                            }
                                            if let Some(pending) = rt.pending_vitus.as_mut() {
                                                if !pending.refresh_sent
                                                    && pending.ended_at.elapsed()
                                                        >= Duration::from_secs(4)
                                                {
                                                    pending.refresh_sent = true;
                                                    trigger_refresh = true;
                                                }
                                            }
                                            rt.parser.finished.clear();
                                            rt.error = None;
                                            dirty.on_saved();
                                            last_save = Instant::now();
                                            last_emit = Instant::now();
                                            let _ = app.emit("arbitration-updated", ());
                                            if trigger_refresh {
                                                let _ = collector.request_refresh();
                                            }
                                        }
                                        Ok(None) => {
                                            rt.parser =
                                                Parser::new("live-ee-log", &UtcNow::key());
                                            rt.latest = None;
                                            rt.pending_vitus = None;
                                            rt.binding = None;
                                            rt.unlinked_scope = None;
                                            rt.unlinked_login = None;
                                            rt.last_login_scan_stamp = None;
                                            rt.code = "waiting-account".into();
                                            rt.error = None;
                                            stream.reset();
                                            dirty.clear_all();
                                            last_auto_opened_id = None;
                                        }
                                        Err(e) => {
                                            rt.error = Some(e);
                                            rt.code = "storage-error".into();
                                        }
                                    }
                                }
                            } else if dirty.should_emit_ui(
                                rt.parser.active.is_some(),
                                last_emit.elapsed(),
                            ) {
                                dirty.on_ui_emitted();
                                last_emit = Instant::now();
                                let _ = app.emit("arbitration-updated", ());
                            } else if let Some(pending) = rt.pending_vitus.as_mut() {
                                if pending.ended_at.elapsed() > Duration::from_secs(180) {
                                    rt.pending_vitus = None;
                                } else if !pending.refresh_sent
                                    && pending.ended_at.elapsed() >= Duration::from_secs(4)
                                {
                                    pending.refresh_sent = true;
                                    let _ = app
                                        .state::<crate::collector::Collector>()
                                        .request_refresh();
                                }
                            }
                        } else {
                            if rt.unlinked_scope.is_none() {
                                let state = app.state::<AppState>();
                                if let Ok(db) = state.0.lock() {
                                    rt.unlinked_scope = db.active_scope().ok();
                                };
                            }
                            if rt.unlinked_login.is_none() && do_disk_poll {
                                if let Ok(meta) = std::fs::metadata(&path) {
                                    let stamp = (meta.len(), meta.modified().ok());
                                    if rt.last_login_scan_stamp != Some(stamp) {
                                        rt.last_login_scan_stamp = Some(stamp);
                                        rt.unlinked_login = crate::player_identity::read(&path);
                                    }
                                }
                            }
                            if rt.parser.account_boundary {
                                rt.parser = Parser::new("live-ee-log", &UtcNow::key());
                                rt.latest = None;
                                rt.unlinked_login = None;
                                rt.last_login_scan_stamp = None;
                                stream.reset();
                                dirty.clear_all();
                                last_auto_opened_id = None;
                                changed = true;
                            }
                            rt.code = "live-unlinked".into();
                            rt.error = None;
                            if rt
                                .parser
                                .active
                                .as_ref()
                                .is_some_and(|r| r.status == "recording")
                            {
                                rt.latest = None;
                            } else if let Some(ended) = summary_candidate(&rt.parser) {
                                rt.latest = Some(ended);
                            }
                            rt.parser.finished.clear();
                            if changed
                                || dirty.should_emit_ui(
                                    rt.parser.active.is_some(),
                                    last_emit.elapsed(),
                                )
                            {
                                dirty.on_ui_emitted();
                                last_emit = Instant::now();
                                let _ = app.emit("arbitration-updated", ());
                            }
                        }
                        let auto_open_id = if rt.error.is_none() {
                            rt.parser
                                .active
                                .as_ref()
                                .filter(|r| r.status == "recording")
                                .map(|r| r.id.clone())
                        } else {
                            None
                        };
                        if let Some(run_id) =
                            auto_open_id.filter(|id| last_auto_opened_id.as_ref() != Some(id))
                        {
                            let state = app.state::<AppState>();
                            let auto = state
                                .0
                                .lock()
                                .ok()
                                .and_then(|db| auto_open(&db).ok())
                                .unwrap_or(true);
                            last_auto_opened_id = Some(run_id);
                            let state_sig = format!("{}:{:?}", rt.code, rt.error);
                            if state_sig != previous_status {
                                previous_status = state_sig;
                                let _ = app.emit("arbitration-updated", ());
                            }
                            if auto {
                                drop(rt);
                                let _ = open_live(&app, false, false);
                                continue;
                            }
                        }
                    }
                    Err(PollError::NotFound) => {
                        rt.last_login_scan_stamp = None;
                        rt.error = None;
                        rt.code = "log-unavailable".into();
                    }
                    Err(PollError::Io(e)) => {
                        rt.error = Some(e);
                        rt.code = "log-unavailable".into();
                    }
                }
                let state = format!("{}:{:?}", rt.code, rt.error);
                if state != previous_status {
                    previous_status = state;
                    let _ = app.emit("arbitration-updated", ());
                }
            }
        });
    }
}
struct UtcNow;
impl UtcNow {
    fn key() -> String {
        chrono::Utc::now()
            .timestamp_nanos_opt()
            .unwrap_or_default()
            .to_string()
    }
}
fn auto_open(db: &crate::store::Store) -> Result<bool, String> {
    use rusqlite::OptionalExtension;
    let value: Option<String> = db
        .db
        .query_row(
            "SELECT value FROM settings WHERE key='arbitration_auto_live'",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    Ok(value.as_deref() != Some("false"))
}
fn is_live_window_visible(app: &tauri::AppHandle) -> bool {
    app.get_webview_window("arbitration-live")
        .is_some_and(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false))
}
fn open_live(app: &tauri::AppHandle, focus: bool, prefer_mini: bool) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("arbitration-live") {
        let minimized = w.is_minimized().unwrap_or(false);
        let was_hidden = minimized || !w.is_visible().unwrap_or(false);
        if minimized {
            let _ = w.unminimize();
        }
        w.show().map_err(|e| e.to_string())?;
        if focus {
            let _ = w.set_focus();
        }
        let _ = w.emit(
            "arbitration-live-wake",
            LiveWindowWake {
                was_hidden,
                prefer_mini,
            },
        );
        let _ = app.emit("arbitration-updated", ());
        return Ok(());
    }
    tauri::WebviewWindowBuilder::new(
        app,
        "arbitration-live",
        tauri::WebviewUrl::App("index.html?arbitrationLive=1&mini=1".into()),
    )
    .title("TennoLedger · 实时仲裁")
    .inner_size(380., 276.)
    .min_inner_size(320., 46.)
    .always_on_top(true)
    .decorations(false)
    .focused(focus)
    .build()
    .map_err(|e| e.to_string())?;
    let _ = app.emit("arbitration-updated", ());
    Ok(())
}
fn hide_live(app: &tauri::AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("arbitration-live") {
        w.hide().map_err(|e| e.to_string())?;
    }
    let _ = app.emit("arbitration-updated", ());
    Ok(())
}
#[tauri::command]
pub async fn arbitration_open_live(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || open_live(&app, true, true))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn arbitration_hide_live(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || hide_live(&app))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn arbitration_open_report(
    expected_scope: String,
    id: String,
    app: tauri::AppHandle,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        {
            let state = app.state::<AppState>();
            let db = state.0.lock().map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
            db.require_expected_scope(Some(&expected_scope))?;
            history::get(&db, &expected_scope, &id)?
                .ok_or_else(|| crate::i18n_error::code("ARB_RECORD_NOT_FOUND"))?;
        }
        let label = format!("arbitration-report-{id}");
        if let Some(w) = app.get_webview_window(&label) {
            if w.is_minimized().unwrap_or(false) {
                let _ = w.unminimize();
            }
            w.show().map_err(|e| e.to_string())?;
            let _ = w.set_focus();
            return Ok(());
        }
        tauri::WebviewWindowBuilder::new(
            &app,
            label,
            tauri::WebviewUrl::App(format!("index.html?arbitrationLive=1&report={id}").into()),
        )
        .title("TennoLedger · 仲裁报告")
        .inner_size(1024., 720.)
        .min_inner_size(700., 500.)
        .decorations(false)
        .build()
        .map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn arbitration_capture_status(
    expected_scope: String,
    app: tauri::AppHandle,
) -> Result<Status, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("arbitration_capture_status");
        let live_window_visible = is_live_window_visible(&app);
        let capture = app.state::<Arc<Capture>>();
        let collector = app.state::<crate::collector::Collector>();
        let state = app.state::<AppState>();
        let rt = capture.0.lock().map_err(|_| crate::i18n_error::code("ARB_CAPTURE_LOCK_FAILED"))?;
        let arb_state = collector.arbitration_state();
        let db = state.0.lock().map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
        db.require_expected_scope(Some(&expected_scope))?;
        let current = if visible_for_scope(
            rt.binding.as_ref(),
            rt.unlinked_scope.as_deref(),
            rt.parser.account_boundary,
            rt.observed_epoch,
            arb_state.scope_epoch,
            &expected_scope,
        ) {
            rt.parser.active.clone().or_else(|| rt.latest.clone())
        } else {
            None
        };
        Ok(Status {
            code: rt.code.clone(),
            error: rt.error.clone(),
            current: current.map(|mut r| {
                r.retained_log.clear();
                r.positions.clear();
                r
            }),
            auto_open: auto_open(&db)?,
            live_window_visible,
        })
    })
    .await
    .map_err(|_| crate::i18n_error::code("ARB_TASK_FAILED"))?
}
#[tauri::command]
pub async fn arbitration_set_auto_live(
    enabled: bool,
    app: tauri::AppHandle,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        {
            let db = state.0.lock().map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
            db.db.execute("INSERT INTO settings(key,value) VALUES('arbitration_auto_live',?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[if enabled{"true"}else{"false"}]).map_err(|e|e.to_string())?;
        }
        let _ = app.emit("arbitration-updated", ());
        Ok(())
    })
    .await
    .map_err(|_| crate::i18n_error::code("ARB_TASK_FAILED"))?
}
#[tauri::command]
pub async fn arbitration_history(
    expected_scope: String,
    filter: history::Filter,
    app: tauri::AppHandle,
) -> Result<history::Page, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("arbitration_history");
        let state = app.state::<AppState>();
        let db = state.0.lock().map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
        db.require_expected_scope(Some(&expected_scope))?;
        history::list(&db, &expected_scope, &filter)
    })
    .await
    .map_err(|_| crate::i18n_error::code("ARB_TASK_FAILED"))?
}
#[tauri::command]
pub async fn arbitration_export_run(expected_scope:String,id:String,format:String,png:Option<Vec<u8>>,window:tauri::WebviewWindow,app:tauri::AppHandle)->Result<Option<String>,String>{
    let analyzer=format=="analyzer";
    let image=if format=="png"{let bytes=png.ok_or_else(|| crate::i18n_error::code("ARB_REPORT_IMAGE_MISSING"))?;if bytes.len()>8*1024*1024||!bytes.starts_with(b"\x89PNG\r\n\x1a\n"){return Err(crate::i18n_error::code("ARB_REPORT_IMAGE_INVALID"));}Some(bytes)}else{None};
    #[cfg(windows)]let owner=window.hwnd().map_err(|_|crate::i18n_error::code("WINDOW_HANDLE_UNAVAILABLE"))?.0 as usize;
    #[cfg(not(windows))]let owner=0usize;
    tauri::async_runtime::spawn_blocking(move||{
        let (content,extension)={
            let state=app.state::<AppState>();
            let db=state.0.lock().map_err(|_|crate::i18n_error::code("DB_LOCK_FAILED"))?;
            db.require_expected_scope(Some(&expected_scope))?;
            let mut r=history::get(&db,&expected_scope,&id)?.ok_or_else(|| crate::i18n_error::code("ARB_RECORD_NOT_FOUND"))?;
            match format.as_str(){
                "log"|"analyzer"=>{if r.retained_log.is_empty(){return Err(crate::i18n_error::code("ARB_NO_RETAINED_LOG"));}(r.retained_log,"log")},
                "png"=>(String::new(),"png"),
                "json"=>{r.retained_log.clear();(serde_json::to_string_pretty(&r).map_err(|e|e.to_string())?,"json")},
                "text"=>(format!("TennoLedger — Arbitration\n{} ({})\n{}\nStatus: {}\nDuration: {:?} s\nDrones: {}\nWaves: {}\nRole: {}\nNotes: {}\n",r.node,r.planet,r.mission_type,r.status,r.duration(),r.drone_spawns,r.waves_completed,r.metadata.role,r.metadata.notes),"txt"),
                _=>return Err(crate::i18n_error::code("ARB_UNKNOWN_EXPORT_FORMAT"))
            }
        };
        if analyzer {crate::arbitration_analyzer::open(content)?;return Ok(Some("arbi.guide".into()));}
        let name=format!("TennoLedger-{id}.{extension}");
        let Some(path)=crate::save_dialog::choose(owner,&name)?else{return Ok(None)};
        if let Some(bytes)=image{crate::backup::write_bytes(&path,&bytes)?;}else{crate::backup::write(&path,&content)?;}
        Ok(Some(path.to_string_lossy().into_owned()))
    }).await.map_err(|e|e.to_string())?
}
#[tauri::command]
pub async fn arbitration_run(
    expected_scope: String,
    id: String,
    app: tauri::AppHandle,
) -> Result<Run, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _perf = crate::diagnostics::perf_scope("arbitration_run");
        let state = app.state::<AppState>();
        let db = state.0.lock().map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
        db.require_expected_scope(Some(&expected_scope))?;
        history::get(&db, &expected_scope, &id)?.ok_or_else(|| crate::i18n_error::code("ARB_RECORD_NOT_FOUND"))
    })
    .await
    .map_err(|_| crate::i18n_error::code("ARB_TASK_FAILED"))?
}
#[tauri::command]
pub async fn arbitration_metadata(
    expected_scope: String,
    id: String,
    metadata: Metadata,
    app: tauri::AppHandle,
) -> Result<Run, String> {
    tauri::async_runtime::spawn_blocking(move || {
        history::validate_metadata(&metadata)?;
        let state = app.state::<AppState>();
        let capture = app.state::<Arc<Capture>>();
        let db = state.0.lock().map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
        db.require_expected_scope(Some(&expected_scope))?;
        let mut r = history::get(&db, &expected_scope, &id)?.ok_or_else(|| crate::i18n_error::code("ARB_RECORD_NOT_FOUND"))?;
        r.metadata = metadata;
        db.db
            .execute(
                "UPDATE arbitration_runs SET payload=?1 WHERE scope=?2 AND id=?3",
                rusqlite::params![
                    serde_json::to_string(&r).map_err(|e| e.to_string())?,
                    expected_scope,
                    id
                ],
            )
            .map_err(|e| e.to_string())?;
        drop(db);
        if let Ok(mut rt) = capture.0.lock() {
            if rt.latest.as_ref().is_some_and(|latest| latest.id == r.id) {
                rt.latest = Some(r.clone());
            }
        }
        let _ = app.emit("arbitration-updated", ());
        Ok(r)
    })
    .await
    .map_err(|_| crate::i18n_error::code("ARB_TASK_FAILED"))?
}
fn delete_run(
    rt: &mut Runtime,
    db: &crate::store::Store,
    expected_scope: &str,
    id: &str,
) -> Result<(), String> {
    if rt
        .parser
        .active
        .as_ref()
        .is_some_and(|r| r.id == id && r.status == "recording")
        && rt
            .binding
            .as_ref()
            .is_some_and(|(s, _)| s == expected_scope)
    {
        return Err(crate::i18n_error::code("ARB_ACTIVE_RUN_DELETE_DENIED"));
    }
    db.require_expected_scope(Some(expected_scope))?;
    db.db
        .execute(
            "DELETE FROM arbitration_runs WHERE scope=?1 AND id=?2",
            rusqlite::params![expected_scope, id],
        )
        .map_err(|e| e.to_string())?;
    if rt.latest.as_ref().is_some_and(|r| r.id == id) {
        rt.latest = None;
    }
    if rt
        .parser
        .active
        .as_ref()
        .is_some_and(|r| r.id == id && r.status != "recording")
    {
        rt.parser.active = None;
    }
    rt.parser.finished.retain(|r| r.id != id);
    if rt.pending_vitus.as_ref().is_some_and(|p| p.run_id == id) {
        rt.pending_vitus = None;
    }
    Ok(())
}
#[tauri::command]
pub async fn arbitration_delete(
    expected_scope: String,
    id: String,
    app: tauri::AppHandle,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let capture = app.state::<Arc<Capture>>();
        let state = app.state::<AppState>();
        let mut rt = capture.0.lock().map_err(|_| crate::i18n_error::code("ARB_CAPTURE_LOCK_FAILED"))?;
        let db = state.0.lock().map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
        delete_run(&mut rt, &db, &expected_scope, &id)?;
        let _ = app.emit("arbitration-updated", ());
        Ok(())
    })
    .await
    .map_err(|_| crate::i18n_error::code("ARB_TASK_FAILED"))?
}
#[tauri::command]
pub async fn arbitration_node_notes(
    expected_scope: String,
    app: tauri::AppHandle,
) -> Result<std::collections::BTreeMap<String, String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let db = state.0.lock().map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
        db.require_expected_scope(Some(&expected_scope))?;
        history::node_notes(&db, &expected_scope)
    })
    .await
    .map_err(|_| crate::i18n_error::code("ARB_TASK_FAILED"))?
}
#[tauri::command]
pub async fn arbitration_save_node_note(
    expected_scope: String,
    node: String,
    note: String,
    app: tauri::AppHandle,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if node.len() > 128 || note.chars().count() > 4000 {
            return Err(crate::i18n_error::code("ARB_NODE_NOTE_TOO_LONG"));
        }
        let state = app.state::<AppState>();
        let db = state.0.lock().map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
        db.require_expected_scope(Some(&expected_scope))?;
        if note.trim().is_empty() {
            db.db
                .execute(
                    "DELETE FROM arbitration_node_notes WHERE scope=?1 AND node=?2",
                    rusqlite::params![expected_scope, node],
                )
                .map_err(|e| e.to_string())?;
        } else {
            db.db.execute("INSERT INTO arbitration_node_notes(scope,node,note) VALUES(?1,?2,?3) ON CONFLICT(scope,node) DO UPDATE SET note=excluded.note",rusqlite::params![expected_scope,node,note]).map_err(|e|e.to_string())?;
        }
        drop(db);
        let _ = app.emit("arbitration-updated", ());
        Ok(())
    })
    .await
    .map_err(|_| crate::i18n_error::code("ARB_TASK_FAILED"))?
}
fn import_chunk_inner(
    rt: &mut Runtime,
    expected_scope: &str,
    id: &str,
    chunk: &str,
) -> Result<ImportProgress, String> {
    if rt.import.as_ref().is_some_and(|j| j.scope != expected_scope) {
        rt.import = None;
        return Err(crate::i18n_error::code("ARB_IMPORT_CANCELLED_OR_MISMATCH"));
    }
    let Some(job) = rt
        .import
        .as_mut()
        .filter(|j| j.id == id && j.scope == expected_scope)
    else {
        return Err(crate::i18n_error::code("ARB_IMPORT_CANCELLED_OR_MISMATCH"));
    };
    if chunk.len() > 1024 * 1024 || job.bytes.saturating_add(chunk.len() as u64) > 512 * 1024 * 1024
    {
        rt.import = None;
        return Err(crate::i18n_error::code("ARB_IMPORT_LOG_TOO_LARGE"));
    }
    job.parser.feed(chunk.as_bytes());
    job.bytes += chunk.len() as u64;
    job.runs.append(&mut job.parser.finished);
    if job.runs.len() > 512 {
        rt.import = None;
        return Err(crate::i18n_error::code("ARB_IMPORT_RUN_LIMIT"));
    }
    Ok(ImportProgress {
        id: id.to_string(),
        bytes: job.bytes,
        runs: job.runs.len() + usize::from(job.parser.active.is_some()),
        added: 0,
        duplicates: 0,
    })
}

#[tauri::command]
pub async fn arbitration_import_begin(
    expected_scope: String,
    app: tauri::AppHandle,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let capture = app.state::<Arc<Capture>>();
        let state = app.state::<AppState>();
        let mut rt = capture
            .0
            .lock()
            .map_err(|_| crate::i18n_error::code("ARB_CAPTURE_LOCK_FAILED"))?;
        let db = state
            .0
            .lock()
            .map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
        db.require_expected_scope(Some(&expected_scope))?;
        if rt.import.as_ref().is_some_and(|j| j.scope != expected_scope) {
            rt.import = None;
        }
        if rt.import.is_some() {
            return Err(crate::i18n_error::code("ARB_IMPORT_IN_PROGRESS"));
        }
        let id = UtcNow::key();
        rt.import = Some(Import {
            id: id.clone(),
            scope: expected_scope,
            parser: Parser::new("import-ee-log", &id),
            bytes: 0,
            runs: vec![],
        });
        Ok(id)
    })
    .await
    .map_err(|_| crate::i18n_error::code("ARB_TASK_FAILED"))?
}
#[tauri::command]
pub async fn arbitration_import_chunk(
    expected_scope: String,
    id: String,
    chunk: String,
    app: tauri::AppHandle,
) -> Result<ImportProgress, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let capture = app.state::<Arc<Capture>>();
        let state = app.state::<AppState>();
        let mut rt = capture
            .0
            .lock()
            .map_err(|_| crate::i18n_error::code("ARB_CAPTURE_LOCK_FAILED"))?;
        let db = state
            .0
            .lock()
            .map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
        db.require_expected_scope(Some(&expected_scope))?;
        import_chunk_inner(&mut rt, &expected_scope, &id, &chunk)
    })
    .await
    .map_err(|_| crate::i18n_error::code("ARB_TASK_FAILED"))?
}
#[tauri::command]
pub async fn arbitration_import_cancel(
    id: String,
    app: tauri::AppHandle,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let capture = app.state::<Arc<Capture>>();
        let mut rt = capture
            .0
            .lock()
            .map_err(|_| crate::i18n_error::code("ARB_CAPTURE_LOCK_FAILED"))?;
        if rt.import.as_ref().is_some_and(|j| j.id == id) {
            rt.import = None;
        }
        Ok(())
    })
    .await
    .map_err(|_| crate::i18n_error::code("ARB_TASK_FAILED"))?
}
#[tauri::command]
pub async fn arbitration_import_finish(
    expected_scope: String,
    id: String,
    app: tauri::AppHandle,
) -> Result<ImportProgress, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let capture = app.state::<Arc<Capture>>();
        let state = app.state::<AppState>();
        let mut rt = capture
            .0
            .lock()
            .map_err(|_| crate::i18n_error::code("ARB_CAPTURE_LOCK_FAILED"))?;
        let db = state
            .0
            .lock()
            .map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
        db.require_expected_scope(Some(&expected_scope))?;
        if rt.import.as_ref().is_some_and(|j| j.scope != expected_scope) {
            rt.import = None;
            return Err(crate::i18n_error::code("ARB_IMPORT_CANCELLED_OR_MISMATCH"));
        }
        if !rt
            .import
            .as_ref()
            .is_some_and(|j| j.id == id && j.scope == expected_scope)
        {
            return Err(crate::i18n_error::code("ARB_IMPORT_CANCELLED_OR_MISMATCH"));
        }
        let mut job = rt.import.take().unwrap();
        job.parser.eof();
        job.runs.append(&mut job.parser.finished);
        if job.runs.is_empty() {
            return Err(crate::i18n_error::code("ARB_IMPORT_NO_RUNS_FOUND"));
        }
        if job.runs.len() > 512 {
            return Err(crate::i18n_error::code("ARB_IMPORT_RUN_LIMIT"));
        }
        let added = commit_import(&db, &expected_scope, &job.runs)?;
        drop(db);
        drop(rt);
        let _ = app.emit("arbitration-updated", ());
        Ok(ImportProgress {
            id,
            bytes: job.bytes,
            runs: job.runs.len(),
            added,
            duplicates: job.runs.len() - added,
        })
    })
    .await
    .map_err(|_| crate::i18n_error::code("ARB_TASK_FAILED"))?
}
fn commit_import(db: &crate::store::Store, scope: &str, runs: &[Run]) -> Result<usize, String> {
    let tx = db.db.unchecked_transaction().map_err(|e| e.to_string())?;
    let mut added = 0;
    for r in runs {
        if history::save(db, scope, r)? {
            added += 1;
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(added)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn real_tyanaf_pass_replay_is_saved_once_under_the_bound_account() {
        let mut parser=Parser::new("offline-replay","tyana-sanitized-20261025");
        parser.feed(include_bytes!("../../tests/fixtures/arbitration-tyana.txt"));parser.eof();
        assert_eq!(parser.finished.len(),1);
        let run=&parser.finished[0];assert_eq!(run.node_id,"SolNode450");assert_eq!(run.mission_type,"Mirror Defense");assert_eq!(run.waves_completed,20);assert_eq!(run.drone_spawns,2108);assert_eq!(run.reward_cycles,Some(10));
        let scope=crate::account_scope::from_value(&serde_json::json!({"AccountId":"0123456789abcdef01234567"})).unwrap().unwrap();
        let db=crate::store::Store::open(Path::new(":memory:")).unwrap();
        history::save(&db,&scope,run).unwrap();history::save(&db,&scope,run).unwrap();
        assert_eq!(history::all(&db,&scope).unwrap().len(),1);
        assert!(history::all(&db,"legacy-unassigned").unwrap().is_empty());
    }
    #[test]
    fn settlement_survives_leaving_the_mission_but_not_a_new_active_run() {
        let mut parser=Parser::new("test","summary");
        parser.feed(b"10 Script [Info]: Mission name: Hyf (Deimos) - Arbitration\n12 Script [Info]: TopMenu.lua: Abort:\n");
        let ended=summary_candidate(&parser).unwrap();assert_eq!(ended.status,"aborted");
        parser.interrupt("");assert_eq!(summary_candidate(&parser).unwrap().id,ended.id);
        parser.feed(b"20 Script [Info]: Mission name: Hyf (Deimos) - Arbitration\n");
        assert!(summary_candidate(&parser).is_none());
    }
    #[test]
    fn tail_reads_only_new_bytes_and_detects_rewrite() {
        let path = std::env::temp_dir().join(format!("myframe-tail-{}.log", UtcNow::key()));
        std::fs::write(&path, b"0.1 header\n").unwrap();
        let mut t = Tail::default();
        let (_, _, b) = t.poll(&path).unwrap();
        assert!(b.is_empty());
        use std::io::Write;
        std::fs::OpenOptions::new()
            .append(true)
            .open(&path)
            .unwrap()
            .write_all(b"20 new\n")
            .unwrap();
        let (reset, _, b) = t.poll(&path).unwrap();
        assert!(!reset);
        assert_eq!(b, b"20 new\n");
        std::fs::write(&path, b"0.2 new session with longer data\n").unwrap();
        let (reset, _, b) = t.poll(&path).unwrap();
        assert!(reset);
        assert!(!b.is_empty());
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn chunked_import_is_atomic_and_repeatable() {
        let db = crate::store::Store::open(Path::new(":memory:")).unwrap();
        let mut p = Parser::new("import", "same-file");
        p.feed(b"10 Script [Info]: Mission name: Hyf (Deimos) - Arbitration\n20 Script [Info]: TopMenu.lua: Abort:\n");
        p.eof();
        let run = p.finished[0].clone();
        let mut invalid = run.clone();
        invalid.id = "invalid".into();
        assert!(commit_import(&db, "scope-a", &[run.clone(), invalid]).is_err());
        assert_eq!(history::all(&db, "scope-a").unwrap().len(), 0);
        assert_eq!(commit_import(&db, "scope-a", &[run.clone()]).unwrap(), 1);
        assert_eq!(commit_import(&db, "scope-a", &[run]).unwrap(), 0);
        assert!(history::all(&db, "scope-b").unwrap().is_empty());
    }
    #[test]
    fn appended_log_reaches_persistent_settlement_and_survives_reopen() {
        use std::io::Write;
        let dir = std::env::temp_dir().join(format!("myframe-arby-e2e-{}", UtcNow::key()));
        std::fs::create_dir(&dir).unwrap();
        let log = dir.join("EE.log");
        let database = dir.join("test.sqlite3");
        std::fs::write(
            &log,
            b"0.1 Sys [Diag]: Current time: [UTC: Sat Oct 24 15:09:14 2026]\n",
        )
        .unwrap();
        let mut tail = Tail::default();
        let (_, header, _) = tail.poll(&log).unwrap();
        let mut parser = Parser::new("live-ee-log", "e2e");
        parser.feed(&header);
        let db = crate::store::Store::open(&database).unwrap();
        for text in ["10 Script [Info]: Mission name: Hyf (Deimos) - Arbitration\n10 Script [Info]: Host loading SolNode707_EliteAlert\n11 Game [Info]: OnStateStarted, mission type=MT_DEFENSE\n12 Script [Info]: WaveDefend.lua: Defense wave: 1\n13 AI [Info]: OnAgentCreated /Npc/CorpusEliteShieldDroneAgent1 Live 3 Spawned 1\n","20 Script [Info]: WaveDefend.lua: _SleepBetweenWaves(3)\n22 Script [Info]: TopMenu.lua: Abort:\n"]{std::fs::OpenOptions::new().append(true).open(&log).unwrap().write_all(text.as_bytes()).unwrap();let (_,_,bytes)=tail.poll(&log).unwrap();parser.feed(&bytes);history::save(&db,"legacy-unassigned",parser.active.as_ref().unwrap()).unwrap();}
        let id = parser.active.as_ref().unwrap().id.clone();
        drop(db);
        let db = crate::store::Store::open(&database).unwrap();
        let run = history::get(&db, "legacy-unassigned", &id)
            .unwrap()
            .unwrap();
        assert_eq!(run.status, "aborted");
        assert_eq!(run.waves_completed, 1);
        assert_eq!(run.drone_spawns, 1);
        assert_eq!(run.duration(), Some(10.));
        drop(db);
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn arbitration_save_guard_rejects_epoch_mismatch_and_account_boundary() {
        let expected = ("acct-v1-a".to_string(), 3u64);
        assert!(can_save_arbitration_runs(&expected, Some(&expected), false));
        assert!(!can_save_arbitration_runs(&expected, Some(&expected), true));
        assert!(!can_save_arbitration_runs(&expected, Some(&("acct-v1-a".into(), 4)), false));
        assert!(!can_save_arbitration_runs(&expected, Some(&("acct-v1-b".into(), 3)), false));
        assert!(!can_save_arbitration_runs(&expected, None, false));
    }
    #[test]
    fn bootstrap_recovers_only_active_run_after_latest_login_boundary() {
        let path = std::env::temp_dir().join(format!("myframe-arby-boot-{}.log", UtcNow::key()));
        let log = concat!(
            "0.021 Sys [Diag]: Current time: Sat Oct 24 23:09:14 2026 [UTC: Sat Oct 24 15:09:14 2026]\n",
            "10.0 Script [Info]: ThemedSquadOverlay.lua: Mission name: OldRun (Earth) - Arbitration\n",
            "11.0 Script [Info]: Host loading SolNode1_EliteAlert\n",
            "12.0 Game [Info]: OnStateStarted, mission type=MT_DEFENSE\n",
            "20.0 Script [Info]: MainMenu::LoginDone result=true\n",
            "30.0 Script [Info]: ThemedSquadOverlay.lua: Mission name: FinishedAfterLogin (Mars) - Arbitration\n",
            "31.0 Script [Info]: Host loading SolNode2_EliteAlert\n",
            "32.0 Game [Info]: OnStateStarted, mission type=MT_DEFENSE\n",
            "40.0 Script [Info]: TopMenu.lua: Abort:\n",
            "50.0 Script [Info]: ThemedSquadOverlay.lua: Mission name: Hyf (火卫二) - 仲裁\n",
            "51.0 Script [Info]: Host loading SolNode707_EliteAlert\n",
            "52.0 Game [Info]: OnStateStarted, mission type=MT_DEFENSE\n",
            "55.0 Script [Info]: WaveDefend.lua: Defense wave: 1\n",
            "70.0 Script [Info]: WaveDefend.lua: _SleepBetweenWaves(3)\n",
            "73.0 Script [Info]: WaveDefend.lua: Defense wave: 2\n",
        );
        std::fs::write(&path, log).unwrap();
        let mut tail = Tail::default();
        let (reset, header, bootstrap, bytes) = tail.poll_with_bootstrap(&path).unwrap();
        assert!(!reset);
        assert!(bytes.is_empty());
        let mut parser = Parser::new("live-ee-log", "boot-test");
        assert!(feed_bootstrap(&mut parser, &header, &bootstrap));
        assert!(parser.finished.is_empty());
        assert!(!parser.account_boundary);
        let run = parser.active.as_ref().unwrap();
        assert_eq!(run.status, "recording");
        assert_eq!(run.node_id, "SolNode707");
        assert_eq!(run.mission_type, "Defense");
        assert_eq!(run.gameplay_start, Some(55.0));
        assert_eq!(run.waves_completed, 1);
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn status_serializes_live_window_visibility_camel_case() {
        let status = Status {
            code: "watching".into(),
            error: None,
            current: None,
            auto_open: true,
            live_window_visible: true,
        };
        let value = serde_json::to_value(&status).unwrap();
        assert_eq!(value["code"], "watching");
        assert_eq!(value["autoOpen"], true);
        assert_eq!(value["liveWindowVisible"], true);
    }
    #[test]
    fn reset_bootstrap_strips_pre_login_boundary_and_recovers_active_run() {
        let path = std::env::temp_dir().join(format!("myframe-arby-reset-{}.log", UtcNow::key()));
        std::fs::write(
            &path,
            "0.021 Sys [Diag]: Current time: Sat Oct 24 23:09:14 2026 [UTC: Sat Oct 24 15:09:14 2026]\n",
        )
        .unwrap();
        let mut tail = Tail::default();
        let (reset, _, _, _) = tail.poll_with_bootstrap(&path).unwrap();
        assert!(!reset);

        let truncated = concat!(
            "0.021 Sys [Diag]: Current time: Sat Oct 24 23:20:00 2026 [UTC: Sat Oct 24 15:20:00 2026]\n",
            "15.0 Script [Info]: MainMenu::LoginDone result=true\n",
            "20.0 Sys [Info]: Logged in TennoTest (id)\n",
            "50.0 Script [Info]: ThemedSquadOverlay.lua: Mission name: Hyf (火卫二) - 仲裁\n",
            "51.0 Script [Info]: Host loading SolNode707_EliteAlert\n",
            "52.0 Game [Info]: OnStateStarted, mission type=MT_DEFENSE\n",
            "55.0 Script [Info]: WaveDefend.lua: Defense wave: 1\n",
        );
        std::fs::write(&path, truncated).unwrap();
        let (reset, header, bootstrap, bytes) = tail.poll_with_bootstrap(&path).unwrap();
        assert!(reset);
        assert!(bytes.is_empty());

        let mut parser = Parser::new("live-ee-log", "reset-test");
        assert!(feed_bootstrap(&mut parser, &header, &bootstrap));
        assert!(!parser.account_boundary);
        let run = parser.active.as_ref().unwrap();
        assert_eq!(run.status, "recording");
        assert_eq!(run.node_id, "SolNode707");
        assert_eq!(run.gameplay_start, Some(55.0));
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn feed_bootstrap_preserves_pre_reset_interrupted_run() {
        let mut p = Parser::new("live-ee-log", "reset-preserve");
        p.line("10.0 Script [Info]: Host loading SolNode707_EliteAlert");
        p.line("12.0 Game [Info]: OnStateStarted, mission type=MT_DEFENSE");
        p.line("15.0 Script [Info]: WaveDefend.lua: Defense wave: 1");
        p.reset("日志被截断或轮换");
        assert_eq!(p.finished.len(), 1);
        assert_eq!(p.finished[0].status, "interrupted");

        let new_session = concat!(
            "20.0 Script [Info]: Host loading SolNode1_EliteAlert\n",
            "25.0 Script [Info]: TopMenu.lua: Abort:\n",
            "50.0 Script [Info]: Host loading SolNode450_EliteAlert\n",
            "52.0 Game [Info]: OnStateStarted, mission type=MT_MIRROR_DEFENSE\n",
        );
        let active = feed_bootstrap(
            &mut p,
            b"0.021 Sys [Diag]: Current time: [UTC: Sun Oct 25 00:59:21 2026]\n",
            new_session.as_bytes(),
        );
        assert!(active);
        assert_eq!(p.finished.len(), 1);
        assert_eq!(p.finished[0].node_id, "SolNode707");
        assert_eq!(p.active.as_ref().unwrap().node_id, "SolNode450");
    }
    #[test]
    fn poll_missing_file_returns_not_found_without_io_error() {
        let missing =
            std::env::temp_dir().join(format!("myframe-missing-{}.log", UtcNow::key()));
        let mut t = Tail::default();
        assert_eq!(t.poll_with_bootstrap(&missing), Err(PollError::NotFound));
    }
    #[test]
    fn unlinked_promotion_requires_matching_confirmed_login_and_no_boundary() {
        let dir = std::env::temp_dir().join(format!("myframe-arby-promo-{}", UtcNow::key()));
        std::fs::create_dir(&dir).unwrap();
        let p_a = dir.join("a.log");
        let p_b = dir.join("b.log");
        std::fs::write(&p_a, b"1.0 Sys [Info]: Logged in TennoA (account)\n").unwrap();
        std::fs::write(&p_b, b"2.0 Sys [Info]: Logged in TennoB (account)\n").unwrap();
        let id_a = crate::player_identity::read(&p_a).unwrap();
        let id_b = crate::player_identity::read(&p_b).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();

        assert!(can_promote_unlinked(true, false, Some(&id_a), Some(&id_a)));
        assert!(!can_promote_unlinked(
            false,
            false,
            Some(&id_a),
            Some(&id_a)
        ));
        assert!(!can_promote_unlinked(true, true, Some(&id_a), Some(&id_a)));
        assert!(!can_promote_unlinked(true, false, None, Some(&id_a)));
        assert!(!can_promote_unlinked(
            true,
            false,
            Some(&id_a),
            Some(&id_b)
        ));
    }
    #[test]
    fn status_visibility_isolates_unlinked_runs_by_scope_and_boundary() {
        let binding = ("acct-a".to_string(), 2u64);
        assert!(visible_for_scope(Some(&binding), None, false, 2, 2, "acct-a"));
        assert!(!visible_for_scope(Some(&binding), None, false, 2, 2, "acct-b"));
        assert!(!visible_for_scope(Some(&binding), None, false, 2, 3, "acct-a"));

        assert!(visible_for_scope(None, Some("acct-a"), false, 3, 3, "acct-a"));
        assert!(!visible_for_scope(None, Some("acct-a"), false, 3, 3, "acct-b"));
        assert!(!visible_for_scope(None, Some("acct-a"), true, 3, 3, "acct-a"));
        assert!(!visible_for_scope(None, Some("acct-a"), false, 3, 4, "acct-a"));
    }

    #[test]
    fn live_dbwin_and_disk_fallback_never_double_count_arbitration_telemetry() {
        let mut parser = Parser::new("live-ee-log", "dbwin-dedup");
        let mut dedup = dbwin_log::LineDeduplicator::new(128);
        let mut splitter = DiskLineSplitter::default();

        let live_lines = vec![
            dbwin_log::LiveLine {
                seq: 1,
                pid: 4321,
                text: "10 Script [Info]: Mission name: Hyf (Deimos) - Arbitration".into(),
            },
            dbwin_log::LiveLine {
                seq: 2,
                pid: 4321,
                text: "10 Script [Info]: Host loading SolNode707_EliteAlert".into(),
            },
            dbwin_log::LiveLine {
                seq: 3,
                pid: 4321,
                text: "11 Game [Info]: OnStateStarted, mission type=MT_DEFENSE".into(),
            },
            dbwin_log::LiveLine {
                seq: 4,
                pid: 4321,
                text: "12 Script [Info]: WaveDefend.lua: Defense wave: 1".into(),
            },
            dbwin_log::LiveLine {
                seq: 5,
                pid: 4321,
                text: "13 AI [Info]: OnAgentCreated /Npc/CorpusEliteShieldDroneAgent1 Live 3 Spawned 1".into(),
            },
        ];
        assert_eq!(feed_live_lines(&live_lines, &mut dedup, &mut parser), 5);
        assert_eq!(parser.active.as_ref().unwrap().drone_spawns, 1);

        // Disk flush echoes the 5 live lines (with CRLF) plus 2 new lines split across chunks.
        let disk_chunk_1 = concat!(
            "10 Script [Info]: Mission name: Hyf (Deimos) - Arbitration\r\n",
            "10 Script [Info]: Host loading SolNode707_EliteAlert\r\n",
            "11 Game [Info]: OnStateStarted, mission type=MT_DEFENSE\r\n",
            "12 Script [Info]: WaveDefend.lua: Defense wave: 1\r\n",
            "13 AI [Info]: OnAgentCreated /Npc/CorpusEliteShieldDroneAgent1 Live 3 Spawned 1\r\n",
            "15 AI [Info]: OnAgentCreated /Npc/CorpusEliteShieldDroneAgent2 ",
        );
        let disk_chunk_2 = concat!(
            "Live 4 Spawned 2\r\n",
            "20 Script [Info]: WaveDefend.lua: _SleepBetweenWaves(3)\r\n",
        );

        assert_eq!(
            splitter.feed_bytes(disk_chunk_1.as_bytes(), &mut dedup, &mut parser),
            0
        );
        assert_eq!(
            splitter.feed_bytes(disk_chunk_2.as_bytes(), &mut dedup, &mut parser),
            2
        );

        let run = parser.active.as_ref().unwrap();
        assert_eq!(run.drone_spawns, 2);
        assert_eq!(run.waves_completed, 1);
    }

    #[test]
    fn dirty_flags_ui_emit_does_not_clear_pending_db_flush() {
        let mut dirty = DirtyFlags::default();
        dirty.mark_all();

        // At 1s: UI emit runs, DB save does not yet run.
        assert!(!dirty.should_save(false, false, true, Duration::from_secs(1)));
        assert!(dirty.should_emit_ui(true, Duration::from_secs(1)));
        dirty.on_ui_emitted();
        assert!(!dirty.ui);
        assert!(dirty.db);

        // At 2.1s with no additional log input: DB save MUST still trigger.
        assert!(!dirty.should_emit_ui(true, Duration::from_millis(1100)));
        assert!(dirty.should_save(false, false, true, Duration::from_millis(2100)));
        dirty.on_saved();
        assert!(!dirty.ui);
        assert!(!dirty.db);
        assert!(!dirty.should_save(false, false, true, Duration::from_secs(5)));
    }

    #[test]
    fn bootstrap_trims_trailing_partial_line_so_disk_splitter_completes_it() {
        use std::io::Write;
        let path = std::env::temp_dir().join(format!(
            "myframe-arby-partial-boot-{}.log",
            UtcNow::key()
        ));
        let initial = concat!(
            "0.021 Sys [Diag]: Current time: Sat Oct 24 23:09:14 2026 [UTC: Sat Oct 24 15:09:14 2026]\n",
            "50.0 Script [Info]: ThemedSquadOverlay.lua: Mission name: Hyf (Deimos) - Arbitration\n",
            "51.0 Script [Info]: Host loading SolNode707_EliteAlert\n",
            "52.0 Game [Info]: OnStateStarted, mission type=MT_DEFENSE\n",
            "55.0 Script [Info]: WaveDefend.lua: Defense wave: 1\n",
            "60.0 AI [Info]: OnAgentCreated /Npc/CorpusEliteShieldDroneAgent1 ",
        );
        std::fs::write(&path, initial).unwrap();

        let mut tail = Tail::default();
        let (reset, header, bootstrap, bytes) = tail.poll_with_bootstrap(&path).unwrap();
        assert!(!reset);
        // Bootstrap ends cleanly at the last newline; trailing partial line is returned in `bytes`.
        assert!(bootstrap.ends_with(b"\n"));
        assert_eq!(
            bytes,
            b"60.0 AI [Info]: OnAgentCreated /Npc/CorpusEliteShieldDroneAgent1 "
        );

        let mut parser = Parser::new("live-ee-log", "partial-boot-test");
        let mut dedup = dbwin_log::LineDeduplicator::new(64);
        let mut splitter = DiskLineSplitter::default();

        assert!(feed_bootstrap(&mut parser, &header, &bootstrap));
        assert_eq!(parser.active.as_ref().unwrap().drone_spawns, 0);
        // Feed the partial tail into DiskLineSplitter (buffered, not yet a full line).
        assert_eq!(splitter.feed_bytes(&bytes, &mut dedup, &mut parser), 0);

        // Append the rest of the line + newline.
        std::fs::OpenOptions::new()
            .append(true)
            .open(&path)
            .unwrap()
            .write_all(b"Live 3 Spawned 1\n")
            .unwrap();
        let (reset2, _, _, bytes2) = tail.poll_with_bootstrap(&path).unwrap();
        assert!(!reset2);
        assert_eq!(splitter.feed_bytes(&bytes2, &mut dedup, &mut parser), 1);
        assert_eq!(parser.active.as_ref().unwrap().drone_spawns, 1);

        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn deleting_ended_or_finished_run_clears_parser_state_so_it_never_resurrects() {
        let db = crate::store::Store::open(Path::new(":memory:")).unwrap();
        let scope = crate::account_scope::LEGACY;
        let capture = Capture::new();
        let mut rt = capture.0.lock().unwrap();
        rt.binding = Some((scope.into(), 1));

        // 1. Ended run still sitting in parser.active (before returning to orbiter).
        rt.parser.feed(concat!(
            "10.0 Script [Info]: Mission name: Hyf (Deimos) - Arbitration\n",
            "10.0 Script [Info]: Host loading SolNode707_EliteAlert\n",
            "11.0 Game [Info]: OnStateStarted, mission type=MT_DEFENSE\n",
            "15.0 Script [Info]: TopMenu.lua: Abort:\n",
        ).as_bytes());
        let ended = rt.parser.active.clone().unwrap();
        assert_eq!(ended.status, "aborted");
        history::save(&db, scope, &ended).unwrap();
        rt.latest = Some(ended.clone());
        rt.pending_vitus = Some(PendingVitus {
            scope: scope.into(),
            run_id: ended.id.clone(),
            vitus_start: 10,
            ended_at: Instant::now(),
            refresh_sent: false,
        });

        delete_run(&mut rt, &db, scope, &ended.id).unwrap();
        assert!(history::get(&db, scope, &ended.id).unwrap().is_none());
        assert!(rt.latest.is_none());
        assert!(rt.parser.active.is_none());
        assert!(rt.parser.finished.is_empty());
        assert!(rt.pending_vitus.is_none());

        // Subsequent EE.log hub lines must not push or re-save the deleted run.
        rt.parser.line("25.0 Sys [Info]: Level=/Lotus/Levels/Proc/PlayerShip/PlayerShip.level");
        assert!(rt.parser.active.is_none());
        assert!(rt.parser.finished.is_empty());
        assert!(summary_candidate(&rt.parser).is_none());
        assert!(history::get(&db, scope, &ended.id).unwrap().is_none());

        // 2. Run already queued in parser.finished is also purged on delete.
        rt.parser.feed(concat!(
            "30.0 Script [Info]: Mission name: Hyf (Deimos) - Arbitration\n",
            "30.0 Script [Info]: Host loading SolNode707_EliteAlert\n",
            "31.0 Game [Info]: OnStateStarted, mission type=MT_DEFENSE\n",
            "35.0 Script [Info]: TopMenu.lua: Abort:\n",
            "40.0 Sys [Info]: Level=/Lotus/Levels/Proc/PlayerShip/PlayerShip.level\n",
        ).as_bytes());
        assert_eq!(rt.parser.finished.len(), 1);
        let finished_id = rt.parser.finished[0].id.clone();
        history::save(&db, scope, &rt.parser.finished[0]).unwrap();

        delete_run(&mut rt, &db, scope, &finished_id).unwrap();
        assert!(rt.parser.finished.is_empty());
        assert!(history::get(&db, scope, &finished_id).unwrap().is_none());

        // 3. Active recording run under the bound scope is still protected from deletion.
        rt.parser.feed(concat!(
            "50.0 Script [Info]: Mission name: Hyf (Deimos) - Arbitration\n",
            "50.0 Script [Info]: Host loading SolNode707_EliteAlert\n",
            "51.0 Game [Info]: OnStateStarted, mission type=MT_DEFENSE\n",
        ).as_bytes());
        let active_id = rt.parser.active.as_ref().unwrap().id.clone();
        assert_eq!(
            delete_run(&mut rt, &db, scope, &active_id).unwrap_err(),
            "ERR::ARB_ACTIVE_RUN_DELETE_DENIED"
        );
        assert_eq!(rt.parser.active.as_ref().unwrap().id, active_id);
    }

    #[test]
    fn dbwin_drop_recovery_feeds_disk_before_live_and_dedups_overlap() {
        let fixture = include_str!("../../tests/fixtures/arbitration-hyf.txt");
        let lines: Vec<&str> = fixture.lines().collect();
        let disk_recovery = format!("{}\n", lines[..25].join("\n"));
        let mut live_after_drop: Vec<dbwin_log::LiveLine> = lines[24..]
            .iter()
            .enumerate()
            .map(|(i, l)| dbwin_log::LiveLine {
                seq: (i + 100) as u64,
                pid: 1,
                text: (*l).to_string(),
            })
            .collect();
        live_after_drop.push(dbwin_log::LiveLine {
            seq: 200,
            pid: 1,
            text: "281.000 Sys [Info]: Level=/Lotus/Levels/Proc/PlayerShip/PlayerShip".to_string(),
        });

        let mut parser = Parser::new("live-ee-log", "drop-test");
        let mut disk_lines = DiskLineSplitter::default();
        let mut dedup = dbwin_log::LineDeduplicator::new(4096);
        let (disk_fed, live_fed) = feed_disk_then_live(
            disk_recovery.as_bytes(),
            &live_after_drop,
            false,
            true,
            &mut disk_lines,
            &mut dedup,
            &mut parser,
        );
        assert_eq!(disk_fed, 25);
        assert_eq!(live_fed, live_after_drop.len() - 1);
        assert_eq!(parser.finished.len(), 1);
    }

    #[test]
    fn dbwin_drop_burst_over_512kb_defers_live_until_disk_eof() {
        use std::io::Write;
        let dir = std::env::temp_dir().join(format!(
            "tennoledger-arb-drop-cap-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("EE.log");
        let start = concat!(
            "0.021 Sys [Diag]: Current time: [UTC: Sat Oct 24 15:09:14 2026]\n",
            "218.317 Script [Info]: ThemedSquadOverlay.lua: Mission name: Hyf (火卫二) - 仲裁\n",
            "218.317 Script [Info]: Host loading {\"name\":\"SolNode707_EliteAlert\"}\n",
            "221.862 Net [Info]: Starting session on HOST\n",
            "223.455 Game [Info]: OnStateStarted, mission type=MT_DEFENSE\n",
            "231.292 Script [Info]: WaveDefend.lua: Defense wave: 1\n",
        );
        let mut f = std::fs::File::create(&path).unwrap();
        write!(f, "{start}").unwrap();
        f.flush().unwrap();

        let mut tail = Tail::default();
        let mut disk_lines = DiskLineSplitter::default();
        let mut dedup = dbwin_log::LineDeduplicator::new(4096);
        let mut parser = Parser::new("live-ee-log", "burst");
        let (_, header, bootstrap, _) = tail.poll_with_bootstrap(&path).unwrap();
        assert!(feed_bootstrap(&mut parser, &header, &bootstrap));
        assert!(!tail.has_more);

        let filler = "240.000 Game [Info]: Combat telemetry padding filler line 0123456789abcdef0123456789abcdef0123456789abcdef\n";
        let mut written = 0usize;
        while written < 525 * 1024 {
            f.write_all(filler.as_bytes()).unwrap();
            written += filler.len();
        }
        let drone = "250.000 AI [Info]: OnAgentCreated /Npc/CorpusEliteShieldDroneAgent3 Live 3 Spawned 1";
        let wave2 = "260.000 Script [Info]: WaveDefend.lua: Starting wave 2";
        let eom = "270.000 Sys [Info]: EOM missionLocationUnlocked=1";
        writeln!(f, "{drone}").unwrap();
        writeln!(f, "{wave2}").unwrap();
        writeln!(f, "{eom}").unwrap();
        f.flush().unwrap();

        let live_batch = vec![dbwin_log::LiveLine {
            seq: 5000,
            pid: 1,
            text: eom.to_string(),
        }];
        let (_, _, _, bytes1) = tail.poll_with_bootstrap(&path).unwrap();
        assert!(tail.has_more);
        let (disk1, live1) = feed_disk_then_live(
            &bytes1,
            &live_batch,
            false,
            !tail.has_more,
            &mut disk_lines,
            &mut dedup,
            &mut parser,
        );
        assert!(disk1 > 0);
        assert_eq!(live1, 0);
        assert_eq!(parser.active.as_ref().unwrap().status, "recording");

        let (_, _, _, bytes2) = tail.poll_with_bootstrap(&path).unwrap();
        assert!(!tail.has_more);
        let (disk2, live2) = feed_disk_then_live(
            &bytes2,
            &live_batch,
            false,
            !tail.has_more,
            &mut disk_lines,
            &mut dedup,
            &mut parser,
        );
        assert!(disk2 > 0);
        assert_eq!(live2, 0);
        let run = parser.active.as_ref().unwrap();
        assert_eq!(run.status, "ended");
        assert_eq!(run.drone_spawns, 1);
        assert_eq!(run.waves_completed, 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn import_chunk_limit_error_clears_active_import_session() {
        let capture = Capture::new();
        let mut rt = capture.0.lock().unwrap();
        rt.import = Some(Import {
            id: "imp-1".into(),
            scope: "legacy-unassigned".into(),
            parser: Parser::new("import-ee-log", "imp-1"),
            bytes: 512 * 1024 * 1024,
            runs: vec![],
        });
        let res = import_chunk_inner(&mut rt, "legacy-unassigned", "imp-1", "x");
        assert_eq!(res.unwrap_err(), "ERR::ARB_IMPORT_LOG_TOO_LARGE");
        assert!(rt.import.is_none());

        rt.import = Some(Import {
            id: "imp-2".into(),
            scope: "scope-a".into(),
            parser: Parser::new("import-ee-log", "imp-2"),
            bytes: 0,
            runs: vec![],
        });
        let mismatch = import_chunk_inner(&mut rt, "scope-b", "imp-2", "x");
        assert_eq!(mismatch.unwrap_err(), "ERR::ARB_IMPORT_CANCELLED_OR_MISMATCH");
        assert!(rt.import.is_none());
    }
}
