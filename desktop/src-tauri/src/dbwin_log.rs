//! Bounded Windows `DBWIN_BUFFER` (`OutputDebugString`) live log consumer for Warframe.
//! Provides a shared ring hub for multiple in-process subscribers, PID filtering,
//! live-to-disk echo deduplication, and a no-op non-Windows stub.

use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, VecDeque},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Condvar, Mutex, OnceLock,
    },
    time::{Duration, Instant},
};

pub const DBWIN_BUFFER_SIZE: usize = 4096;
pub const DBWIN_TEXT_OFFSET: usize = 4;
pub const DBWIN_TEXT_CAPACITY: usize = DBWIN_BUFFER_SIZE - DBWIN_TEXT_OFFSET;
const FULL_DBWIN_CHUNK_LEN: usize = DBWIN_TEXT_CAPACITY - 1;
const MAX_LINE_BYTES: usize = 65_536;
const RING_CAPACITY: usize = 4096;
const LIVE_OFFSET_BIT: u64 = 1 << 63;

/// Namespaces live `DBWIN_BUFFER` sequence numbers away from `EE.log` byte offsets.
pub fn live_event_offset(seq: u64) -> u64 {
    LIVE_OFFSET_BIT | (seq & !LIVE_OFFSET_BIT)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LiveLine {
    pub seq: u64,
    pub pid: u32,
    pub text: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct PollBatch {
    pub active: bool,
    pub warframe_pid: Option<u32>,
    pub dropped: u64,
    pub lines: Vec<LiveLine>,
}

/// Parses a raw 4096-byte `DBWIN_BUFFER` page into `(pid, message_bytes)`.
pub fn extract_dbwin_message(raw: &[u8]) -> Option<(u32, &[u8])> {
    if raw.len() < DBWIN_TEXT_OFFSET {
        return None;
    }
    let pid = u32::from_ne_bytes([raw[0], raw[1], raw[2], raw[3]]);
    if pid == 0 {
        return None;
    }
    let body = &raw[DBWIN_TEXT_OFFSET..raw.len().min(DBWIN_BUFFER_SIZE)];
    let nul_pos = body.iter().position(|&b| b == 0).unwrap_or(body.len());
    Some((pid, &body[..nul_pos]))
}

/// Reassembles `OutputDebugString` chunks (including multi-line and >4091-byte
/// split messages) into bounded UTF-8 lines.
#[derive(Default)]
pub struct ChunkLineAssembler {
    pending: Vec<u8>,
    discard: bool,
}

impl ChunkLineAssembler {
    pub fn clear(&mut self) {
        self.pending.clear();
        self.discard = false;
    }

    pub fn push_chunk(&mut self, chunk: &[u8], out: &mut Vec<String>) {
        if chunk.is_empty() {
            return;
        }
        let might_continue = chunk.len() >= FULL_DBWIN_CHUNK_LEN;
        for &byte in chunk {
            if byte == b'\n' {
                if !self.discard {
                    let line = String::from_utf8_lossy(&self.pending);
                    let trimmed = line.trim_end_matches('\r');
                    if !trimmed.is_empty() {
                        out.push(trimmed.to_owned());
                    }
                }
                self.pending.clear();
                self.discard = false;
            } else if !self.discard {
                if self.pending.len() < MAX_LINE_BYTES {
                    self.pending.push(byte);
                } else {
                    self.pending.clear();
                    self.discard = true;
                }
            }
        }
        if !might_continue {
            if !self.pending.is_empty() && !self.discard {
                let line = String::from_utf8_lossy(&self.pending);
                let trimmed = line.trim_end_matches('\r');
                if !trimmed.is_empty() {
                    out.push(trimmed.to_owned());
                }
            }
            self.pending.clear();
            self.discard = false;
        }
    }
}

/// Tracks recently processed live `DBWIN_BUFFER` lines so their delayed flush
/// to `EE.log` on disk is suppressed once, while preserving legitimate duplicate
/// lines and never suppressing lines missed by the live stream.
#[derive(Clone, Debug)]
pub struct LineDeduplicator {
    capacity: usize,
    next_id: u64,
    order: VecDeque<(u64, [u8; 16])>,
    pending: HashMap<[u8; 16], VecDeque<u64>>,
    unmatched: usize,
    disk_fed: HashMap<[u8; 16], usize>,
}

impl LineDeduplicator {
    pub fn new(capacity: usize) -> Self {
        let cap = capacity.max(1);
        Self {
            capacity: cap,
            next_id: 0,
            order: VecDeque::with_capacity(cap.min(4096)),
            pending: HashMap::new(),
            unmatched: 0,
            disk_fed: HashMap::new(),
        }
    }

    pub fn clear(&mut self) {
        self.order.clear();
        self.pending.clear();
        self.unmatched = 0;
        self.disk_fed.clear();
    }

    pub fn clear_disk_fed(&mut self) {
        self.disk_fed.clear();
    }

    pub fn record_disk_fed(&mut self, line: &str) {
        let key = Self::fingerprint(line);
        *self.disk_fed.entry(key).or_insert(0) += 1;
    }

    pub fn consume_live_echo(&mut self, line: &str) -> bool {
        let key = Self::fingerprint(line);
        if let Some(count) = self.disk_fed.get_mut(&key) {
            if *count > 0 {
                *count -= 1;
                if *count == 0 {
                    self.disk_fed.remove(&key);
                }
                return true;
            }
        }
        false
    }

    pub fn pending_len(&self) -> usize {
        self.unmatched
    }

    fn fingerprint(line: &str) -> [u8; 16] {
        let normalized = line.trim_end_matches(['\r', '\n']);
        let digest = Sha256::digest(normalized.as_bytes());
        let mut key = [0u8; 16];
        key.copy_from_slice(&digest[..16]);
        key
    }

    pub fn record_live(&mut self, line: &str) {
        let key = Self::fingerprint(line);
        while self.order.len() >= self.capacity {
            if let Some((old_id, old_key)) = self.order.pop_front() {
                let mut remove_entry = false;
                if let Some(ids) = self.pending.get_mut(&old_key) {
                    if ids.front() == Some(&old_id) {
                        ids.pop_front();
                        self.unmatched = self.unmatched.saturating_sub(1);
                        remove_entry = ids.is_empty();
                    }
                }
                if remove_entry {
                    self.pending.remove(&old_key);
                }
            }
        }
        let id = self.next_id;
        self.next_id = self.next_id.wrapping_add(1);
        self.order.push_back((id, key));
        self.pending.entry(key).or_default().push_back(id);
        self.unmatched += 1;
    }

    pub fn consume_disk_echo(&mut self, line: &str) -> bool {
        let key = Self::fingerprint(line);
        let mut remove_entry = false;
        let matched = if let Some(ids) = self.pending.get_mut(&key) {
            if ids.pop_front().is_some() {
                self.unmatched = self.unmatched.saturating_sub(1);
                remove_entry = ids.is_empty();
                true
            } else {
                false
            }
        } else {
            false
        };
        if remove_entry {
            self.pending.remove(&key);
        }
        matched
    }
}

#[derive(Default)]
struct RingState {
    next_seq: u64,
    ring: VecDeque<LiveLine>,
    active: bool,
    warframe_pid: Option<u32>,
}

pub struct Hub {
    state: Mutex<RingState>,
    notify: Condvar,
    started: AtomicBool,
    stopped: AtomicBool,
}

impl Hub {
    pub fn new() -> Self {
        Self {
            state: Mutex::new(RingState::default()),
            notify: Condvar::new(),
            started: AtomicBool::new(false),
            stopped: AtomicBool::new(false),
        }
    }

    pub fn subscribe(self: &Arc<Self>) -> Subscription {
        let cursor = self
            .state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .next_seq;
        Subscription {
            hub: Arc::clone(self),
            cursor,
        }
    }

    pub fn push_line(&self, pid: u32, text: String) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let seq = state.next_seq;
        state.next_seq = state.next_seq.saturating_add(1);
        if state.ring.len() >= RING_CAPACITY {
            state.ring.pop_front();
        }
        state.ring.push_back(LiveLine { seq, pid, text });
        self.notify.notify_all();
    }

    pub fn set_active(&self, active: bool) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        state.active = active;
    }

    pub fn set_warframe_pid(&self, pid: Option<u32>) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        state.warframe_pid = pid;
    }

    pub fn start_background(self: &Arc<Self>) {
        if self.started.swap(true, Ordering::SeqCst) {
            return;
        }
        platform::spawn_reader(Arc::clone(self));
    }

    #[cfg(test)]
    pub fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        self.notify.notify_all();
    }
}

pub struct Subscription {
    hub: Arc<Hub>,
    cursor: u64,
}

impl Subscription {
    pub fn is_active(&self) -> bool {
        self.hub
            .state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .active
    }

    pub fn skip_to_latest(&mut self) {
        let state = self.hub.state.lock().unwrap_or_else(|e| e.into_inner());
        self.cursor = state.next_seq;
    }

    pub fn poll(&mut self) -> PollBatch {
        let state = self.hub.state.lock().unwrap_or_else(|e| e.into_inner());
        let mut dropped = 0u64;
        let mut lines = Vec::new();
        if let Some(oldest) = state.ring.front() {
            if self.cursor < oldest.seq {
                dropped = oldest.seq - self.cursor;
                self.cursor = oldest.seq;
            }
            for item in &state.ring {
                if item.seq >= self.cursor {
                    lines.push(item.clone());
                }
            }
        }
        self.cursor = state.next_seq;
        PollBatch {
            active: state.active,
            warframe_pid: state.warframe_pid,
            dropped,
            lines,
        }
    }

    pub fn wait_timeout(&self, timeout: Duration) {
        let state = self.hub.state.lock().unwrap_or_else(|e| e.into_inner());
        if state.next_seq > self.cursor || self.hub.stopped.load(Ordering::Relaxed) {
            return;
        }
        let _ = self.hub.notify.wait_timeout(state, timeout);
    }
}

static GLOBAL_HUB: OnceLock<Arc<Hub>> = OnceLock::new();

pub fn subscribe() -> Subscription {
    let hub = GLOBAL_HUB.get_or_init(|| {
        let hub = Arc::new(Hub::new());
        hub.start_background();
        hub
    });
    hub.subscribe()
}

#[cfg_attr(not(windows), allow(dead_code))]
struct WarframePidCache {
    pid: Option<u32>,
    last_refresh: Option<Instant>,
    refresh_interval: Duration,
}

#[cfg_attr(not(windows), allow(dead_code))]
impl WarframePidCache {
    fn new(refresh_interval: Duration) -> Self {
        Self {
            pid: None,
            last_refresh: None,
            refresh_interval,
        }
    }

    fn pid(&self) -> Option<u32> {
        self.pid
    }

    fn refresh_if_due<F>(&mut self, now: Instant, lookup: F) -> bool
    where
        F: FnOnce() -> Option<u32>,
    {
        let due = self
            .last_refresh
            .is_none_or(|t| now.saturating_duration_since(t) >= self.refresh_interval);
        if !due {
            return false;
        }
        self.last_refresh = Some(now);
        let next = lookup();
        let changed = next != self.pid;
        self.pid = next;
        changed
    }

    fn matches<F>(&mut self, candidate_pid: u32, now: Instant, lookup: F) -> (bool, bool)
    where
        F: FnOnce() -> Option<u32>,
    {
        if self.pid == Some(candidate_pid) {
            return (true, false);
        }
        let changed = self.refresh_if_due(now, lookup);
        (self.pid == Some(candidate_pid), changed)
    }
}

#[cfg(windows)]
mod platform {
    use super::{
        extract_dbwin_message, ChunkLineAssembler, Hub, WarframePidCache, DBWIN_BUFFER_SIZE,
    };
    use std::{
        ffi::c_void,
        mem::{size_of, zeroed},
        ptr,
        sync::{atomic::Ordering, Arc},
        time::{Duration, Instant},
    };

    type Handle = *mut c_void;

    const INVALID_HANDLE_VALUE: isize = -1;
    const PAGE_READWRITE: u32 = 0x04;
    const FILE_MAP_READ: u32 = 0x0004;
    const WAIT_OBJECT_0: u32 = 0x0000_0000;
    const WAIT_TIMEOUT: u32 = 0x0000_0102;
    const ERROR_ALREADY_EXISTS: u32 = 183;
    const TH32CS_SNAPPROCESS: u32 = 0x0000_0002;
    const WAIT_SLICE_MS: u32 = 200;
    const PID_REFRESH_INTERVAL: Duration = Duration::from_secs(2);
    const RETRY_INTERVAL: Duration = Duration::from_secs(5);

    #[repr(C)]
    struct ProcessEntry32W {
        dw_size: u32,
        cnt_usage: u32,
        th32_process_id: u32,
        th32_default_heap_id: usize,
        th32_module_id: u32,
        cnt_threads: u32,
        th32_parent_process_id: u32,
        pc_pri_class_base: i32,
        dw_flags: u32,
        sz_exe_file: [u16; 260],
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateEventW(
            event_attributes: *const c_void,
            manual_reset: i32,
            initial_state: i32,
            name: *const u16,
        ) -> Handle;
        fn SetEvent(handle: Handle) -> i32;
        fn WaitForSingleObject(handle: Handle, milliseconds: u32) -> u32;
        fn CreateFileMappingW(
            file: Handle,
            attributes: *const c_void,
            protect: u32,
            max_size_high: u32,
            max_size_low: u32,
            name: *const u16,
        ) -> Handle;
        fn MapViewOfFile(
            file_mapping: Handle,
            desired_access: u32,
            file_offset_high: u32,
            file_offset_low: u32,
            bytes_to_map: usize,
        ) -> *const c_void;
        fn UnmapViewOfFile(base_address: *const c_void) -> i32;
        fn CloseHandle(handle: Handle) -> i32;
        fn GetLastError() -> u32;
        fn CreateToolhelp32Snapshot(flags: u32, process_id: u32) -> Handle;
        fn Process32FirstW(snapshot: Handle, entry: *mut ProcessEntry32W) -> i32;
        fn Process32NextW(snapshot: Handle, entry: *mut ProcessEntry32W) -> i32;
    }

    struct OwnedHandle(Handle);
    impl Drop for OwnedHandle {
        fn drop(&mut self) {
            unsafe {
                CloseHandle(self.0);
            }
        }
    }

    struct MappedView(*const c_void);
    impl Drop for MappedView {
        fn drop(&mut self) {
            unsafe {
                UnmapViewOfFile(self.0);
            }
        }
    }

    fn wide_nul(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn find_warframe_pid() -> Option<u32> {
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap.is_null() || snap as isize == INVALID_HANDLE_VALUE {
                return None;
            }
            let snap = OwnedHandle(snap);
            let mut entry: ProcessEntry32W = zeroed();
            entry.dw_size = size_of::<ProcessEntry32W>() as u32;
            let mut ok = Process32FirstW(snap.0, &mut entry);
            while ok != 0 {
                let end = entry
                    .sz_exe_file
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.sz_exe_file.len());
                let exe = String::from_utf16_lossy(&entry.sz_exe_file[..end]);
                if exe.eq_ignore_ascii_case("Warframe.x64.exe")
                    || exe.eq_ignore_ascii_case("Warframe.exe")
                {
                    return Some(entry.th32_process_id);
                }
                ok = Process32NextW(snap.0, &mut entry);
            }
            None
        }
    }

    struct DbWinSession {
        view: MappedView,
        _mapping: OwnedHandle,
        buf_ready: OwnedHandle,
        data_ready: OwnedHandle,
    }

    impl DbWinSession {
        fn acquire() -> Result<Self, &'static str> {
            let buf_ready_name = wide_nul("DBWIN_BUFFER_READY");
            let data_ready_name = wide_nul("DBWIN_DATA_READY");
            let buffer_name = wide_nul("DBWIN_BUFFER");
            unsafe {
                let buf_ready = CreateEventW(ptr::null(), 0, 0, buf_ready_name.as_ptr());
                if buf_ready.is_null() {
                    return Err("create-buffer-ready-failed");
                }
                let buf_ready_exists = GetLastError() == ERROR_ALREADY_EXISTS;
                let buf_ready = OwnedHandle(buf_ready);
                if buf_ready_exists {
                    return Err("already-in-use");
                }

                let data_ready = CreateEventW(ptr::null(), 0, 0, data_ready_name.as_ptr());
                if data_ready.is_null() {
                    return Err("create-data-ready-failed");
                }
                let data_ready_exists = GetLastError() == ERROR_ALREADY_EXISTS;
                let data_ready = OwnedHandle(data_ready);
                if data_ready_exists {
                    return Err("already-in-use");
                }

                let mapping = CreateFileMappingW(
                    INVALID_HANDLE_VALUE as Handle,
                    ptr::null(),
                    PAGE_READWRITE,
                    0,
                    DBWIN_BUFFER_SIZE as u32,
                    buffer_name.as_ptr(),
                );
                if mapping.is_null() {
                    return Err("create-mapping-failed");
                }
                let mapping = OwnedHandle(mapping);

                let view = MapViewOfFile(mapping.0, FILE_MAP_READ, 0, 0, DBWIN_BUFFER_SIZE);
                if view.is_null() {
                    return Err("map-view-failed");
                }
                let view = MappedView(view);

                Ok(Self {
                    _mapping: mapping,
                    buf_ready,
                    data_ready,
                    view,
                })
            }
        }
    }

    pub(super) fn spawn_reader(hub: Arc<Hub>) {
        let _ = std::thread::Builder::new()
            .name("myframe-dbwin-log".into())
            .spawn(move || {
                let mut pid_cache = WarframePidCache::new(PID_REFRESH_INTERVAL);
                let mut assembler = ChunkLineAssembler::default();
                let mut parsed = Vec::new();
                let mut raw = [0u8; DBWIN_BUFFER_SIZE];

                while !hub.stopped.load(Ordering::Relaxed) {
                    let Ok(session) = DbWinSession::acquire() else {
                        hub.set_active(false);
                        let sleep_until = Instant::now() + RETRY_INTERVAL;
                        while !hub.stopped.load(Ordering::Relaxed) && Instant::now() < sleep_until
                        {
                            std::thread::sleep(Duration::from_millis(250));
                        }
                        continue;
                    };

                    hub.set_active(true);
                    assembler.clear();
                    if unsafe { SetEvent(session.buf_ready.0) } == 0 {
                        hub.set_active(false);
                        continue;
                    }

                    while !hub.stopped.load(Ordering::Relaxed) {
                        let wait =
                            unsafe { WaitForSingleObject(session.data_ready.0, WAIT_SLICE_MS) };
                        if wait == WAIT_TIMEOUT {
                            if pid_cache.refresh_if_due(Instant::now(), find_warframe_pid) {
                                assembler.clear();
                                hub.set_warframe_pid(pid_cache.pid());
                            }
                            continue;
                        }
                        if wait != WAIT_OBJECT_0 {
                            break;
                        }
                        unsafe {
                            ptr::copy_nonoverlapping(
                                session.view.0.cast::<u8>(),
                                raw.as_mut_ptr(),
                                DBWIN_BUFFER_SIZE,
                            );
                        }
                        if unsafe { SetEvent(session.buf_ready.0) } == 0 {
                            break;
                        }
                        let Some((pid, msg_bytes)) = extract_dbwin_message(&raw) else {
                            continue;
                        };
                        let (is_warframe, pid_changed) =
                            pid_cache.matches(pid, Instant::now(), find_warframe_pid);
                        if pid_changed {
                            assembler.clear();
                            hub.set_warframe_pid(pid_cache.pid());
                        }
                        if !is_warframe {
                            continue;
                        }
                        parsed.clear();
                        assembler.push_chunk(msg_bytes, &mut parsed);
                        for line in parsed.drain(..) {
                            hub.push_line(pid, line);
                        }
                    }

                    hub.set_active(false);
                }
            });
    }
}

#[cfg(not(windows))]
mod platform {
    use super::Hub;
    use std::sync::Arc;

    pub(super) fn spawn_reader(hub: Arc<Hub>) {
        hub.set_active(false);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extract_dbwin_message_reads_pid_and_nul_terminated_payload() {
        let mut page = [b'X'; DBWIN_BUFFER_SIZE];
        page[..4].copy_from_slice(&4242u32.to_ne_bytes());
        let msg = b"12.345 Script [Info]: Got rewards\r\n\0trailing garbage";
        page[4..4 + msg.len()].copy_from_slice(msg);

        let (pid, body) = extract_dbwin_message(&page).unwrap();
        assert_eq!(pid, 4242);
        assert_eq!(body, b"12.345 Script [Info]: Got rewards\r\n");

        page[..4].copy_from_slice(&0u32.to_ne_bytes());
        assert!(extract_dbwin_message(&page).is_none());
        assert!(extract_dbwin_message(&[1, 2, 3]).is_none());
    }

    #[test]
    fn chunk_assembler_handles_multiline_bare_and_split_chunks() {
        let mut asm = ChunkLineAssembler::default();
        let mut out = Vec::new();

        asm.push_chunk(b"1.0 line one\r\n2.0 line two\n", &mut out);
        assert_eq!(out, vec!["1.0 line one", "2.0 line two"]);

        out.clear();
        asm.push_chunk(b"3.0 bare line without newline", &mut out);
        assert_eq!(out, vec!["3.0 bare line without newline"]);

        out.clear();
        let full = vec![b'a'; FULL_DBWIN_CHUNK_LEN];
        asm.push_chunk(&full, &mut out);
        assert!(out.is_empty());
        asm.push_chunk(b"tail\n", &mut out);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].len(), FULL_DBWIN_CHUNK_LEN + 4);
        assert!(out[0].ends_with("tail"));
    }

    #[test]
    fn deduplicator_suppresses_disk_echo_once_and_preserves_legitimate_duplicates() {
        let mut dedup = LineDeduplicator::new(4);
        dedup.record_live("Serration x 1\r\n");
        dedup.record_live("Serration x 1");
        assert_eq!(dedup.pending_len(), 2);

        assert!(dedup.consume_disk_echo("Serration x 1\n"));
        assert!(dedup.consume_disk_echo("Serration x 1"));
        assert!(!dedup.consume_disk_echo("Serration x 1"));
        assert_eq!(dedup.pending_len(), 0);
    }

    #[test]
    fn deduplicator_eviction_does_not_drop_newer_live_duplicate() {
        let mut dedup = LineDeduplicator::new(2);
        dedup.record_live("dup");
        assert!(dedup.consume_disk_echo("dup"));
        dedup.record_live("dup");
        dedup.record_live("other");
        // Evicting the already-consumed first "dup" must not erase the second live "dup".
        assert!(dedup.consume_disk_echo("dup"));
        assert!(dedup.consume_disk_echo("other"));
        assert_eq!(dedup.pending_len(), 0);
    }

    #[test]
    fn hub_fans_out_independently_to_multiple_subscribers_with_drop_tracking() {
        let hub = Arc::new(Hub::new());
        hub.set_active(true);
        hub.set_warframe_pid(Some(9001));

        let mut sub_a = hub.subscribe();
        let mut sub_b = hub.subscribe();

        hub.push_line(9001, "10.0 Got rewards".into());
        hub.push_line(9001, "11.0 Wave 1".into());

        let batch_a = sub_a.poll();
        assert!(batch_a.active);
        assert_eq!(batch_a.warframe_pid, Some(9001));
        assert_eq!(batch_a.dropped, 0);
        assert_eq!(batch_a.lines.len(), 2);
        assert_eq!(batch_a.lines[0].text, "10.0 Got rewards");

        let empty_a = sub_a.poll();
        assert!(empty_a.lines.is_empty());

        let batch_b = sub_b.poll();
        assert_eq!(batch_b.lines.len(), 2);

        for i in 0..(RING_CAPACITY + 5) {
            hub.push_line(9001, format!("line-{i}"));
        }
        let overflow = sub_b.poll();
        assert_eq!(overflow.dropped, 5);
        assert_eq!(overflow.lines.len(), RING_CAPACITY);
        assert_eq!(overflow.lines.first().unwrap().text, "line-5");

        hub.stop();
    }

    #[test]
    fn pid_cache_throttles_lookups_and_detects_pid_changes() {
        let start = Instant::now();
        let mut cache = WarframePidCache::new(Duration::from_secs(2));
        let mut calls = 0usize;

        let (matched, changed) = cache.matches(100, start, || {
            calls += 1;
            Some(100)
        });
        assert!(matched);
        assert!(changed);
        assert_eq!(calls, 1);

        // Matching cached PID does not re-enumerate processes.
        let (matched, changed) = cache.matches(100, start + Duration::from_secs(5), || {
            calls += 1;
            Some(100)
        });
        assert!(matched);
        assert!(!changed);
        assert_eq!(calls, 1);

        // Foreign PID within refresh interval does not re-enumerate.
        let (matched, changed) = cache.matches(200, start + Duration::from_millis(500), || {
            calls += 1;
            Some(200)
        });
        assert!(!matched);
        assert!(!changed);
        assert_eq!(calls, 1);

        // Foreign PID after interval refreshes and detects new Warframe PID.
        let (matched, changed) = cache.matches(200, start + Duration::from_secs(3), || {
            calls += 1;
            Some(200)
        });
        assert!(matched);
        assert!(changed);
        assert_eq!(calls, 2);
    }
}
