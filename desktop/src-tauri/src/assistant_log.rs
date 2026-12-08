//! Structured, bounded, secret-redacted JSONL trace log for Ordis AI turns,
//! tool calls, retries, fallback routing, latency metrics, and upstream errors.
use serde::Serialize;
use serde_json::{Map, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
const MAX_LINE_BYTES: usize = 32 * 1024;
const MAX_STRING_CHARS: usize = 1600;
const MAX_TAIL_ENTRIES: usize = 200;

static AGENT_LOG_STORE: OnceLock<Mutex<AgentLogStore>> = OnceLock::new();

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantLogInfo {
    pub path: String,
    pub dir: String,
    pub exists: bool,
    pub bytes: u64,
}

struct AgentLogStore {
    dir: PathBuf,
    limit: u64,
}

impl AgentLogStore {
    fn new(dir: PathBuf, limit: u64) -> std::io::Result<Self> {
        std::fs::create_dir_all(&dir)?;
        Ok(Self { dir, limit })
    }

    fn file(&self, n: usize) -> PathBuf {
        if n == 0 {
            self.dir.join("ordis-agent.jsonl")
        } else {
            self.dir.join(format!("ordis-agent.{n}.jsonl"))
        }
    }

    fn append_value(&self, raw: Value) -> std::io::Result<()> {
        let mut cleaned = sanitize_json_value(raw, 0);
        if let Value::Object(ref mut map) = cleaned {
            map.entry("loggedAt".to_string())
                .or_insert_with(|| Value::String(chrono::Utc::now().to_rfc3339()));
            map.entry("pid".to_string())
                .or_insert_with(|| Value::from(std::process::id()));
        }
        let mut bytes = serde_json::to_vec(&cleaned)?;
        if bytes.len() > MAX_LINE_BYTES {
            let truncated = serde_json::json!({
                "loggedAt": chrono::Utc::now().to_rfc3339(),
                "pid": std::process::id(),
                "truncated": true,
                "originalBytes": bytes.len(),
                "preview": redact_secrets_in_text(&String::from_utf8_lossy(&bytes[..bytes.len().min(1024)])),
            });
            bytes = serde_json::to_vec(&truncated)?;
        }
        bytes.push(b'\n');

        let current_size = std::fs::metadata(self.file(0)).map(|m| m.len()).unwrap_or(0);
        let mut truncate_active = false;
        if current_size.saturating_add(bytes.len() as u64) > self.limit {
            if self.file(2).exists() {
                let _ = std::fs::remove_file(self.file(2));
            }
            for n in (0..2).rev() {
                if self.file(n).exists() {
                    if std::fs::rename(self.file(n), self.file(n + 1)).is_err() {
                        let _ = std::fs::remove_file(self.file(n + 1));
                        let _ = std::fs::rename(self.file(n), self.file(n + 1));
                    }
                }
            }
            if std::fs::metadata(self.file(0))
                .map(|m| m.len())
                .unwrap_or(0)
                .saturating_add(bytes.len() as u64)
                > self.limit
            {
                truncate_active = true;
            }
        }

        let mut opts = std::fs::OpenOptions::new();
        opts.create(true).write(true);
        if truncate_active {
            opts.truncate(true);
        } else {
            opts.append(true);
        }
        let mut f = opts.open(self.file(0))?;
        f.write_all(&bytes)?;
        f.flush()
    }

    fn tail(&self, limit: usize) -> Vec<Value> {
        use std::io::{Read as _, Seek as _, SeekFrom};
        let cap = limit.clamp(1, MAX_TAIL_ENTRIES);
        let mut rows = Vec::new();
        for n in (0..3).rev() {
            let Ok(mut file) = std::fs::File::open(self.file(n)) else {
                continue;
            };
            let Ok(len) = file.metadata().map(|m| m.len()) else {
                continue;
            };
            let max_read = self.limit.max(65_536);
            let mut seeked = false;
            if len > max_read {
                if file.seek(SeekFrom::Start(len - max_read)).is_err() {
                    continue;
                }
                seeked = true;
            }
            let mut bytes = Vec::new();
            if file.take(max_read + 65_536).read_to_end(&mut bytes).is_err() {
                continue;
            }
            let mut slice = bytes.as_slice();
            if seeked {
                if let Some(pos) = slice.iter().position(|&b| b == b'\n') {
                    slice = &slice[pos + 1..];
                } else {
                    continue;
                }
            }
            for line in slice.split(|b| *b == b'\n') {
                if line.is_empty() || line.len() > MAX_LINE_BYTES + 2048 {
                    continue;
                }
                if let Ok(val) = serde_json::from_slice::<Value>(line) {
                    rows.push(val);
                }
            }
        }
        if rows.len() > cap {
            rows.drain(..rows.len() - cap);
        }
        rows
    }

    fn info(&self) -> AssistantLogInfo {
        let primary = self.file(0);
        let meta = std::fs::metadata(&primary).ok();
        AssistantLogInfo {
            path: primary.to_string_lossy().into_owned(),
            dir: self.dir.to_string_lossy().into_owned(),
            exists: meta.is_some(),
            bytes: meta.map(|m| m.len()).unwrap_or(0),
        }
    }
}

fn redact_secrets_in_text(raw: &str) -> String {
    let step4 = crate::assistant_proxy::redact::redact_secrets_in_text(raw);

    let mut out = String::new();
    for (idx, ch) in step4.chars().enumerate() {
        if idx >= MAX_STRING_CHARS {
            out.push_str("...");
            break;
        }
        if ch.is_control() && ch != '\n' && ch != '\t' {
            continue;
        }
        out.push(ch);
    }
    out
}

fn sanitize_json_value(val: Value, depth: usize) -> Value {
    if depth >= 6 {
        return Value::String("[MAX_DEPTH]".to_string());
    }
    match val {
        Value::String(s) => Value::String(redact_secrets_in_text(&s)),
        Value::Array(items) => Value::Array(
            items
                .into_iter()
                .take(48)
                .map(|v| sanitize_json_value(v, depth + 1))
                .collect(),
        ),
        Value::Object(map) => {
            let mut next = Map::with_capacity(map.len().min(64));
            for (k, v) in map.into_iter().take(64) {
                if crate::assistant_proxy::redact::is_sensitive_json_key(&k) {
                    next.insert(k, Value::String("[REDACTED]".to_string()));
                } else {
                    next.insert(k, sanitize_json_value(v, depth + 1));
                }
            }
            Value::Object(next)
        }
        other => other,
    }
}

pub fn initialize(app_data_dir: &Path) {
    if let Ok(store) = AgentLogStore::new(app_data_dir.join("logs"), MAX_FILE_BYTES) {
        let _ = AGENT_LOG_STORE.set(Mutex::new(store));
    }
}

#[tauri::command]
pub fn assistant_log_append(entry: Value) -> Result<(), String> {
    let Some(store) = AGENT_LOG_STORE.get() else {
        return Ok(());
    };
    let guard = store.lock().map_err(|_| "assistant log lock poisoned".to_string())?;
    guard.append_value(entry).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn assistant_log_tail(limit: Option<usize>) -> Result<Vec<Value>, String> {
    let Some(store) = AGENT_LOG_STORE.get() else {
        return Ok(Vec::new());
    };
    let guard = store.lock().map_err(|_| "assistant log lock poisoned".to_string())?;
    Ok(guard.tail(limit.unwrap_or(40)))
}

#[tauri::command]
pub fn assistant_log_info() -> Result<AssistantLogInfo, String> {
    let Some(store) = AGENT_LOG_STORE.get() else {
        return Ok(AssistantLogInfo {
            path: String::new(),
            dir: String::new(),
            exists: false,
            bytes: 0,
        });
    };
    let guard = store.lock().map_err(|_| "assistant log lock poisoned".to_string())?;
    Ok(guard.info())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn redacts_secrets_and_reads_tail() {
        let dir = std::env::temp_dir().join(format!(
            "tennoledger-agent-log-test-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        let store = AgentLogStore::new(dir.clone(), 4096).expect("create log store");

        store
            .append_value(json!({
                "turnId": "t-1",
                "status": "error",
                "apiKey": "AIzaSySuperSecretValue1234567890",
                "errorMessage": "Bearer eyJhbGciOiJIUzI1NiJ9.secret and sk-proj-abcdef1234567890 failed with HTTP 503",
                "toolCalls": [{"toolName": "query_world", "durationMs": 42, "ok": true}]
            }))
            .expect("append entry");

        let rows = store.tail(10);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["apiKey"], "[REDACTED]");
        let msg = rows[0]["errorMessage"].as_str().unwrap_or("");
        assert!(!msg.contains("eyJhbGciOi"));
        assert!(!msg.contains("sk-proj-abcdef"));
        assert!(msg.contains("HTTP 503"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn rotates_when_exceeding_limit() {
        let dir = std::env::temp_dir().join(format!(
            "tennoledger-agent-log-rot-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        let store = AgentLogStore::new(dir.clone(), 220).expect("create log store");

        for i in 0..8 {
            store
                .append_value(json!({
                    "turnId": format!("turn-{i}"),
                    "note": "payload padding for rotation check 1234567890"
                }))
                .expect("append");
        }

        assert!(store.file(0).exists());
        assert!(store.file(1).exists());
        let rows = store.tail(20);
        assert!(rows.iter().any(|r| r["turnId"] == "turn-7"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn tail_reads_latest_entries_from_oversized_active_log() {
        let dir = std::env::temp_dir().join(format!(
            "tennoledger-agent-log-oversize-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        let store = AgentLogStore::new(dir.clone(), 4096).expect("create log store");
        let mut payload = Vec::new();
        for i in 0..1200 {
            let line = format!("{{\"turnId\":\"old-{i}\",\"pad\":\"{}\"}}\n", "x".repeat(60));
            payload.extend_from_slice(line.as_bytes());
        }
        payload.extend_from_slice(b"{\"turnId\":\"latest\"}\n");
        std::fs::write(store.file(0), &payload).unwrap();
        assert!(payload.len() as u64 > 4096 + 65_536);

        let rows = store.tail(10);
        assert!(rows.iter().any(|r| r["turnId"] == "latest"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
