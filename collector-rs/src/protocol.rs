//! JSONL stdout protocol, RAII CaptureRecord, non-blocking stdin ControlInbox,
//! bounded rotating log Tail, and parent PID liveness monitor.

use chrono::Utc;
use serde_json::{Map, Value};
use std::collections::VecDeque;
use std::fs::File;
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};

static CAPTURE_IDS: AtomicU64 = AtomicU64::new(1);

/// Emit one schemaVersion=1 JSONL record to stdout and flush immediately.
pub fn emit(kind: &str, fields: Map<String, Value>) {
    let mut obj = Map::new();
    obj.insert("schemaVersion".into(), Value::from(1));
    obj.insert("type".into(), Value::from(kind));
    for (k, v) in fields {
        obj.insert(k, v);
    }
    let line = serde_json::to_string(&Value::Object(obj)).unwrap_or_default();
    let stdout = io::stdout();
    let mut lock = stdout.lock();
    let _ = writeln!(lock, "{line}");
    let _ = lock.flush();
}

pub fn emit_status(code: &str) {
    let mut m = Map::new();
    m.insert("code".into(), Value::from(code));
    emit("status", m);
}

pub fn timestamp() -> String {
    Utc::now().to_rfc3339()
}

pub fn next_capture_id() -> String {
    let seq = CAPTURE_IDS.fetch_add(1, Ordering::Relaxed);
    format!("{}:{seq}", std::process::id())
}

/// Bind every OCR result to the start of one frame acquisition; always emits `capture-end` on Drop.
pub struct CaptureRecord<F: FnMut(&str, Map<String, Value>)> {
    pub capture_id: String,
    emitter: F,
}

impl CaptureRecord<fn(&str, Map<String, Value>)> {
    pub fn start_stdout() -> Self {
        Self::start_with(emit as fn(&str, Map<String, Value>))
    }
}

impl<F: FnMut(&str, Map<String, Value>)> CaptureRecord<F> {
    pub fn start_with(mut emitter: F) -> Self {
        let capture_id = next_capture_id();
        let mut fields = Map::new();
        fields.insert("captureId".into(), Value::from(capture_id.clone()));
        fields.insert("startedAt".into(), Value::from(timestamp()));
        emitter("capture-start", fields);
        Self {
            capture_id,
            emitter,
        }
    }

    pub fn emit(&mut self, kind: &str, mut fields: Map<String, Value>) {
        fields.insert("captureId".into(), Value::from(self.capture_id.clone()));
        (self.emitter)(kind, fields);
    }
}

impl<F: FnMut(&str, Map<String, Value>)> Drop for CaptureRecord<F> {
    fn drop(&mut self) {
        let mut fields = Map::new();
        fields.insert("captureId".into(), Value::from(self.capture_id.clone()));
        (self.emitter)("capture-end", fields);
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct FileIdentity {
    dev: u64,
    ino: u64,
}

#[cfg(windows)]
fn file_identity_and_size(file: &File) -> io::Result<(FileIdentity, u64)> {
    use std::os::windows::io::AsRawHandle;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
    };

    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    let handle = HANDLE(file.as_raw_handle());
    let ok = unsafe { GetFileInformationByHandle(handle, &mut info) };
    if ok.is_ok() {
        let ino = ((info.nFileIndexHigh as u64) << 32) | (info.nFileIndexLow as u64);
        let size = ((info.nFileSizeHigh as u64) << 32) | (info.nFileSizeLow as u64);
        Ok((
            FileIdentity {
                dev: info.dwVolumeSerialNumber as u64,
                ino,
            },
            size,
        ))
    } else {
        let meta = file.metadata()?;
        Ok((FileIdentity { dev: 0, ino: 0 }, meta.len()))
    }
}

#[cfg(unix)]
fn file_identity_and_size(file: &File) -> io::Result<(FileIdentity, u64)> {
    use std::os::unix::fs::MetadataExt;
    let meta = file.metadata()?;
    Ok((
        FileIdentity {
            dev: meta.dev(),
            ino: meta.ino(),
        },
        meta.len(),
    ))
}

#[cfg(all(not(windows), not(unix)))]
fn file_identity_and_size(file: &File) -> io::Result<(FileIdentity, u64)> {
    let meta = file.metadata()?;
    Ok((FileIdentity { dev: 0, ino: 0 }, meta.len()))
}

/// Read new complete lines only; drop oversized/partial records on replacement.
/// Exact port of `collector/auto.py:Tail`.
pub struct Tail {
    pub path: PathBuf,
    identity: Option<FileIdentity>,
    offset: u64,
    pending: Vec<u8>,
    replay: bool,
    initialized: bool,
    discard: bool,
}

impl Tail {
    pub fn new(path: impl Into<PathBuf>, replay: bool) -> Self {
        Self {
            path: path.into(),
            identity: None,
            offset: 0,
            pending: Vec::new(),
            replay,
            initialized: false,
            discard: false,
        }
    }

    pub fn poll(&mut self) -> Vec<String> {
        let mut stream = match File::open(&self.path) {
            Ok(f) => f,
            Err(_) => return Vec::new(),
        };
        let (identity, size) = match file_identity_and_size(&stream) {
            Ok(v) => v,
            Err(_) => return Vec::new(),
        };
        if !self.initialized {
            self.offset = if self.replay { 0 } else { size };
            self.initialized = true;
        } else if self.identity != Some(identity) || size < self.offset {
            self.offset = 0;
            self.pending.clear();
            self.discard = false;
        }
        self.identity = Some(identity);

        if stream.seek(SeekFrom::Start(self.offset)).is_err() {
            return Vec::new();
        }
        let mut chunk = vec![0u8; 262_144];
        let n = match stream.read(&mut chunk) {
            Ok(n) => n,
            Err(_) => return Vec::new(),
        };
        chunk.truncate(n);
        self.offset = stream.stream_position().unwrap_or(self.offset + n as u64);

        let mut combined = std::mem::take(&mut self.pending);
        combined.extend_from_slice(&chunk);

        let mut parts: Vec<&[u8]> = combined.split(|&b| b == b'\n').collect();
        let tail_pending = parts.pop().unwrap_or(&[]).to_vec();

        let mut start_idx = 0;
        if !parts.is_empty() && self.discard {
            start_idx = 1;
            self.discard = false;
        }

        if tail_pending.len() > 65_536 {
            self.pending.clear();
            self.discard = true;
        } else {
            self.pending = tail_pending;
        }

        let mut lines = Vec::new();
        for raw in &parts[start_idx..] {
            if raw.len() <= 65_536 {
                let s = String::from_utf8_lossy(raw);
                lines.push(s.trim_end_matches('\r').to_string());
            }
        }
        lines
    }
}

/// Non-blocking daemon stdin JSONL reader for host -> worker control messages.
pub struct ControlInbox {
    queue: Arc<Mutex<VecDeque<Value>>>,
    closed: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}

impl ControlInbox {
    pub const MAX_LINE: usize = 65_536;
    pub const MAX_QUEUE: usize = 256;

    pub fn spawn_stdin() -> Self {
        Self::spawn_reader(io::stdin())
    }

    pub fn spawn_reader<R: Read + Send + 'static>(reader: R) -> Self {
        let queue = Arc::new(Mutex::new(VecDeque::with_capacity(16)));
        let closed = Arc::new(AtomicBool::new(false));
        let q_clone = Arc::clone(&queue);
        let c_clone = Arc::clone(&closed);

        let handle = thread::Builder::new()
            .name("control-inbox".into())
            .spawn(move || {
                let mut buf_reader = BufReader::new(reader);
                loop {
                    let mut buf = Vec::new();
                    let read = buf_reader
                        .by_ref()
                        .take((Self::MAX_LINE + 1) as u64)
                        .read_until(b'\n', &mut buf);
                    match read {
                        Ok(0) | Err(_) => break,
                        Ok(_) => {}
                    }
                    if buf.len() > Self::MAX_LINE {
                        if !buf.ends_with(b"\n") {
                            let mut drain = Vec::new();
                            loop {
                                drain.clear();
                                match buf_reader
                                    .by_ref()
                                    .take(Self::MAX_LINE as u64)
                                    .read_until(b'\n', &mut drain)
                                {
                                    Ok(0) | Err(_) => break,
                                    Ok(_) => {
                                        if drain.ends_with(b"\n") {
                                            break;
                                        }
                                    }
                                }
                            }
                        }
                        continue;
                    }
                    let line = String::from_utf8_lossy(&buf);
                    let trimmed = line.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
                        continue;
                    };
                    if !val.is_object() {
                        continue;
                    }
                    if let Ok(mut q) = q_clone.lock() {
                        if q.len() >= Self::MAX_QUEUE {
                            q.pop_front();
                        }
                        q.push_back(val);
                    }
                }
                c_clone.store(true, Ordering::Release);
            })
            .ok();

        Self {
            queue,
            closed,
            handle,
        }
    }

    pub fn poll(&self) -> Vec<Value> {
        let Ok(mut q) = self.queue.lock() else {
            return Vec::new();
        };
        q.drain(..).collect()
    }

    pub fn is_closed(&self) -> bool {
        self.closed.load(Ordering::Acquire)
    }

    pub fn join(&mut self) {
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

/// Check if the parent process is still running (or return true if `pid` is None).
pub fn parent_alive(pid: Option<u32>) -> bool {
    let Some(pid) = pid else {
        return true;
    };
    if pid == 0 {
        return false;
    }
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::{CloseHandle, WAIT_TIMEOUT};
        use windows::Win32::System::Threading::{
            OpenProcess, WaitForSingleObject, PROCESS_ACCESS_RIGHTS,
        };
        // SYNCHRONIZE (0x00100000) | PROCESS_QUERY_LIMITED_INFORMATION (0x00001000) = 0x101000
        let handle = unsafe { OpenProcess(PROCESS_ACCESS_RIGHTS(0x0010_1000), false, pid) };
        let Ok(handle) = handle else {
            return false;
        };
        if handle.is_invalid() {
            return false;
        }
        let wait = unsafe { WaitForSingleObject(handle, 0) };
        unsafe {
            let _ = CloseHandle(handle);
        }
        wait == WAIT_TIMEOUT
    }
    #[cfg(unix)]
    {
        #[cfg(target_os = "linux")]
        {
            match std::fs::read_to_string(format!("/proc/{pid}/stat")) {
                Ok(stat) => {
                    if let Some(rparen) = stat.rfind(')') {
                        let state = stat[rparen + 1..].trim_start().as_bytes().first().copied();
                        return !matches!(state, Some(b'Z' | b'X' | b'x'));
                    }
                    return true;
                }
                Err(err)
                    if err.kind() == io::ErrorKind::NotFound
                        && std::path::Path::new("/proc/self").exists() =>
                {
                    return false;
                }
                Err(_) => {}
            }
        }
        std::process::Command::new("kill")
            .args(["-0", &pid.to_string()])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .is_ok_and(|s| s.success())
    }
    #[cfg(all(not(windows), not(unix)))]
    {
        let _ = pid;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn tail_detects_unix_file_replacement_even_with_equal_or_larger_size() {
        let dir = std::env::temp_dir().join(format!(
            "tennoledger-tail-test-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("EE.log");
        let tmp = dir.join("EE.log.new");
        fs::write(&path, b"line1\n").unwrap();

        let mut tail = Tail::new(&path, true);
        assert_eq!(tail.poll(), vec!["line1".to_string()]);

        fs::write(&tmp, b"replaced-line\n").unwrap();
        fs::rename(&tmp, &path).unwrap();
        assert_eq!(tail.poll(), vec!["replaced-line".to_string()]);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parent_alive_checks_none_zero_self_and_dead_pid() {
        assert!(parent_alive(None));
        assert!(!parent_alive(Some(0)));
        assert!(parent_alive(Some(std::process::id())));
        assert!(!parent_alive(Some(u32::MAX / 2)));
    }
}
