use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{IpAddr, SocketAddr, TcpListener, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

pub const DEFAULT_MCP_PORT: u16 = 17891;
const MCP_PROTOCOL_VERSION: &str = "2024-11-05";
const MCP_SERVER_NAME: &str = "tennoledger-ordis";
const MCP_ENDPOINT_PATH: &str = "/mcp";
const MAX_HTTP_REQUEST_LINE_BYTES: usize = 4096;
const MAX_HTTP_HEADER_BYTES: usize = 16 * 1024;
const MAX_CHUNK_LINE_BYTES: usize = 1024;
const MAX_HTTP_BODY_BYTES: usize = 512 * 1024;
const MAX_CLIENT_RESPONSE_BYTES: usize = 512 * 1024;
const MAX_SERVER_URL_BYTES: usize = 4096;
const MAX_MANIFEST_TOOLS: usize = 128;
const MAX_ACTIVE_CONNECTIONS: usize = 16;
const MAX_PRE_AUTH_CONNECTIONS: usize = 8;
const HTTP_IO_TIMEOUT: Duration = Duration::from_secs(10);
const PRE_AUTH_IO_TIMEOUT: Duration = Duration::from_secs(3);
const RESPONSE_DRAIN_WINDOW: Duration = Duration::from_millis(80);
const REJECT_WRITE_TIMEOUT: Duration = Duration::from_millis(200);
const CLIENT_CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
const CLIENT_REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_MCP_CLIENT_CACHE_ENTRIES: usize = 4;
const MAX_MCP_SESSION_CACHE_ENTRIES: usize = 64;
const MCP_SESSION_TTL: Duration = Duration::from_secs(15 * 60);
const MCP_CANCEL_TOMBSTONE_TTL: Duration = Duration::from_secs(60);
const MAX_MCP_CANCEL_TOMBSTONES: usize = 512;
const MAX_MCP_REQUEST_ID_LEN: usize = 128;

static SERVER_STATE: OnceLock<Mutex<Option<McpServerHandle>>> = OnceLock::new();
static SERVER_LIFECYCLE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static SYNCED_MANIFEST: OnceLock<Mutex<Vec<serde_json::Value>>> = OnceLock::new();
static PENDING_FRONTEND_CALLS: OnceLock<Mutex<HashMap<String, mpsc::Sender<(String, bool)>>>> =
    OnceLock::new();
static MCP_CLIENT_POOL: OnceLock<McpClientPool> = OnceLock::new();
static MCP_CLIENT_INFLIGHT: OnceLock<Mutex<McpClientInflightRegistry>> = OnceLock::new();
static KEY_SEQ: AtomicU64 = AtomicU64::new(1);
static CALL_SEQ: AtomicU64 = AtomicU64::new(1);
static WORKER_SEQ: AtomicU64 = AtomicU64::new(1);
static RPC_ID_SEQ: AtomicU64 = AtomicU64::new(1);
static MCP_CLIENT_GEN: AtomicU64 = AtomicU64::new(1);
const FRONTEND_TOOL_TIMEOUT: Duration = Duration::from_secs(8);
const MAX_PENDING_FRONTEND_CALLS: usize = 32;

fn server_lifecycle_lock() -> &'static Mutex<()> {
    SERVER_LIFECYCLE_LOCK.get_or_init(|| Mutex::new(()))
}

fn mcp_client_pool() -> &'static McpClientPool {
    MCP_CLIENT_POOL.get_or_init(McpClientPool::new)
}

fn mcp_client_inflight() -> &'static Mutex<McpClientInflightRegistry> {
    MCP_CLIENT_INFLIGHT.get_or_init(|| Mutex::new(McpClientInflightRegistry::default()))
}

fn drain_pending_frontend_calls() -> usize {
    let drained: Vec<mpsc::Sender<(String, bool)>> = {
        let mut pending = pending_frontend_calls()
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        pending.drain().map(|(_, tx)| tx).collect()
    };
    let count = drained.len();
    drop(drained);
    count
}

fn pending_frontend_calls() -> &'static Mutex<HashMap<String, mpsc::Sender<(String, bool)>>> {
    PENDING_FRONTEND_CALLS.get_or_init(|| Mutex::new(HashMap::new()))
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerStatus {
    pub running: bool,
    pub url: String,
    pub port: u16,
    pub tool_count: usize,
    pub auth_header_preview: String,
}

#[derive(Clone)]
enum McpBackend {
    App(tauri::AppHandle),
    #[cfg(test)]
    Direct {
        store: Arc<crate::assistant_sessions::AssistantSessionStore>,
        default_scope: Option<String>,
    },
    #[cfg(test)]
    DirectBridged {
        store: Arc<crate::assistant_sessions::AssistantSessionStore>,
        default_scope: Option<String>,
        dispatcher:
            Arc<dyn Fn(&str, &serde_json::Value) -> Result<(String, bool), String> + Send + Sync>,
    },
}

impl McpBackend {
    fn supports_frontend_bridge(&self) -> bool {
        match self {
            McpBackend::App(_) => true,
            #[cfg(test)]
            McpBackend::Direct { .. } => false,
            #[cfg(test)]
            McpBackend::DirectBridged { .. } => true,
        }
    }

    fn active_scope(&self) -> Option<String> {
        match self {
            McpBackend::App(app) => crate::active_account_scope(app),
            #[cfg(test)]
            McpBackend::Direct { default_scope, .. }
            | McpBackend::DirectBridged { default_scope, .. } => default_scope.clone(),
        }
    }

    fn with_session_store<T>(
        &self,
        f: impl FnOnce(&crate::assistant_sessions::AssistantSessionStore) -> Result<T, String>,
    ) -> Result<T, String> {
        match self {
            McpBackend::App(app) => {
                let store = app.state::<crate::assistant_sessions::AssistantSessionStore>();
                f(store.inner())
            }
            #[cfg(test)]
            McpBackend::Direct { store, .. } | McpBackend::DirectBridged { store, .. } => {
                f(store.as_ref())
            }
        }
    }
}

type WorkerHandles = Arc<Mutex<Vec<(u64, std::thread::JoinHandle<()>)>>>;

struct McpServerHandle {
    port: u16,
    url: String,
    auth_key: String,
    has_frontend_bridge: bool,
    shutdown_flag: Arc<AtomicBool>,
    workers: WorkerHandles,
    join_handle: Option<std::thread::JoinHandle<()>>,
}

struct ActiveConnGuard(Arc<AtomicUsize>);

impl Drop for ActiveConnGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}

fn prune_finished_workers(workers: &Mutex<Vec<(u64, std::thread::JoinHandle<()>)>>) {
    let finished: Vec<std::thread::JoinHandle<()>> = {
        let mut guard = workers.lock().unwrap_or_else(|p| p.into_inner());
        let mut done = Vec::new();
        let mut i = 0;
        while i < guard.len() {
            if guard[i].1.is_finished() {
                done.push(guard.swap_remove(i).1);
            } else {
                i += 1;
            }
        }
        done
    };
    for handle in finished {
        let _ = handle.join();
    }
}

fn server_state() -> &'static Mutex<Option<McpServerHandle>> {
    SERVER_STATE.get_or_init(|| Mutex::new(None))
}

fn synced_manifest_state() -> &'static Mutex<Vec<serde_json::Value>> {
    SYNCED_MANIFEST.get_or_init(|| Mutex::new(Vec::new()))
}

fn generate_bearer_key() -> String {
    #[cfg(windows)]
    {
        #[link(name = "bcrypt")]
        extern "system" {
            fn BCryptGenRandom(
                alg: *mut std::ffi::c_void,
                buf: *mut u8,
                len: u32,
                flags: u32,
            ) -> i32;
        }
        let mut bytes = [0u8; 32];
        let status = unsafe { BCryptGenRandom(std::ptr::null_mut(), bytes.as_mut_ptr(), 32, 0x2) };
        if status >= 0 {
            return bytes.iter().map(|b| format!("{b:02x}")).collect();
        }
    }
    let seed = format!(
        "tennoledger-mcp:{}:{}:{:?}",
        std::process::id(),
        KEY_SEQ.fetch_add(1, Ordering::Relaxed),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
    );
    format!("{:x}", Sha256::digest(seed.as_bytes()))
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn mask_auth_header_preview(auth_key: &str) -> String {
    if auth_key.len() < 12 {
        return "Bearer ***".to_string();
    }
    format!(
        "Bearer {}...{}",
        &auth_key[..6],
        &auth_key[auth_key.len() - 4..]
    )
}

fn server_url_for_port(port: u16) -> String {
    format!("http://127.0.0.1:{port}{MCP_ENDPOINT_PATH}")
}

fn builtin_mcp_tools() -> Vec<serde_json::Value> {
    let ro_annotations = serde_json::json!({
        "readOnlyHint": true,
        "destructiveHint": false,
        "idempotentHint": true,
        "openWorldHint": false
    });
    vec![
        serde_json::json!({
            "name": "ordis_search_memories",
            "description": "Search Ordis long-term semantic memories using hybrid lexical and vector retrieval.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Search query text" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 50 },
                    "includeExpired": { "type": "boolean" }
                },
                "required": ["query"]
            },
            "annotations": ro_annotations
        }),
        serde_json::json!({
            "name": "ordis_search_past_sessions",
            "description": "Search past Ordis chat sessions by keyword or topic using hybrid retrieval.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Search query text" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 50 }
                },
                "required": ["query"]
            },
            "annotations": ro_annotations
        }),
        serde_json::json!({
            "name": "ordis_list_episodes",
            "description": "List or search recent Ordis episodic timeline events.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string" },
                    "kind": { "type": "string" },
                    "sinceMs": { "type": "integer" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 100 }
                }
            },
            "annotations": ro_annotations
        }),
        serde_json::json!({
            "name": "ordis_list_goals",
            "description": "List Ordis tracked player goals.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "status": {
                        "type": "string",
                        "enum": ["all", "active", "paused", "completed", "archived"]
                    },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 60 }
                }
            },
            "annotations": ro_annotations
        }),
        serde_json::json!({
            "name": "ordis_get_emotion_state",
            "description": "Get Ordis current emotional state, mood, affinity, and streak stats.",
            "inputSchema": {
                "type": "object",
                "properties": {}
            },
            "annotations": ro_annotations
        }),
        serde_json::json!({
            "name": "ordis_get_interruptibility",
            "description": "Get current desktop interruptibility snapshot including Warframe fullscreen and foreground status.",
            "inputSchema": {
                "type": "object",
                "properties": {}
            },
            "annotations": ro_annotations
        }),
    ]
}

fn valid_tool_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn is_executable_builtin_tool(name: &str) -> bool {
    matches!(
        name,
        "ordis_search_memories"
            | "ordis_search_past_sessions"
            | "ordis_list_episodes"
            | "ordis_list_goals"
            | "ordis_get_emotion_state"
            | "ordis_get_interruptibility"
    )
}

fn filter_readonly_manifest(manifest: Vec<serde_json::Value>) -> Vec<serde_json::Value> {
    let mut seen = HashSet::new();
    let mut filtered = Vec::new();

    for entry in manifest {
        if filtered.len() >= MAX_MANIFEST_TOOLS {
            break;
        }
        let Some(obj) = entry.as_object() else {
            continue;
        };
        let Some(name) = obj
            .get("name")
            .and_then(serde_json::Value::as_str)
            .map(str::trim)
            .filter(|n| valid_tool_name(n))
        else {
            continue;
        };
        let Some(ann) = obj.get("annotations").and_then(serde_json::Value::as_object) else {
            continue;
        };
        let is_read_only = ann
            .get("readOnlyHint")
            .and_then(serde_json::Value::as_bool)
            == Some(true);
        let is_destructive = ann
            .get("destructiveHint")
            .and_then(serde_json::Value::as_bool)
            == Some(true);
        if !is_read_only || is_destructive {
            continue;
        }
        if !seen.insert(name.to_string()) {
            continue;
        }
        let description = obj
            .get("description")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .trim()
            .chars()
            .take(512)
            .collect::<String>();
        let input_schema = obj
            .get("inputSchema")
            .filter(|v| v.is_object())
            .cloned()
            .unwrap_or_else(|| serde_json::json!({ "type": "object", "properties": {} }));
        let idempotent = ann
            .get("idempotentHint")
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(true);
        let open_world = ann
            .get("openWorldHint")
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(false);

        filtered.push(serde_json::json!({
            "name": name,
            "description": description,
            "inputSchema": input_schema,
            "annotations": {
                "readOnlyHint": true,
                "destructiveHint": false,
                "idempotentHint": idempotent,
                "openWorldHint": open_world
            }
        }));
    }

    filtered
}

fn merged_exposed_tools(include_synced: bool) -> Vec<serde_json::Value> {
    let mut out = builtin_mcp_tools();
    if !include_synced {
        return out;
    }
    let mut seen: HashSet<String> = out
        .iter()
        .filter_map(|t| t.get("name").and_then(serde_json::Value::as_str).map(str::to_string))
        .collect();
    let synced = synced_manifest_state()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .clone();
    for item in synced {
        if out.len() >= MAX_MANIFEST_TOOLS {
            break;
        }
        let Some(name) = item.get("name").and_then(serde_json::Value::as_str) else {
            continue;
        };
        if seen.insert(name.to_string()) {
            out.push(item);
        }
    }
    out
}

fn is_synced_readonly_tool(tool_name: &str) -> bool {
    if is_executable_builtin_tool(tool_name) {
        return false;
    }
    let guard = synced_manifest_state()
        .lock()
        .unwrap_or_else(|p| p.into_inner());
    guard.iter().any(|entry| {
        entry.get("name").and_then(serde_json::Value::as_str) == Some(tool_name)
    })
}

fn update_synced_manifest(manifest: Vec<serde_json::Value>) -> usize {
    let filtered = filter_readonly_manifest(manifest);
    let mut guard = synced_manifest_state()
        .lock()
        .unwrap_or_else(|p| p.into_inner());
    *guard = filtered;
    drop(guard);
    merged_exposed_tools(true).len()
}

fn current_tool_count(include_synced: bool) -> usize {
    merged_exposed_tools(include_synced).len()
}

fn register_pending_frontend_call(
    req_id: String,
    tx: mpsc::Sender<(String, bool)>,
    shutdown_flag: &AtomicBool,
) -> Result<(), String> {
    let mut pending = pending_frontend_calls()
        .lock()
        .unwrap_or_else(|p| p.into_inner());
    if shutdown_flag.load(Ordering::Acquire) {
        return Err("Local MCP server stopped".into());
    }
    if pending.len() >= MAX_PENDING_FRONTEND_CALLS {
        return Err("Too many concurrent MCP frontend tool calls".into());
    }
    pending.insert(req_id, tx);
    Ok(())
}

fn execute_synced_frontend_tool(
    backend: &McpBackend,
    tool_name: &str,
    args: &serde_json::Value,
    shutdown_flag: &AtomicBool,
) -> Option<Result<(String, bool), String>> {
    if !backend.supports_frontend_bridge() || !is_synced_readonly_tool(tool_name) {
        return None;
    }
    match backend {
        McpBackend::App(app) => {
            let seq = CALL_SEQ.fetch_add(1, Ordering::Relaxed);
            let req_id = format!("mcp-fe-{}-{}", std::process::id(), seq);
            let (tx, rx) = mpsc::channel::<(String, bool)>();
            if let Err(err) = register_pending_frontend_call(req_id.clone(), tx, shutdown_flag) {
                return Some(Err(err));
            }
            struct PendingCallGuard(String);
            impl Drop for PendingCallGuard {
                fn drop(&mut self) {
                    let mut pending = pending_frontend_calls()
                        .lock()
                        .unwrap_or_else(|p| p.into_inner());
                    pending.remove(&self.0);
                }
            }
            let _guard = PendingCallGuard(req_id.clone());

            let emit_payload = serde_json::json!({
                "requestId": req_id,
                "toolName": tool_name,
                "arguments": args,
            });
            let emitted = app
                .emit_to("main", "mcp-invoke-frontend-tool", &emit_payload)
                .is_ok()
                || app.emit("mcp-invoke-frontend-tool", &emit_payload).is_ok();
            if !emitted {
                return Some(Err("Frontend workspace bridge unavailable".into()));
            }
            match rx.recv_timeout(FRONTEND_TOOL_TIMEOUT) {
                Ok((content_json, is_error)) => Some(Ok((content_json, is_error))),
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    Some(Err("Local MCP server stopped".into()))
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    Some(Err("Frontend tool execution timed out".into()))
                }
            }
        }
        #[cfg(test)]
        McpBackend::Direct { .. } => None,
        #[cfg(test)]
        McpBackend::DirectBridged { dispatcher, .. } => Some(dispatcher(tool_name, args)),
    }
}

fn execute_builtin_tool(
    backend: &McpBackend,
    tool_name: &str,
    args: &serde_json::Value,
) -> Option<Result<serde_json::Value, String>> {
    let arg_obj = args.as_object();
    let arg_str = |key: &str| -> Option<&str> {
        arg_obj
            .and_then(|o| o.get(key))
            .and_then(serde_json::Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
    };
    let arg_u32 = |key: &str, default: u32, max: u32| -> u32 {
        arg_obj
            .and_then(|o| o.get(key))
            .and_then(serde_json::Value::as_u64)
            .map(|n| u32::try_from(n).unwrap_or(u32::MAX).clamp(1, max))
            .unwrap_or(default)
    };
    let arg_bool = |key: &str, default: bool| -> bool {
        arg_obj
            .and_then(|o| o.get(key))
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(default)
    };
    let arg_i64 = |key: &str| -> Option<i64> {
        arg_obj
            .and_then(|o| o.get(key))
            .and_then(serde_json::Value::as_i64)
    };

    match tool_name {
        "ordis_search_memories" => {
            let query = arg_str("query").unwrap_or("");
            let limit = arg_u32("limit", 12, 50);
            let include_expired = arg_bool("includeExpired", false);
            let scope = backend.active_scope();
            Some(backend.with_session_store(|store| {
                let hits = store.memory_search_hybrid(
                    scope.as_deref(),
                    query,
                    None,
                    None,
                    limit,
                    include_expired,
                    false,
                )?;
                Ok(serde_json::json!({
                    "scope": scope.unwrap_or_else(|| "default".to_string()),
                    "count": hits.len(),
                    "hits": hits
                }))
            }))
        }
        "ordis_search_past_sessions" => {
            let query = arg_str("query").unwrap_or("");
            let limit = arg_u32("limit", 10, 50);
            let scope = backend.active_scope();
            Some(backend.with_session_store(|store| {
                let hits = store.session_search_hybrid(
                    scope.as_deref(),
                    query,
                    None,
                    None,
                    limit,
                )?;
                Ok(serde_json::json!({
                    "scope": scope.unwrap_or_else(|| "default".to_string()),
                    "count": hits.len(),
                    "hits": hits
                }))
            }))
        }
        "ordis_list_episodes" => {
            let query = arg_str("query");
            let kind = arg_str("kind");
            let since_ms = arg_i64("sinceMs");
            let limit = arg_u32("limit", 20, 100);
            let scope = backend.active_scope();
            Some(backend.with_session_store(|store| {
                if let Some(q) = query {
                    let hits = store.episode_search(scope.as_deref(), q, limit)?;
                    Ok(serde_json::json!({
                        "scope": scope.unwrap_or_else(|| "default".to_string()),
                        "count": hits.len(),
                        "hits": hits
                    }))
                } else {
                    let episodes = store.episode_list(scope.as_deref(), limit, since_ms, kind)?;
                    Ok(serde_json::json!({
                        "scope": scope.unwrap_or_else(|| "default".to_string()),
                        "count": episodes.len(),
                        "episodes": episodes
                    }))
                }
            }))
        }
        "ordis_list_goals" => {
            let status = arg_str("status");
            let limit = arg_u32("limit", 20, 60);
            let scope = backend.active_scope();
            Some(backend.with_session_store(|store| {
                let goals = store.goal_list(scope.as_deref(), status, limit)?;
                Ok(serde_json::json!({
                    "scope": scope.unwrap_or_else(|| "default".to_string()),
                    "count": goals.len(),
                    "goals": goals
                }))
            }))
        }
        "ordis_get_emotion_state" => {
            let scope = backend.active_scope();
            Some(backend.with_session_store(|store| {
                let state = store.emotion_get(scope.as_deref())?;
                Ok(serde_json::json!({
                    "scope": scope.unwrap_or_else(|| "default".to_string()),
                    "state": state
                }))
            }))
        }
        "ordis_get_interruptibility" => {
            let snapshot = crate::world_notify::desktop_interruptibility_snapshot();
            Some(serde_json::to_value(snapshot).map_err(|e| e.to_string()))
        }
        _ => None,
    }
}

fn jsonrpc_ok(id: serde_json::Value, result: serde_json::Value) -> serde_json::Value {
    serde_json::json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": result
    })
}

fn jsonrpc_error(id: serde_json::Value, code: i64, message: &str) -> serde_json::Value {
    serde_json::json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": {
            "code": code,
            "message": message
        }
    })
}

#[cfg(test)]
fn handle_jsonrpc_body(backend: &McpBackend, body: &[u8]) -> serde_json::Value {
    let never_shutdown = AtomicBool::new(false);
    handle_jsonrpc_body_with_shutdown(backend, body, &never_shutdown)
}

fn handle_jsonrpc_body_with_shutdown(
    backend: &McpBackend,
    body: &[u8],
    shutdown_flag: &AtomicBool,
) -> serde_json::Value {
    let parsed: serde_json::Value = match serde_json::from_slice(body) {
        Ok(v) => v,
        Err(_) => return jsonrpc_error(serde_json::Value::Null, -32700, "Parse error"),
    };
    let Some(obj) = parsed.as_object() else {
        return jsonrpc_error(serde_json::Value::Null, -32600, "Invalid Request");
    };
    let id = obj.get("id").cloned().unwrap_or(serde_json::Value::Null);
    if obj.get("jsonrpc").and_then(serde_json::Value::as_str) != Some("2.0") {
        return jsonrpc_error(id, -32600, "Invalid Request: jsonrpc must be 2.0");
    }
    let Some(method) = obj.get("method").and_then(serde_json::Value::as_str) else {
        return jsonrpc_error(id, -32600, "Invalid Request: missing method");
    };

    match method {
        "initialize" => jsonrpc_ok(
            id,
            serde_json::json!({
                "protocolVersion": MCP_PROTOCOL_VERSION,
                "serverInfo": {
                    "name": MCP_SERVER_NAME,
                    "version": env!("CARGO_PKG_VERSION")
                },
                "capabilities": {
                    "tools": {
                        "listChanged": false
                    }
                }
            }),
        ),
        "notifications/initialized" | "ping" => jsonrpc_ok(id, serde_json::json!({})),
        "tools/list" => jsonrpc_ok(
            id,
            serde_json::json!({
                "tools": merged_exposed_tools(backend.supports_frontend_bridge())
            }),
        ),
        "tools/call" => {
            let params = obj.get("params").and_then(serde_json::Value::as_object);
            let Some(tool_name) = params
                .and_then(|p| p.get("name"))
                .and_then(serde_json::Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return jsonrpc_error(id, -32602, "Invalid params: missing tool name");
            };
            let arguments = params
                .and_then(|p| p.get("arguments"))
                .cloned()
                .unwrap_or_else(|| serde_json::json!({}));

            match execute_builtin_tool(backend, tool_name, &arguments) {
                Some(Ok(payload)) => {
                    let text = serde_json::to_string(&payload).unwrap_or_else(|_| "{}".to_string());
                    jsonrpc_ok(
                        id,
                        serde_json::json!({
                            "content": [{ "type": "text", "text": text }],
                            "isError": false
                        }),
                    )
                }
                Some(Err(err_text)) => jsonrpc_ok(
                    id,
                    serde_json::json!({
                        "content": [{ "type": "text", "text": err_text }],
                        "isError": true
                    }),
                ),
                None => match execute_synced_frontend_tool(backend, tool_name, &arguments, shutdown_flag) {
                    Some(Ok((content_text, is_error))) => jsonrpc_ok(
                        id,
                        serde_json::json!({
                            "content": [{ "type": "text", "text": content_text }],
                            "isError": is_error
                        }),
                    ),
                    Some(Err(err_text)) => jsonrpc_ok(
                        id,
                        serde_json::json!({
                            "content": [{ "type": "text", "text": err_text }],
                            "isError": true
                        }),
                    ),
                    None => jsonrpc_error(
                        id,
                        -32601,
                        "Tool not found or not permitted in read-only MCP server",
                    ),
                },
            }
        }
        _ => jsonrpc_error(id, -32601, "Method not found"),
    }
}

fn send_http_response(
    stream: &mut TcpStream,
    status_line: &str,
    extra_headers: &[(&str, &str)],
    body: &[u8],
) {
    let mut header = format!(
        "HTTP/1.1 {status_line}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n",
        body.len()
    );
    for (k, v) in extra_headers {
        header.push_str(&format!("{k}: {v}\r\n"));
    }
    header.push_str("\r\n");
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(body);
    let _ = stream.flush();
    let _ = stream.shutdown(std::net::Shutdown::Write);
}

fn write_http_response(
    stream: &mut TcpStream,
    status_line: &str,
    extra_headers: &[(&str, &str)],
    body: &[u8],
) {
    send_http_response(stream, status_line, extra_headers, body);
    let deadline = Instant::now() + RESPONSE_DRAIN_WINDOW;
    let mut drain_buf = [0u8; 4096];
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() || stream.set_read_timeout(Some(remaining)).is_err() {
            break;
        }
        match stream.read(&mut drain_buf) {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
enum ReadError {
    TooLarge,
    Malformed,
    TimedOut,
    Shutdown,
}

struct DeadlineStream {
    stream: TcpStream,
    deadline: Instant,
    shutdown: Arc<AtomicBool>,
}

impl DeadlineStream {
    fn new(stream: TcpStream, deadline: Instant, shutdown: Arc<AtomicBool>) -> Self {
        Self {
            stream,
            deadline,
            shutdown,
        }
    }

    fn set_deadline(&mut self, deadline: Instant) {
        self.deadline = deadline;
    }
}

impl Read for DeadlineStream {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        loop {
            if self.shutdown.load(Ordering::Acquire) {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::ConnectionAborted,
                    "mcp server shutdown",
                ));
            }
            let remaining = self.deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::TimedOut,
                    "mcp request deadline exceeded",
                ));
            }
            let slice = remaining.min(Duration::from_millis(200));
            self.stream.set_read_timeout(Some(slice))?;
            match self.stream.read(buf) {
                Err(e)
                    if matches!(
                        e.kind(),
                        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                    ) =>
                {
                    if self.shutdown.load(Ordering::Acquire) {
                        return Err(std::io::Error::new(
                            std::io::ErrorKind::ConnectionAborted,
                            "mcp server shutdown",
                        ));
                    }
                    if Instant::now() >= self.deadline {
                        return Err(std::io::Error::new(
                            std::io::ErrorKind::TimedOut,
                            "mcp request deadline exceeded",
                        ));
                    }
                }
                other => return other,
            }
        }
    }
}

fn map_io_read_error(err: std::io::Error) -> ReadError {
    match err.kind() {
        std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock => ReadError::TimedOut,
        std::io::ErrorKind::ConnectionAborted => ReadError::Shutdown,
        _ => ReadError::Malformed,
    }
}

/// Reads one `\n`-terminated line of at most `limit` bytes; `Ok(None)` on clean EOF.
fn read_bounded_line<R: BufRead>(reader: &mut R, limit: usize) -> Result<Option<String>, ReadError> {
    let mut buf = Vec::new();
    let n = reader
        .by_ref()
        .take(limit as u64 + 1)
        .read_until(b'\n', &mut buf)
        .map_err(map_io_read_error)?;
    if n == 0 {
        return Ok(None);
    }
    if n > limit {
        return Err(ReadError::TooLarge);
    }
    if buf.last() != Some(&b'\n') {
        return Err(ReadError::Malformed);
    }
    String::from_utf8(buf).map(Some).map_err(|_| ReadError::Malformed)
}

fn read_chunked_body<R: BufRead>(reader: &mut R, max_bytes: usize) -> Result<Vec<u8>, ReadError> {
    let mut out = Vec::new();
    loop {
        let line = match read_bounded_line(reader, MAX_CHUNK_LINE_BYTES) {
            Ok(Some(line)) => line,
            Ok(None) => return Err(ReadError::Malformed),
            Err(ReadError::TimedOut) => return Err(ReadError::TimedOut),
            Err(ReadError::Shutdown) => return Err(ReadError::Shutdown),
            Err(_) => return Err(ReadError::Malformed),
        };
        let size_token = line.split(';').next().unwrap_or("").trim();
        if size_token.is_empty() || !size_token.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(ReadError::Malformed);
        }
        let chunk_size =
            usize::from_str_radix(size_token, 16).map_err(|_| ReadError::Malformed)?;
        if chunk_size == 0 {
            break;
        }
        if out.len().saturating_add(chunk_size) > max_bytes {
            return Err(ReadError::TooLarge);
        }
        let start = out.len();
        out.resize(start + chunk_size, 0);
        reader
            .read_exact(&mut out[start..])
            .map_err(map_io_read_error)?;
        let mut crlf = [0u8; 2];
        reader
            .read_exact(&mut crlf)
            .map_err(map_io_read_error)?;
        if &crlf != b"\r\n" {
            return Err(ReadError::Malformed);
        }
    }
    Ok(out)
}

fn handle_http_connection_with_timeout(
    mut stream: TcpStream,
    expected_auth_key: &str,
    backend: &McpBackend,
    shutdown_flag: Arc<AtomicBool>,
    mut pre_auth_guard: Option<ActiveConnGuard>,
    io_timeout: Duration,
) {
    let request_started = Instant::now();
    let pre_auth_deadline = request_started + PRE_AUTH_IO_TIMEOUT.min(io_timeout);
    let total_read_deadline = request_started + io_timeout;
    let _ = stream.set_write_timeout(Some(io_timeout));

    let Ok(read_stream) = stream.try_clone() else {
        return;
    };
    let mut reader = BufReader::new(DeadlineStream::new(
        read_stream,
        pre_auth_deadline,
        Arc::clone(&shutdown_flag),
    ));

    let request_line = match read_bounded_line(&mut reader, MAX_HTTP_REQUEST_LINE_BYTES) {
        Ok(Some(line)) => line,
        Ok(None) | Err(ReadError::Shutdown) => return,
        Err(ReadError::TimedOut) => {
            let _ = stream.set_write_timeout(Some(REJECT_WRITE_TIMEOUT));
            send_http_response(
                &mut stream,
                "408 Request Timeout",
                &[],
                br#"{"error":"Request Timeout"}"#,
            );
            return;
        }
        Err(ReadError::TooLarge) => {
            write_http_response(&mut stream, "414 URI Too Long", &[], br#"{"error":"URI too long"}"#);
            return;
        }
        Err(ReadError::Malformed) => {
            write_http_response(&mut stream, "400 Bad Request", &[], br#"{"error":"Bad Request"}"#);
            return;
        }
    };

    let parts: Vec<&str> = request_line.split_whitespace().collect();
    if parts.len() < 2 {
        write_http_response(&mut stream, "400 Bad Request", &[], br#"{"error":"Bad Request"}"#);
        return;
    }
    let method = parts[0];
    let raw_target = parts[1];
    let path = raw_target.split('?').next().unwrap_or(raw_target);

    let mut header_bytes = request_line.len();
    let mut authorization: Option<String> = None;
    let mut content_length: Option<usize> = None;
    let mut is_chunked = false;
    let mut expect_continue = false;

    loop {
        if Instant::now() >= pre_auth_deadline {
            let _ = stream.set_write_timeout(Some(REJECT_WRITE_TIMEOUT));
            send_http_response(
                &mut stream,
                "408 Request Timeout",
                &[],
                br#"{"error":"Request Timeout"}"#,
            );
            return;
        }
        let remaining = MAX_HTTP_HEADER_BYTES.saturating_sub(header_bytes);
        let line = match read_bounded_line(&mut reader, remaining) {
            Ok(Some(line)) => line,
            Ok(None) => break,
            Err(ReadError::Shutdown) => return,
            Err(ReadError::TimedOut) => {
                let _ = stream.set_write_timeout(Some(REJECT_WRITE_TIMEOUT));
                send_http_response(
                    &mut stream,
                    "408 Request Timeout",
                    &[],
                    br#"{"error":"Request Timeout"}"#,
                );
                return;
            }
            Err(ReadError::TooLarge) => {
                write_http_response(
                    &mut stream,
                    "431 Request Header Fields Too Large",
                    &[],
                    br#"{"error":"Headers too large"}"#,
                );
                return;
            }
            Err(ReadError::Malformed) => {
                write_http_response(&mut stream, "400 Bad Request", &[], br#"{"error":"Bad Request"}"#);
                return;
            }
        };
        header_bytes += line.len();
        if line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((name, val)) = line.split_once(':') {
            let name_lower = name.trim().to_ascii_lowercase();
            let val_trimmed = val.trim();
            match name_lower.as_str() {
                "authorization" => authorization = Some(val_trimmed.to_string()),
                "content-length" => {
                    if let Ok(len) = val_trimmed.parse::<usize>() {
                        content_length = Some(len);
                    } else {
                        write_http_response(
                            &mut stream,
                            "400 Bad Request",
                            &[],
                            br#"{"error":"Invalid Content-Length"}"#,
                        );
                        return;
                    }
                }
                "transfer-encoding" => {
                    if val_trimmed.to_ascii_lowercase().contains("chunked") {
                        is_chunked = true;
                    }
                }
                "expect" => {
                    if val_trimmed.eq_ignore_ascii_case("100-continue") {
                        expect_continue = true;
                    }
                }
                _ => {}
            }
        }
    }

    if path != MCP_ENDPOINT_PATH {
        let _ = stream.set_write_timeout(Some(REJECT_WRITE_TIMEOUT));
        send_http_response(&mut stream, "404 Not Found", &[], br#"{"error":"Not Found"}"#);
        return;
    }

    if method != "POST" {
        let _ = stream.set_write_timeout(Some(REJECT_WRITE_TIMEOUT));
        send_http_response(
            &mut stream,
            "405 Method Not Allowed",
            &[("Allow", "POST")],
            br#"{"error":"Method Not Allowed"}"#,
        );
        return;
    }

    let authorized = authorization
        .as_deref()
        .and_then(|raw| raw.strip_prefix("Bearer "))
        .map(str::trim)
        .is_some_and(|presented| constant_time_eq(presented.as_bytes(), expected_auth_key.as_bytes()));
    if !authorized {
        let _ = stream.set_write_timeout(Some(REJECT_WRITE_TIMEOUT));
        send_http_response(
            &mut stream,
            "401 Unauthorized",
            &[("WWW-Authenticate", "Bearer")],
            br#"{"error":"Unauthorized"}"#,
        );
        return;
    }

    // Release pre-auth slot immediately after Bearer authentication succeeds.
    drop(pre_auth_guard.take());
    reader.get_mut().set_deadline(total_read_deadline);

    if let Some(len) = content_length {
        if len > MAX_HTTP_BODY_BYTES {
            write_http_response(
                &mut stream,
                "413 Payload Too Large",
                &[],
                br#"{"error":"Payload Too Large"}"#,
            );
            return;
        }
    }

    if expect_continue {
        let _ = stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n");
        let _ = stream.flush();
    }

    let body = if is_chunked {
        match read_chunked_body(&mut reader, MAX_HTTP_BODY_BYTES) {
            Ok(bytes) => bytes,
            Err(ReadError::Shutdown) => return,
            Err(ReadError::TimedOut) => {
                let _ = stream.set_write_timeout(Some(REJECT_WRITE_TIMEOUT));
                send_http_response(
                    &mut stream,
                    "408 Request Timeout",
                    &[],
                    br#"{"error":"Request Timeout"}"#,
                );
                return;
            }
            Err(ReadError::TooLarge) => {
                write_http_response(
                    &mut stream,
                    "413 Payload Too Large",
                    &[],
                    br#"{"error":"Payload Too Large"}"#,
                );
                return;
            }
            Err(ReadError::Malformed) => {
                write_http_response(
                    &mut stream,
                    "400 Bad Request",
                    &[],
                    br#"{"error":"Malformed chunked body"}"#,
                );
                return;
            }
        }
    } else if let Some(len) = content_length {
        let mut buf = vec![0u8; len];
        if let Err(err) = reader.read_exact(&mut buf) {
            match map_io_read_error(err) {
                ReadError::Shutdown => return,
                ReadError::TimedOut => {
                    let _ = stream.set_write_timeout(Some(REJECT_WRITE_TIMEOUT));
                    send_http_response(
                        &mut stream,
                        "408 Request Timeout",
                        &[],
                        br#"{"error":"Request Timeout"}"#,
                    );
                    return;
                }
                _ => {
                    write_http_response(
                        &mut stream,
                        "400 Bad Request",
                        &[],
                        br#"{"error":"Incomplete request body"}"#,
                    );
                    return;
                }
            }
        }
        buf
    } else {
        Vec::new()
    };

    if shutdown_flag.load(Ordering::Acquire) {
        return;
    }

    let response_json = handle_jsonrpc_body_with_shutdown(backend, &body, &shutdown_flag);
    let response_bytes = serde_json::to_vec(&response_json)
        .unwrap_or_else(|_| br#"{"jsonrpc":"2.0","id":null,"error":{"code":-32603,"message":"Internal error"}}"#.to_vec());
    write_http_response(&mut stream, "200 OK", &[], &response_bytes);
}

fn start_server_with_backend(
    port: Option<u16>,
    manifest: Option<Vec<serde_json::Value>>,
    backend: McpBackend,
) -> Result<McpServerStatus, String> {
    start_server_with_backend_and_timeout(port, manifest, backend, HTTP_IO_TIMEOUT)
}

fn start_server_with_backend_and_timeout(
    port: Option<u16>,
    manifest: Option<Vec<serde_json::Value>>,
    backend: McpBackend,
    io_timeout: Duration,
) -> Result<McpServerStatus, String> {
    let _lifecycle_guard = server_lifecycle_lock()
        .lock()
        .unwrap_or_else(|p| p.into_inner());

    if let Some(entries) = manifest {
        update_synced_manifest(entries);
    }

    let has_frontend_bridge = backend.supports_frontend_bridge();
    let requested_port = port.unwrap_or(DEFAULT_MCP_PORT);
    {
        let guard = server_state().lock().unwrap_or_else(|p| p.into_inner());
        if let Some(ref existing) = *guard {
            if port.is_none() || (requested_port != 0 && existing.port == requested_port) {
                return Ok(McpServerStatus {
                    running: true,
                    url: existing.url.clone(),
                    port: existing.port,
                    tool_count: current_tool_count(existing.has_frontend_bridge),
                    auth_header_preview: mask_auth_header_preview(&existing.auth_key),
                });
            }
        }
    }

    let bind_addr = SocketAddr::from(([127, 0, 0, 1], requested_port));
    let listener = TcpListener::bind(bind_addr)
        .map_err(|e| crate::i18n_error::with_detail("MCP_SERVER_BIND_FAILED", e))?;
    let actual_port = listener
        .local_addr()
        .map_err(|e| crate::i18n_error::with_detail("MCP_SERVER_BIND_FAILED", e))?
        .port();
    let url = server_url_for_port(actual_port);
    let auth_key = generate_bearer_key();
    let shutdown_flag = Arc::new(AtomicBool::new(false));
    let active_conns = Arc::new(AtomicUsize::new(0));
    let pre_auth_conns = Arc::new(AtomicUsize::new(0));
    let workers: WorkerHandles = Arc::new(Mutex::new(Vec::new()));

    let thread_shutdown = Arc::clone(&shutdown_flag);
    let thread_key = auth_key.clone();
    let thread_active = Arc::clone(&active_conns);
    let thread_pre_auth = Arc::clone(&pre_auth_conns);
    let thread_workers = Arc::clone(&workers);

    let join_handle = std::thread::Builder::new()
        .name("tennoledger-mcp-server".into())
        .spawn(move || {
            for incoming in listener.incoming() {
                if thread_shutdown.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(stream) = incoming else {
                    if thread_shutdown.load(Ordering::SeqCst) {
                        break;
                    }
                    continue;
                };
                if thread_shutdown.load(Ordering::SeqCst) {
                    break;
                }
                prune_finished_workers(&thread_workers);
                let prev_active = thread_active.fetch_add(1, Ordering::AcqRel);
                if prev_active >= MAX_ACTIVE_CONNECTIONS {
                    thread_active.fetch_sub(1, Ordering::AcqRel);
                    let mut s = stream;
                    let _ = s.set_write_timeout(Some(REJECT_WRITE_TIMEOUT));
                    send_http_response(
                        &mut s,
                        "503 Service Unavailable",
                        &[],
                        br#"{"error":"Too many concurrent MCP connections"}"#,
                    );
                    continue;
                }
                let prev_pre_auth = thread_pre_auth.fetch_add(1, Ordering::AcqRel);
                if prev_pre_auth >= MAX_PRE_AUTH_CONNECTIONS {
                    thread_pre_auth.fetch_sub(1, Ordering::AcqRel);
                    thread_active.fetch_sub(1, Ordering::AcqRel);
                    let mut s = stream;
                    let _ = s.set_write_timeout(Some(REJECT_WRITE_TIMEOUT));
                    send_http_response(
                        &mut s,
                        "503 Service Unavailable",
                        &[],
                        br#"{"error":"Too many unauthenticated MCP connections"}"#,
                    );
                    continue;
                }
                let conn_guard = ActiveConnGuard(Arc::clone(&thread_active));
                let pre_auth_guard = ActiveConnGuard(Arc::clone(&thread_pre_auth));
                let conn_key = thread_key.clone();
                let conn_backend = backend.clone();
                let conn_shutdown = Arc::clone(&thread_shutdown);
                let worker_id = WORKER_SEQ.fetch_add(1, Ordering::Relaxed);
                match std::thread::Builder::new()
                    .name("tennoledger-mcp-conn".into())
                    .spawn(move || {
                        let _guard = conn_guard;
                        handle_http_connection_with_timeout(
                            stream,
                            &conn_key,
                            &conn_backend,
                            conn_shutdown,
                            Some(pre_auth_guard),
                            io_timeout,
                        );
                    }) {
                    Ok(handle) => {
                        let mut guard = thread_workers
                            .lock()
                            .unwrap_or_else(|p| p.into_inner());
                        guard.push((worker_id, handle));
                    }
                    Err(_) => {
                        // Guards were moved into spawn closure and already dropped on failure.
                    }
                }
            }
        })
        .map_err(|e| crate::i18n_error::with_detail("MCP_SERVER_BIND_FAILED", e))?;

    let status = McpServerStatus {
        running: true,
        url: url.clone(),
        port: actual_port,
        tool_count: current_tool_count(has_frontend_bridge),
        auth_header_preview: mask_auth_header_preview(&auth_key),
    };

    let previous = {
        let mut guard = server_state().lock().unwrap_or_else(|p| p.into_inner());
        guard.replace(McpServerHandle {
            port: actual_port,
            url,
            auth_key,
            has_frontend_bridge,
            shutdown_flag,
            workers,
            join_handle: Some(join_handle),
        })
    };
    if let Some(old) = previous {
        stop_handle(old);
    }

    Ok(status)
}

fn stop_handle(mut handle: McpServerHandle) {
    handle.shutdown_flag.store(true, Ordering::SeqCst);
    let _ = drain_pending_frontend_calls();
    let wake_addr = SocketAddr::from(([127, 0, 0, 1], handle.port));
    let _ = TcpStream::connect_timeout(&wake_addr, Duration::from_millis(250));
    if let Some(join) = handle.join_handle.take() {
        let _ = join.join();
    }
    let pending_workers: Vec<std::thread::JoinHandle<()>> = {
        let mut guard = handle.workers.lock().unwrap_or_else(|p| p.into_inner());
        guard.drain(..).map(|(_, h)| h).collect()
    };
    for worker in pending_workers {
        let _ = worker.join();
    }
}

pub fn shutdown() {
    let _lifecycle_guard = server_lifecycle_lock()
        .lock()
        .unwrap_or_else(|p| p.into_inner());
    let existing = {
        let mut guard = server_state().lock().unwrap_or_else(|p| p.into_inner());
        guard.take()
    };
    let _ = drain_pending_frontend_calls();
    abort_all_inflight_mcp_client_calls();
    if let Some(handle) = existing {
        stop_handle(handle);
    }
}

fn is_loopback_host(url: &reqwest::Url) -> bool {
    match url.host_str() {
        Some(host) => {
            host.eq_ignore_ascii_case("localhost")
                || host == "127.0.0.1"
                || host == "::1"
                || host == "[::1]"
        }
        None => false,
    }
}

fn parse_literal_ip(host: &str) -> Option<IpAddr> {
    let trimmed = host
        .strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .unwrap_or(host);
    trimmed.parse::<IpAddr>().ok()
}

fn is_disallowed_remote_ip(ip: IpAddr) -> bool {
    crate::assistant_proxy::net_guard::is_disallowed_remote_ip(ip, false)
}

pub fn validate_mcp_server_url(raw: &str) -> Result<reqwest::Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_SERVER_URL_BYTES {
        return Err(crate::i18n_error::code("MCP_CLIENT_URL_INVALID"));
    }
    let parsed = reqwest::Url::parse(trimmed)
        .map_err(|_| crate::i18n_error::code("MCP_CLIENT_URL_INVALID"))?;
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(crate::i18n_error::code("MCP_CLIENT_URL_INVALID"));
    }
    let Some(host) = parsed.host_str() else {
        return Err(crate::i18n_error::code("MCP_CLIENT_URL_INVALID"));
    };

    let loopback = is_loopback_host(&parsed);
    if !loopback
        && (crate::assistant_proxy::net_guard::is_always_blocked_hostname(host)
            || crate::assistant_proxy::net_guard::is_wildcard_ip_rebind_hostname(host)
            || crate::assistant_proxy::net_guard::is_private_lan_hostname(host))
    {
        return Err(crate::i18n_error::code("MCP_CLIENT_URL_INVALID"));
    }
    match parsed.scheme() {
        "https" => {
            if !loopback {
                if let Some(ip) = parse_literal_ip(host) {
                    if is_disallowed_remote_ip(ip)
                        || crate::assistant_proxy::net_guard::is_tun_fake_ipv4(ip)
                    {
                        return Err(crate::i18n_error::code("MCP_CLIENT_URL_INVALID"));
                    }
                }
            }
            Ok(parsed)
        }
        "http" if loopback => Ok(parsed),
        _ => Err(crate::i18n_error::code("MCP_CLIENT_URL_INVALID")),
    }
}

#[derive(Debug)]
struct McpDnsError(String);

impl std::fmt::Display for McpDnsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for McpDnsError {}

type McpDnsLookupFn = dyn Fn(&str) -> std::io::Result<Vec<SocketAddr>> + Send + Sync;

struct McpSafeDnsResolver {
    lookup: Arc<McpDnsLookupFn>,
    exempt_proxy_hosts: Arc<HashSet<String>>,
}

impl McpSafeDnsResolver {
    fn system(exempt_proxy_hosts: HashSet<String>) -> Self {
        Self {
            lookup: Arc::new(|host| {
                let target = host.trim_matches(|c| c == '[' || c == ']');
                (target, 0u16)
                    .to_socket_addrs()
                    .map(|iter| iter.collect::<Vec<_>>())
            }),
            exempt_proxy_hosts: Arc::new(exempt_proxy_hosts),
        }
    }

    #[cfg(test)]
    fn with_lookup_and_proxy_hosts<F>(f: F, exempt_proxy_hosts: HashSet<String>) -> Self
    where
        F: Fn(&str) -> std::io::Result<Vec<SocketAddr>> + Send + Sync + 'static,
    {
        Self {
            lookup: Arc::new(f),
            exempt_proxy_hosts: Arc::new(exempt_proxy_hosts),
        }
    }
}

impl reqwest::dns::Resolve for McpSafeDnsResolver {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let host = name.as_str().to_string();
        let normalized_host = host
            .trim_matches(|c| c == '[' || c == ']')
            .trim_end_matches('.')
            .to_ascii_lowercase();
        let is_exempt_proxy = self.exempt_proxy_hosts.contains(&normalized_host);
        let is_allowed_loopback = normalized_host == "localhost"
            || normalized_host == "127.0.0.1"
            || normalized_host == "::1";
        let lookup = Arc::clone(&self.lookup);
        Box::pin(async move {
            let lookup_host = host.clone();
            let resolved = tauri::async_runtime::spawn_blocking(move || lookup(&lookup_host))
                .await
                .map_err(|_| {
                    Box::new(McpDnsError(crate::i18n_error::code(
                        "MCP_CLIENT_REQUEST_FAILED",
                    ))) as Box<dyn std::error::Error + Send + Sync>
                })?
                .map_err(|e| {
                    Box::new(McpDnsError(crate::i18n_error::with_detail(
                        "MCP_CLIENT_REQUEST_FAILED",
                        e,
                    ))) as Box<dyn std::error::Error + Send + Sync>
                })?;

            if resolved.is_empty() {
                return Err(Box::new(McpDnsError(crate::i18n_error::code(
                    "MCP_CLIENT_URL_INVALID",
                ))) as Box<dyn std::error::Error + Send + Sync>);
            }

            let resolved = if is_exempt_proxy {
                for addr in &resolved {
                    if !crate::assistant_proxy::net_guard::is_allowed_proxy_ip(addr.ip(), false) {
                        return Err(Box::new(McpDnsError(crate::i18n_error::code(
                            "MCP_CLIENT_URL_INVALID",
                        ))) as Box<dyn std::error::Error + Send + Sync>);
                    }
                }
                resolved
            } else {
                let filtered = crate::assistant_proxy::net_guard::filter_tun_dual_stack_addrs(resolved);
                if filtered.is_empty() {
                    return Err(Box::new(McpDnsError(crate::i18n_error::code(
                        "MCP_CLIENT_URL_INVALID",
                    ))) as Box<dyn std::error::Error + Send + Sync>);
                }
                for addr in &filtered {
                    let ip = addr.ip();
                    if is_allowed_loopback && ip.is_loopback() {
                        continue;
                    }
                    if is_disallowed_remote_ip(ip) {
                        return Err(Box::new(McpDnsError(crate::i18n_error::code(
                            "MCP_CLIENT_URL_INVALID",
                        ))) as Box<dyn std::error::Error + Send + Sync>);
                    }
                }
                filtered
            };

            let addrs: reqwest::dns::Addrs = Box::new(resolved.into_iter());
            Ok(addrs)
        })
    }
}

fn build_mcp_http_client_from_plan(
    plan: &crate::assistant_proxy::ResolvedProxyPlan,
) -> Result<reqwest::Client, String> {
    let exempt_proxy_hosts = crate::assistant_proxy::collect_plan_proxy_hosts(plan);
    let no_proxy_rules =
        crate::assistant_proxy::build_windows_no_proxy_string(None, plan.no_proxy.as_deref());
    let make_no_proxy = || reqwest::NoProxy::from_string(&no_proxy_rules);

    let mut builder = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .dns_resolver(Arc::new(McpSafeDnsResolver::system(exempt_proxy_hosts)))
        .connect_timeout(CLIENT_CONNECT_TIMEOUT)
        .timeout(CLIENT_REQUEST_TIMEOUT);

    let mut applied_proxy = false;
    if let Some(ref http_url) = plan.http {
        let proxy = reqwest::Proxy::http(http_url).map_err(|e| {
            crate::i18n_error::with_detail(
                "MCP_CLIENT_REQUEST_FAILED",
                crate::assistant_proxy::redact::redact_reqwest_error(&e),
            )
        })?;
        builder = builder.proxy(proxy.no_proxy(make_no_proxy()));
        applied_proxy = true;
    }
    if let Some(ref https_url) = plan.https {
        let proxy = reqwest::Proxy::https(https_url).map_err(|e| {
            crate::i18n_error::with_detail(
                "MCP_CLIENT_REQUEST_FAILED",
                crate::assistant_proxy::redact::redact_reqwest_error(&e),
            )
        })?;
        builder = builder.proxy(proxy.no_proxy(make_no_proxy()));
        applied_proxy = true;
    }
    if let Some(ref all_url) = plan.all {
        let proxy = reqwest::Proxy::all(all_url).map_err(|e| {
            crate::i18n_error::with_detail(
                "MCP_CLIENT_REQUEST_FAILED",
                crate::assistant_proxy::redact::redact_reqwest_error(&e),
            )
        })?;
        builder = builder.proxy(proxy.no_proxy(make_no_proxy()));
        applied_proxy = true;
    }
    if !applied_proxy {
        // Explicit no-op proxy avoids stale unreachable env-var fallback when auto plan is direct.
        builder = builder.proxy(reqwest::Proxy::custom(|_| None::<reqwest::Url>));
    }

    builder.build().map_err(|e| {
        crate::i18n_error::with_detail(
            "MCP_CLIENT_REQUEST_FAILED",
            crate::assistant_proxy::redact::redact_reqwest_error(&e),
        )
    })
}

#[cfg(test)]
fn build_mcp_http_client() -> Result<reqwest::Client, String> {
    let (_, plan) = crate::assistant_proxy::resolve_system_auto_proxy_plan();
    build_mcp_http_client_from_plan(&plan)
}

struct CachedMcpSession {
    session_id: String,
    last_used: Instant,
}

struct McpClientPool {
    clients: Mutex<Vec<(String, reqwest::Client)>>,
    sessions: Mutex<HashMap<(String, String), CachedMcpSession>>,
}

impl McpClientPool {
    fn new() -> Self {
        Self {
            clients: Mutex::new(Vec::new()),
            sessions: Mutex::new(HashMap::new()),
        }
    }

    fn lookup_client_lru(&self, sig: &str) -> Option<reqwest::Client> {
        let mut guard = self.clients.lock().unwrap_or_else(|p| p.into_inner());
        let pos = guard.iter().position(|(key, _)| key == sig)?;
        let entry = guard.remove(pos);
        let client = entry.1.clone();
        guard.push(entry);
        Some(client)
    }

    fn insert_client_lru(&self, sig: String, client: reqwest::Client) -> reqwest::Client {
        let mut guard = self.clients.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(pos) = guard.iter().position(|(key, _)| key == &sig) {
            let entry = guard.remove(pos);
            let existing = entry.1.clone();
            guard.push(entry);
            return existing;
        }
        if guard.len() >= MAX_MCP_CLIENT_CACHE_ENTRIES {
            guard.remove(0);
        }
        guard.push((sig, client.clone()));
        client
    }

    fn session_key(url: &reqwest::Url, bearer_key: Option<&str>) -> (String, String) {
        let bearer_hash = match bearer_key {
            Some(key) if !key.is_empty() => format!("{:x}", Sha256::digest(key.as_bytes())),
            _ => String::new(),
        };
        (url.as_str().to_string(), bearer_hash)
    }

    #[cfg(test)]
    async fn get_client_async(&self) -> Result<reqwest::Client, String> {
        self.get_client_with_proxy_flag_async()
            .await
            .map(|(client, _)| client)
    }

    async fn get_client_with_proxy_flag_async(&self) -> Result<(reqwest::Client, bool), String> {
        let (sig, plan) = tauri::async_runtime::spawn_blocking(
            crate::assistant_proxy::resolve_system_auto_proxy_plan,
        )
        .await
        .map_err(|_| crate::i18n_error::code("MCP_CLIENT_REQUEST_FAILED"))?;
        let uses_proxy = plan.http.is_some() || plan.https.is_some() || plan.all.is_some();
        if let Some(existing) = self.lookup_client_lru(&sig) {
            return Ok((existing, uses_proxy));
        }
        let built = tauri::async_runtime::spawn_blocking(move || {
            build_mcp_http_client_from_plan(&plan)
        })
        .await
        .map_err(|_| crate::i18n_error::code("MCP_CLIENT_REQUEST_FAILED"))??;
        Ok((self.insert_client_lru(sig, built), uses_proxy))
    }

    fn get_session(&self, url: &reqwest::Url, bearer_key: Option<&str>) -> Option<String> {
        let key = Self::session_key(url, bearer_key);
        let now = Instant::now();
        let mut guard = self.sessions.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(entry) = guard.get_mut(&key) {
            if now.saturating_duration_since(entry.last_used) < MCP_SESSION_TTL {
                entry.last_used = now;
                return Some(entry.session_id.clone());
            }
            guard.remove(&key);
        }
        None
    }

    fn put_session(&self, url: &reqwest::Url, bearer_key: Option<&str>, session_id: String) {
        let key = Self::session_key(url, bearer_key);
        let now = Instant::now();
        let mut guard = self.sessions.lock().unwrap_or_else(|p| p.into_inner());
        guard.retain(|_, entry| now.saturating_duration_since(entry.last_used) < MCP_SESSION_TTL);
        if guard.len() >= MAX_MCP_SESSION_CACHE_ENTRIES && !guard.contains_key(&key) {
            if let Some(oldest_key) = guard
                .iter()
                .min_by_key(|(_, entry)| entry.last_used)
                .map(|(k, _)| k.clone())
            {
                guard.remove(&oldest_key);
            }
        }
        guard.insert(
            key,
            CachedMcpSession {
                session_id,
                last_used: now,
            },
        );
    }

    fn invalidate_session(
        &self,
        url: &reqwest::Url,
        bearer_key: Option<&str>,
        expected_sid: Option<&str>,
    ) {
        let key = Self::session_key(url, bearer_key);
        let mut guard = self.sessions.lock().unwrap_or_else(|p| p.into_inner());
        let should_remove = match (guard.get(&key), expected_sid) {
            (Some(entry), Some(sid)) => entry.session_id == sid,
            (Some(_), None) => true,
            (None, _) => false,
        };
        if should_remove {
            guard.remove(&key);
        }
    }
}

#[derive(Default)]
struct McpClientInflightRegistry {
    active: HashMap<String, (u64, tauri::async_runtime::JoinHandle<()>)>,
    early_cancelled: HashMap<String, Instant>,
}

impl McpClientInflightRegistry {
    fn prune_tombstones(&mut self, now: Instant) {
        self.early_cancelled
            .retain(|_, ts| now.saturating_duration_since(*ts) < MCP_CANCEL_TOMBSTONE_TTL);
        while self.early_cancelled.len() >= MAX_MCP_CANCEL_TOMBSTONES {
            if let Some(oldest) = self
                .early_cancelled
                .iter()
                .min_by_key(|(_, ts)| *ts)
                .map(|(k, _)| k.clone())
            {
                self.early_cancelled.remove(&oldest);
            } else {
                break;
            }
        }
    }
}

struct McpClientInflightGuard {
    request_id: String,
    generation: u64,
}

impl Drop for McpClientInflightGuard {
    fn drop(&mut self) {
        let mut reg = mcp_client_inflight()
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if reg
            .active
            .get(&self.request_id)
            .is_some_and(|(gen_id, _)| *gen_id == self.generation)
        {
            reg.active.remove(&self.request_id);
        }
    }
}

fn normalize_mcp_request_id(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > MAX_MCP_REQUEST_ID_LEN
        || !trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b':'))
    {
        return None;
    }
    Some(trimmed.to_string())
}

fn cancel_mcp_client_request(request_id: &str) -> bool {
    let Some(clean_id) = normalize_mcp_request_id(request_id) else {
        return false;
    };
    let mut reg = mcp_client_inflight()
        .lock()
        .unwrap_or_else(|p| p.into_inner());
    if let Some((_, handle)) = reg.active.remove(&clean_id) {
        handle.abort();
        true
    } else {
        let now = Instant::now();
        reg.prune_tombstones(now);
        reg.early_cancelled.insert(clean_id, now);
        false
    }
}

fn abort_all_inflight_mcp_client_calls() {
    let handles: Vec<tauri::async_runtime::JoinHandle<()>> = {
        let mut reg = mcp_client_inflight()
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        reg.early_cancelled.clear();
        reg.active.drain().map(|(_, (_, h))| h).collect()
    };
    for handle in handles {
        handle.abort();
    }
}

async fn run_cancellable_mcp_call<Fut>(
    request_id: Option<String>,
    fut: Fut,
) -> Result<serde_json::Value, String>
where
    Fut: std::future::Future<Output = Result<serde_json::Value, String>> + Send + 'static,
{
    let Some(raw_id) = request_id else {
        return fut.await;
    };
    let Some(clean_id) = normalize_mcp_request_id(&raw_id) else {
        return Err(crate::i18n_error::code("MCP_CLIENT_REQUEST_FAILED"));
    };
    let (tx, mut rx) = tauri::async_runtime::channel::<Result<serde_json::Value, String>>(1);
    let generation = MCP_CLIENT_GEN.fetch_add(1, Ordering::Relaxed);
    {
        let mut reg = mcp_client_inflight()
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let now = Instant::now();
        reg.prune_tombstones(now);
        if reg.early_cancelled.remove(&clean_id).is_some() {
            return Err(crate::i18n_error::code("AI_REQUEST_ABORTED"));
        }
        if let Some((_, old_handle)) = reg.active.remove(&clean_id) {
            old_handle.abort();
        }
        let guard = McpClientInflightGuard {
            request_id: clean_id.clone(),
            generation,
        };
        let handle = tauri::async_runtime::spawn(async move {
            let _guard = guard;
            let res = fut.await;
            let _ = tx.send(res).await;
        });
        reg.active.insert(clean_id, (generation, handle));
    }
    match rx.recv().await {
        Some(res) => res,
        None => Err(crate::i18n_error::code("AI_REQUEST_ABORTED")),
    }
}

fn resolve_optional_bearer_key(
    app: &tauri::AppHandle,
    bearer_profile_id: Option<&str>,
    server_url: &reqwest::Url,
) -> Result<Option<String>, String> {
    let Some(profile) = bearer_profile_id.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| crate::i18n_error::code("APP_DATA_DIR_UNAVAILABLE"))?;
    crate::assistant_proxy::load_mcp_bearer_key_for_origin_from_dir(&dir, profile, server_url)
}

async fn resolve_optional_bearer_key_async(
    app: tauri::AppHandle,
    bearer_profile_id: Option<String>,
    server_url: reqwest::Url,
) -> Result<Option<String>, String> {
    let Some(profile) = bearer_profile_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
    else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        resolve_optional_bearer_key(&app, Some(&profile), &server_url)
    })
    .await
    .map_err(|_| crate::i18n_error::code("MCP_CLIENT_REQUEST_FAILED"))?
}

async fn preflight_proxied_mcp_target(url: &reqwest::Url, uses_proxy: bool) -> Result<(), String> {
    if !uses_proxy || is_loopback_host(url) {
        return Ok(());
    }
    let Some(host) = url.host_str().map(str::to_string) else {
        return Err(crate::i18n_error::code("MCP_CLIENT_URL_INVALID"));
    };
    let port = url.port_or_known_default().unwrap_or(443);
    tauri::async_runtime::spawn_blocking(move || {
        crate::assistant_proxy::net_guard::preflight_check_proxied_target(&host, port, false)
    })
    .await
    .map_err(|_| crate::i18n_error::code("MCP_CLIENT_REQUEST_FAILED"))?
    .map_err(|_| crate::i18n_error::code("MCP_CLIENT_URL_INVALID"))
}

fn is_matching_jsonrpc_response(val: &serde_json::Value, expected_id: u64) -> bool {
    let Some(obj) = val.as_object() else {
        return false;
    };
    if obj.contains_key("method") {
        return false;
    }
    if !obj.contains_key("result") && !obj.contains_key("error") {
        return false;
    }
    let Some(id_val) = obj.get("id") else {
        return false;
    };
    id_val.as_u64() == Some(expected_id)
        || id_val
            .as_str()
            .and_then(|s| s.parse::<u64>().ok())
            == Some(expected_id)
}

fn extract_matching_jsonrpc_response(
    val: serde_json::Value,
    expected_id: u64,
) -> Option<serde_json::Value> {
    if is_matching_jsonrpc_response(&val, expected_id) {
        return Some(val);
    }
    if let serde_json::Value::Array(items) = val {
        for item in items {
            if is_matching_jsonrpc_response(&item, expected_id) {
                return Some(item);
            }
        }
    }
    None
}

fn try_extract_sse_event_match(event_data: &str, expected_id: u64) -> Option<serde_json::Value> {
    let trimmed = event_data.trim();
    if trimmed.is_empty() || trimmed == "[DONE]" {
        return None;
    }
    let parsed = serde_json::from_str::<serde_json::Value>(trimmed).ok()?;
    extract_matching_jsonrpc_response(parsed, expected_id)
}

fn parse_sse_text_for_id(text: &str, expected_id: u64) -> Option<serde_json::Value> {
    let mut event_buf = String::new();
    for raw_line in text.lines() {
        let line = raw_line.trim_end_matches('\r');
        if line.is_empty() {
            if let Some(matched) = try_extract_sse_event_match(&event_buf, expected_id) {
                return Some(matched);
            }
            event_buf.clear();
            continue;
        }
        if let Some(data) = line.strip_prefix("data:") {
            let piece = data.trim();
            if !event_buf.is_empty() {
                if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(event_buf.trim()) {
                    if let Some(matched) = extract_matching_jsonrpc_response(parsed, expected_id) {
                        return Some(matched);
                    }
                    event_buf.clear();
                } else {
                    event_buf.push('\n');
                }
            }
            event_buf.push_str(piece);
        }
    }
    try_extract_sse_event_match(&event_buf, expected_id)
}

fn parse_mcp_response_payload(
    content_type: &str,
    body: &[u8],
    expected_id: u64,
) -> Result<serde_json::Value, String> {
    if content_type.to_ascii_lowercase().contains("text/event-stream") {
        let text = std::str::from_utf8(body)
            .map_err(|_| crate::i18n_error::code("MCP_CLIENT_PROTOCOL_INVALID"))?;
        return parse_sse_text_for_id(text, expected_id)
            .ok_or_else(|| crate::i18n_error::code("MCP_CLIENT_PROTOCOL_INVALID"));
    }
    let parsed: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| crate::i18n_error::code("MCP_CLIENT_PROTOCOL_INVALID"))?;
    if let Some(matched) = extract_matching_jsonrpc_response(parsed.clone(), expected_id) {
        return Ok(matched);
    }
    if let Some(obj) = parsed.as_object() {
        if obj.contains_key("error")
            && !obj.contains_key("method")
            && obj.get("id").is_none_or(serde_json::Value::is_null)
        {
            return Ok(parsed);
        }
    }
    Err(crate::i18n_error::code("MCP_CLIENT_PROTOCOL_INVALID"))
}

async fn read_and_parse_mcp_response(
    mut response: reqwest::Response,
    content_type: &str,
    max_bytes: usize,
    expected_id: u64,
) -> Result<serde_json::Value, String> {
    if let Some(len) = response.content_length() {
        if len > max_bytes as u64 {
            return Err(crate::i18n_error::with_detail(
                "MCP_CLIENT_PROTOCOL_INVALID",
                "response exceeded size limit",
            ));
        }
    }
    let is_sse = content_type.to_ascii_lowercase().contains("text/event-stream");
    let mut out = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| {
        crate::i18n_error::with_detail(
            "MCP_CLIENT_REQUEST_FAILED",
            crate::assistant_proxy::redact::redact_reqwest_error(&e),
        )
    })? {
        if out.len().saturating_add(chunk.len()) > max_bytes {
            return Err(crate::i18n_error::with_detail(
                "MCP_CLIENT_PROTOCOL_INVALID",
                "response exceeded size limit",
            ));
        }
        out.extend_from_slice(&chunk);
        if is_sse {
            if let Some(last_nl) = out.iter().rposition(|&b| b == b'\n') {
                if let Ok(prefix) = std::str::from_utf8(&out[..=last_nl]) {
                    if let Some(matched) = parse_sse_text_for_id(prefix, expected_id) {
                        return Ok(matched);
                    }
                }
            }
        }
    }
    parse_mcp_response_payload(content_type, &out, expected_id)
}

enum McpRpcError {
    HttpStatus { status: u16, message: String },
    Other(String),
}

impl McpRpcError {
    fn into_message(self) -> String {
        match self {
            McpRpcError::HttpStatus { message, .. } => message,
            McpRpcError::Other(msg) => msg,
        }
    }
}

async fn send_mcp_jsonrpc_raw(
    client: &reqwest::Client,
    url: &reqwest::Url,
    bearer_key: Option<&str>,
    session_id: Option<&str>,
    req_id: u64,
    method: &str,
    params: serde_json::Value,
) -> Result<(serde_json::Value, Option<String>), McpRpcError> {
    let payload = serde_json::json!({
        "jsonrpc": "2.0",
        "id": req_id,
        "method": method,
        "params": params
    });

    let mut req = client
        .post(url.clone())
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .header(
            reqwest::header::ACCEPT,
            "application/json, text/event-stream",
        )
        .json(&payload);

    if let Some(key) = bearer_key {
        req = req.header(reqwest::header::AUTHORIZATION, format!("Bearer {key}"));
    }
    if let Some(sid) = session_id {
        req = req.header("Mcp-Session-Id", sid);
    }

    let response = req.send().await.map_err(|e| {
        McpRpcError::Other(crate::i18n_error::with_detail(
            "MCP_CLIENT_REQUEST_FAILED",
            crate::assistant_proxy::redact::redact_reqwest_error(&e),
        ))
    })?;

    let status = response.status();
    if !status.is_success() {
        let code = status.as_u16();
        return Err(McpRpcError::HttpStatus {
            status: code,
            message: crate::i18n_error::with_detail(
                "MCP_CLIENT_REQUEST_FAILED",
                format!("HTTP {code}"),
            ),
        });
    }

    let next_session_id = response
        .headers()
        .get("mcp-session-id")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 256)
        .map(str::to_string);
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/json")
        .to_string();

    let parsed = read_and_parse_mcp_response(
        response,
        &content_type,
        MAX_CLIENT_RESPONSE_BYTES,
        req_id,
    )
    .await
    .map_err(McpRpcError::Other)?;
    let Some(obj) = parsed.as_object() else {
        return Err(McpRpcError::Other(crate::i18n_error::code(
            "MCP_CLIENT_PROTOCOL_INVALID",
        )));
    };

    if let Some(ver) = obj.get("jsonrpc").and_then(serde_json::Value::as_str) {
        if ver != "2.0" {
            return Err(McpRpcError::Other(crate::i18n_error::code(
                "MCP_CLIENT_PROTOCOL_INVALID",
            )));
        }
    }

    if let Some(err_obj) = obj.get("error") {
        let raw_msg = err_obj
            .get("message")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("JSON-RPC error");
        let redacted = crate::assistant_proxy::redact::redact_secrets_in_text(raw_msg);
        let bounded: String = redacted
            .chars()
            .filter(|c| !c.is_control() || *c == ' ')
            .take(240)
            .collect();
        return Err(McpRpcError::Other(crate::i18n_error::with_detail(
            "MCP_CLIENT_PROTOCOL_INVALID",
            if bounded.trim().is_empty() {
                "JSON-RPC error".to_string()
            } else {
                bounded
            },
        )));
    }

    let result = obj.get("result").cloned().ok_or_else(|| {
        McpRpcError::Other(crate::i18n_error::code("MCP_CLIENT_PROTOCOL_INVALID"))
    })?;

    Ok((result, next_session_id))
}

fn next_rpc_id() -> u64 {
    RPC_ID_SEQ.fetch_add(1, Ordering::Relaxed)
}

async fn send_mcp_jsonrpc(
    client: &reqwest::Client,
    url: &reqwest::Url,
    bearer_key: Option<&str>,
    session_id: Option<&str>,
    req_id: u64,
    method: &str,
    params: serde_json::Value,
) -> Result<(serde_json::Value, Option<String>), String> {
    send_mcp_jsonrpc_raw(client, url, bearer_key, session_id, req_id, method, params)
        .await
        .map_err(McpRpcError::into_message)
}

async fn send_mcp_notification(
    client: &reqwest::Client,
    url: &reqwest::Url,
    bearer_key: Option<&str>,
    session_id: Option<&str>,
    method: &str,
) -> Result<(), String> {
    let payload = serde_json::json!({
        "jsonrpc": "2.0",
        "method": method,
    });
    let mut req = client
        .post(url.clone())
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .header(
            reqwest::header::ACCEPT,
            "application/json, text/event-stream",
        )
        .json(&payload);
    if let Some(key) = bearer_key {
        req = req.header(reqwest::header::AUTHORIZATION, format!("Bearer {key}"));
    }
    if let Some(sid) = session_id {
        req = req.header("Mcp-Session-Id", sid);
    }
    let response = req.send().await.map_err(|e| {
        crate::i18n_error::with_detail(
            "MCP_CLIENT_REQUEST_FAILED",
            crate::assistant_proxy::redact::redact_reqwest_error(&e),
        )
    })?;
    let status = response.status();
    if !status.is_success() {
        return Err(crate::i18n_error::with_detail(
            "MCP_CLIENT_REQUEST_FAILED",
            format!("HTTP {}", status.as_u16()),
        ));
    }
    Ok(())
}

async fn initialize_mcp_session(
    client: &reqwest::Client,
    url: &reqwest::Url,
    bearer_key: Option<&str>,
) -> Result<(serde_json::Value, Option<String>), String> {
    let (init_result, session_id) = send_mcp_jsonrpc(
        client,
        url,
        bearer_key,
        None,
        next_rpc_id(),
        "initialize",
        serde_json::json!({
            "protocolVersion": MCP_PROTOCOL_VERSION,
            "capabilities": {},
            "clientInfo": {
                "name": MCP_SERVER_NAME,
                "version": env!("CARGO_PKG_VERSION")
            }
        }),
    )
    .await?;
    send_mcp_notification(
        client,
        url,
        bearer_key,
        session_id.as_deref(),
        "notifications/initialized",
    )
    .await?;
    Ok((init_result, session_id))
}

async fn discover_tools_with_pool(
    pool: &McpClientPool,
    client: &reqwest::Client,
    server_url: &str,
    bearer_key: Option<&str>,
) -> Result<serde_json::Value, String> {
    let url = validate_mcp_server_url(server_url)?;
    let (init_result, session_id) = initialize_mcp_session(client, &url, bearer_key).await?;
    if let Some(ref sid) = session_id {
        pool.put_session(&url, bearer_key, sid.clone());
    }

    let server_name = init_result
        .get("serverInfo")
        .and_then(|v| v.get("name"))
        .and_then(serde_json::Value::as_str)
        .unwrap_or("")
        .to_string();
    let protocol_version = init_result
        .get("protocolVersion")
        .and_then(serde_json::Value::as_str)
        .unwrap_or(MCP_PROTOCOL_VERSION)
        .to_string();

    let (list_result, next_sid) = send_mcp_jsonrpc(
        client,
        &url,
        bearer_key,
        session_id.as_deref(),
        next_rpc_id(),
        "tools/list",
        serde_json::json!({}),
    )
    .await?;
    if let Some(sid) = next_sid {
        pool.put_session(&url, bearer_key, sid);
    }

    let tools = list_result
        .get("tools")
        .and_then(serde_json::Value::as_array)
        .cloned()
        .ok_or_else(|| crate::i18n_error::code("MCP_CLIENT_PROTOCOL_INVALID"))?;

    Ok(serde_json::json!({
        "ok": true,
        "serverName": server_name,
        "protocolVersion": protocol_version,
        "tools": tools
    }))
}

#[cfg(test)]
async fn discover_tools_with_client(
    client: &reqwest::Client,
    server_url: &str,
    bearer_key: Option<&str>,
) -> Result<serde_json::Value, String> {
    discover_tools_with_pool(mcp_client_pool(), client, server_url, bearer_key).await
}

fn flatten_mcp_call_content(result: &serde_json::Value) -> String {
    match result.get("content") {
        Some(serde_json::Value::String(s)) => s.clone(),
        Some(serde_json::Value::Array(items)) => {
            let mut parts = Vec::new();
            for item in items {
                if let Some(text) = item.get("text").and_then(serde_json::Value::as_str) {
                    parts.push(text.to_string());
                } else if let Some(s) = item.as_str() {
                    parts.push(s.to_string());
                } else if let Ok(serialized) = serde_json::to_string(item) {
                    parts.push(serialized);
                }
            }
            parts.join("\n")
        }
        Some(other) => serde_json::to_string(other).unwrap_or_default(),
        None => serde_json::to_string(result).unwrap_or_default(),
    }
}

async fn call_tool_with_pool(
    pool: &McpClientPool,
    client: &reqwest::Client,
    server_url: &str,
    tool_name: &str,
    arguments: serde_json::Value,
    bearer_key: Option<&str>,
) -> Result<serde_json::Value, String> {
    let url = validate_mcp_server_url(server_url)?;
    let trimmed_tool = tool_name.trim();
    if trimmed_tool.is_empty() || trimmed_tool.len() > 128 {
        return Err(crate::i18n_error::code("MCP_CLIENT_PROTOCOL_INVALID"));
    }

    let call_params = serde_json::json!({
        "name": trimmed_tool,
        "arguments": arguments
    });

    let result = if let Some(cached_sid) = pool.get_session(&url, bearer_key) {
        match send_mcp_jsonrpc_raw(
            client,
            &url,
            bearer_key,
            Some(&cached_sid),
            next_rpc_id(),
            "tools/call",
            call_params.clone(),
        )
        .await
        {
            Ok((res, next_sid)) => {
                if let Some(sid) = next_sid {
                    pool.put_session(&url, bearer_key, sid);
                }
                res
            }
            Err(McpRpcError::HttpStatus { status: 400 | 404, .. }) => {
                pool.invalidate_session(&url, bearer_key, Some(&cached_sid));
                let (_, fresh_sid) = initialize_mcp_session(client, &url, bearer_key).await?;
                if let Some(ref sid) = fresh_sid {
                    pool.put_session(&url, bearer_key, sid.clone());
                }
                let (res, next_sid) = send_mcp_jsonrpc(
                    client,
                    &url,
                    bearer_key,
                    fresh_sid.as_deref(),
                    next_rpc_id(),
                    "tools/call",
                    call_params,
                )
                .await?;
                if let Some(sid) = next_sid {
                    pool.put_session(&url, bearer_key, sid);
                }
                res
            }
            Err(err) => return Err(err.into_message()),
        }
    } else {
        let (_, init_sid) = initialize_mcp_session(client, &url, bearer_key).await?;
        if let Some(ref sid) = init_sid {
            pool.put_session(&url, bearer_key, sid.clone());
        }
        let (res, next_sid) = send_mcp_jsonrpc(
            client,
            &url,
            bearer_key,
            init_sid.as_deref(),
            next_rpc_id(),
            "tools/call",
            call_params,
        )
        .await?;
        if let Some(sid) = next_sid {
            pool.put_session(&url, bearer_key, sid);
        }
        res
    };

    let is_error = result
        .get("isError")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false);
    let content = flatten_mcp_call_content(&result);

    Ok(serde_json::json!({
        "ok": true,
        "content": content,
        "isError": is_error
    }))
}

#[cfg(test)]
async fn call_tool_with_client(
    client: &reqwest::Client,
    server_url: &str,
    tool_name: &str,
    arguments: serde_json::Value,
    bearer_key: Option<&str>,
) -> Result<serde_json::Value, String> {
    call_tool_with_pool(
        mcp_client_pool(),
        client,
        server_url,
        tool_name,
        arguments,
        bearer_key,
    )
    .await
}

#[tauri::command]
pub fn mcp_server_start(
    port: Option<u16>,
    manifest: Option<Vec<serde_json::Value>>,
    app: tauri::AppHandle,
) -> Result<McpServerStatus, String> {
    start_server_with_backend(port, manifest, McpBackend::App(app))
}

#[tauri::command]
pub fn mcp_server_get_client_config() -> Result<String, String> {
    let guard = server_state().lock().unwrap_or_else(|p| p.into_inner());
    let Some(ref handle) = *guard else {
        return Err(crate::i18n_error::code("MCP_SERVER_NOT_RUNNING"));
    };
    let snippet = serde_json::json!({
        "mcpServers": {
            MCP_SERVER_NAME: {
                "url": handle.url,
                "headers": {
                    "Authorization": format!("Bearer {}", handle.auth_key)
                }
            }
        }
    });
    serde_json::to_string_pretty(&snippet)
        .map_err(|e| crate::i18n_error::with_detail("MCP_CLIENT_PROTOCOL_INVALID", e))
}

#[tauri::command]
pub fn mcp_server_stop() -> bool {
    let _lifecycle_guard = server_lifecycle_lock()
        .lock()
        .unwrap_or_else(|p| p.into_inner());
    let existing = {
        let mut guard = server_state().lock().unwrap_or_else(|p| p.into_inner());
        guard.take()
    };
    match existing {
        Some(handle) => {
            stop_handle(handle);
            true
        }
        None => {
            let _ = drain_pending_frontend_calls();
            false
        }
    }
}

#[tauri::command]
pub fn mcp_server_status() -> McpServerStatus {
    let guard = server_state().lock().unwrap_or_else(|p| p.into_inner());
    match *guard {
        Some(ref handle) => McpServerStatus {
            running: true,
            url: handle.url.clone(),
            port: handle.port,
            tool_count: current_tool_count(handle.has_frontend_bridge),
            auth_header_preview: mask_auth_header_preview(&handle.auth_key),
        },
        None => McpServerStatus {
            running: false,
            url: String::new(),
            port: DEFAULT_MCP_PORT,
            tool_count: current_tool_count(true),
            auth_header_preview: String::new(),
        },
    }
}

#[tauri::command]
pub fn mcp_server_sync_manifest(manifest: Vec<serde_json::Value>) -> usize {
    update_synced_manifest(manifest)
}

#[tauri::command]
pub fn mcp_server_deliver_tool_result(
    request_id: String,
    content_json: String,
    is_error: bool,
) -> bool {
    let sender = {
        let mut pending = pending_frontend_calls()
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        pending.remove(request_id.trim())
    };
    if let Some(tx) = sender {
        tx.send((content_json, is_error)).is_ok()
    } else {
        false
    }
}

#[tauri::command]
pub async fn mcp_client_discover_tools(
    server_url: String,
    bearer_profile_id: Option<String>,
    app: tauri::AppHandle,
) -> Result<serde_json::Value, String> {
    let validated_url = validate_mcp_server_url(&server_url)?;
    let bearer_key =
        resolve_optional_bearer_key_async(app, bearer_profile_id, validated_url.clone()).await?;
    let pool = mcp_client_pool();
    let (client, uses_proxy) = pool.get_client_with_proxy_flag_async().await?;
    preflight_proxied_mcp_target(&validated_url, uses_proxy).await?;
    discover_tools_with_pool(pool, &client, validated_url.as_str(), bearer_key.as_deref()).await
}

#[tauri::command]
pub async fn mcp_client_call_tool(
    server_url: String,
    tool_name: String,
    arguments: serde_json::Value,
    bearer_profile_id: Option<String>,
    request_id: Option<String>,
    app: tauri::AppHandle,
) -> Result<serde_json::Value, String> {
    run_cancellable_mcp_call(request_id, async move {
        let validated_url = validate_mcp_server_url(&server_url)?;
        let bearer_key =
            resolve_optional_bearer_key_async(app, bearer_profile_id, validated_url.clone())
                .await?;
        let pool = mcp_client_pool();
        let (client, uses_proxy) = pool.get_client_with_proxy_flag_async().await?;
        preflight_proxied_mcp_target(&validated_url, uses_proxy).await?;
        call_tool_with_pool(
            pool,
            &client,
            validated_url.as_str(),
            &tool_name,
            arguments,
            bearer_key.as_deref(),
        )
        .await
    })
    .await
}

#[tauri::command]
pub async fn mcp_client_cancel(request_id: String) -> bool {
    cancel_mcp_client_request(&request_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::assistant_sessions::{
        AssistantSessionStore, OrdisEmotionSaveInput, OrdisEpisodeInput, OrdisGoalUpsertInput,
        OrdisMemoryUpsertInput, SessionUpsertInput,
    };

    static TEST_SERVER_MUTEX: Mutex<()> = Mutex::new(());

    fn build_loopback_test_client() -> reqwest::Client {
        reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(10))
            .build()
            .expect("test client build failed")
    }

    fn current_server_key_for_test() -> String {
        let guard = server_state().lock().unwrap();
        guard.as_ref().expect("server not running").auth_key.clone()
    }

    #[test]
    fn url_validation_enforces_https_and_blocks_ssrf_targets() {
        assert!(validate_mcp_server_url("https://mcp.example.com/mcp").is_ok());
        assert!(validate_mcp_server_url("http://127.0.0.1:17891/mcp").is_ok());
        assert!(validate_mcp_server_url("http://localhost:8080/mcp").is_ok());
        assert!(validate_mcp_server_url("http://[::1]:8080/mcp").is_ok());
        assert!(validate_mcp_server_url("https://127.0.0.1:8443/mcp").is_ok());

        for bad in [
            "",
            "http://mcp.example.com/mcp",
            "https://10.0.0.5/mcp",
            "https://172.16.0.10/mcp",
            "https://192.168.1.50/mcp",
            "https://169.254.169.254/latest/meta-data",
            "https://100.64.0.1/mcp",
            "https://[fc00::1]/mcp",
            "https://[fe80::1]/mcp",
            "https://user:pass@mcp.example.com/mcp",
            "file:///C:/Windows/win.ini",
        ] {
            let err = validate_mcp_server_url(bad).unwrap_err();
            assert_eq!(err, crate::i18n_error::code("MCP_CLIENT_URL_INVALID"), "url: {bad}");
        }
    }

    #[test]
    fn production_http_client_builds_cleanly() {
        assert!(build_mcp_http_client().is_ok());
    }

    #[test]
    fn bounded_line_reader_rejects_oversized_lines_without_buffering_them() {
        let mut ok = std::io::Cursor::new(b"POST /mcp HTTP/1.1\r\n".to_vec());
        assert_eq!(
            read_bounded_line(&mut ok, 64).unwrap().as_deref(),
            Some("POST /mcp HTTP/1.1\r\n")
        );
        assert_eq!(read_bounded_line(&mut ok, 64), Ok(None));

        let mut endless = std::io::Cursor::new(vec![b'a'; 64 * 1024]);
        assert_eq!(read_bounded_line(&mut endless, 100), Err(ReadError::TooLarge));
        assert_eq!(endless.position(), 101);

        let mut exact = std::io::Cursor::new(b"abc\n".to_vec());
        assert_eq!(read_bounded_line(&mut exact, 4).unwrap().as_deref(), Some("abc\n"));
        let mut over = std::io::Cursor::new(b"abcd\n".to_vec());
        assert_eq!(read_bounded_line(&mut over, 4), Err(ReadError::TooLarge));

        let mut truncated = std::io::Cursor::new(b"Host: x".to_vec());
        assert_eq!(read_bounded_line(&mut truncated, 64), Err(ReadError::Malformed));
    }

    #[test]
    fn chunked_body_validates_sizes_and_crlf() {
        let read = |raw: &[u8], max: usize| read_chunked_body(&mut std::io::Cursor::new(raw.to_vec()), max);
        assert_eq!(read(b"5\r\nhello\r\n6;ext=1\r\n world\r\n0\r\n\r\n", 64).unwrap(), b"hello world");
        assert_eq!(read(b"5\r\nhelloXX0\r\n\r\n", 64), Err(ReadError::Malformed));
        assert_eq!(read(b"+5\r\nhello\r\n0\r\n\r\n", 64), Err(ReadError::Malformed));
        assert_eq!(read(b"5\r\nhel", 64), Err(ReadError::Malformed));
        assert_eq!(read(b"10\r\n", 8), Err(ReadError::TooLarge));
        let mut long_size_line = vec![b'0'; MAX_CHUNK_LINE_BYTES * 4];
        long_size_line.extend_from_slice(b"5\r\nhello\r\n0\r\n\r\n");
        assert_eq!(read(&long_size_line, 64), Err(ReadError::Malformed));
    }

    fn goal_input(id: &str) -> OrdisGoalUpsertInput {
        OrdisGoalUpsertInput {
            id: id.into(),
            title: format!("Goal {id}"),
            goal_type: "farm_target".into(),
            target_json: "{}".into(),
            status: "active".into(),
            progress_summary: String::new(),
            last_checked_ms: 1_700_000_000_000,
            last_notified_ms: 0,
            created_at_ms: 1_700_000_000_000,
            updated_at_ms: 1_700_000_000_000,
        }
    }

    #[test]
    fn builtin_tools_ignore_caller_supplied_scope() {
        let store = Arc::new(
            AssistantSessionStore::open(std::path::Path::new(":memory:"))
                .expect("in-memory sqlite failed"),
        );
        store.goal_upsert(Some("acc-b"), &goal_input("goal-b")).unwrap();

        let backend_b = McpBackend::Direct {
            store: Arc::clone(&store),
            default_scope: Some("acc-b".into()),
        };
        let own = execute_builtin_tool(&backend_b, "ordis_list_goals", &serde_json::json!({}))
            .unwrap()
            .unwrap();
        assert_eq!(own["count"], 1);

        let backend_a = McpBackend::Direct {
            store,
            default_scope: Some("acc-a".into()),
        };
        let cross = execute_builtin_tool(
            &backend_a,
            "ordis_list_goals",
            &serde_json::json!({ "scope": "acc-b" }),
        )
        .unwrap()
        .unwrap();
        assert_eq!(cross["scope"], "acc-a");
        assert_eq!(cross["count"], 0);

        for tool in builtin_mcp_tools() {
            assert!(
                tool["inputSchema"]["properties"].get("scope").is_none(),
                "tool {} still advertises scope",
                tool["name"]
            );
        }
    }

    fn spawn_session_mock_server(
        connections: usize,
    ) -> (String, std::thread::JoinHandle<Vec<(String, Option<String>)>>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("mock bind failed");
        let url = format!("http://127.0.0.1:{}/mcp", listener.local_addr().unwrap().port());
        let handle = std::thread::spawn(move || {
            let mut seen = Vec::new();
            for _ in 0..connections {
                let (mut stream, _) = listener.accept().expect("mock accept failed");
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let _ = read_bounded_line(&mut reader, 4096);
                let mut session = None;
                let mut len = 0usize;
                while let Ok(Some(line)) = read_bounded_line(&mut reader, 4096) {
                    if line == "\r\n" {
                        break;
                    }
                    if let Some((k, v)) = line.split_once(':') {
                        match k.trim().to_ascii_lowercase().as_str() {
                            "content-length" => len = v.trim().parse().unwrap_or(0),
                            "mcp-session-id" => session = Some(v.trim().to_string()),
                            _ => {}
                        }
                    }
                }
                let mut body = vec![0u8; len];
                reader.read_exact(&mut body).expect("mock body read failed");
                let req: serde_json::Value = serde_json::from_slice(&body).unwrap();
                let method = req["method"].as_str().unwrap_or("").to_string();
                let (status, headers, result): (&str, Vec<(&str, &str)>, serde_json::Value) =
                    match method.as_str() {
                        "initialize" => (
                            "200 OK",
                            vec![("Mcp-Session-Id", "sess-42")],
                            serde_json::json!({
                                "protocolVersion": MCP_PROTOCOL_VERSION,
                                "serverInfo": { "name": "mock" }
                            }),
                        ),
                        "notifications/initialized" => (
                            "202 Accepted",
                            Vec::new(),
                            serde_json::json!({}),
                        ),
                        "tools/call" if session.as_deref() == Some("sess-42") => (
                            "200 OK",
                            Vec::new(),
                            serde_json::json!({
                                "content": [{ "type": "text", "text": "pong" }],
                                "isError": false
                            }),
                        ),
                        _ => ("400 Bad Request", Vec::new(), serde_json::json!({})),
                    };
                let payload = serde_json::to_vec(&jsonrpc_ok(req["id"].clone(), result)).unwrap();
                write_http_response(&mut stream, status, &headers, &payload);
                seen.push((method, session));
            }
            seen
        });
        (url, handle)
    }

    #[test]
    fn call_tool_initializes_and_forwards_session_id() {
        let (url, server) = spawn_session_mock_server(3);
        let result = tauri::async_runtime::block_on(async {
            let client = build_loopback_test_client();
            call_tool_with_client(&client, &url, "remote_tool", serde_json::json!({}), None).await
        })
        .expect("call_tool failed");
        assert_eq!(result["content"], "pong");
        assert_eq!(result["isError"], false);
        assert_eq!(
            server.join().unwrap(),
            vec![
                ("initialize".to_string(), None),
                ("notifications/initialized".to_string(), Some("sess-42".to_string())),
                ("tools/call".to_string(), Some("sess-42".to_string())),
            ]
        );
    }

    fn raw_http_exchange(port: u16, request: &[u8]) -> (String, Duration) {
        let started = Instant::now();
        let mut stream = TcpStream::connect(("127.0.0.1", port)).expect("raw connect failed");
        stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        stream.write_all(request).expect("raw write failed");
        let mut response = Vec::new();
        let _ = stream.read_to_end(&mut response);
        (String::from_utf8_lossy(&response).into_owned(), started.elapsed())
    }

    #[test]
    fn end_to_end_local_mcp_server_auth_manifest_filtering_sqlite_tools_and_client_bridge() {
        let _lock = TEST_SERVER_MUTEX.lock().unwrap_or_else(|p| p.into_inner());
        let _ = mcp_server_stop();
        update_synced_manifest(Vec::new());

        let store = Arc::new(
            AssistantSessionStore::open(std::path::Path::new(":memory:"))
                .expect("in-memory sqlite failed"),
        );
        let scope = "test-scope-m5";
        store
            .goal_upsert(
                Some(scope),
                &OrdisGoalUpsertInput {
                    id: "goal-torid".into(),
                    title: "Farm Torid Incarnon Adapter".into(),
                    goal_type: "farm_target".into(),
                    target_json: r#"{"item":"Torid"}"#.into(),
                    status: "active".into(),
                    progress_summary: "Circuit tier 3/5".into(),
                    last_checked_ms: 1_700_000_000_000,
                    last_notified_ms: 0,
                    created_at_ms: 1_700_000_000_000,
                    updated_at_ms: 1_700_000_000_000,
                },
            )
            .expect("goal upsert failed");
        store
            .memory_upsert(
                Some(scope),
                &OrdisMemoryUpsertInput {
                    id: "mem-saryn".into(),
                    category: "preference".into(),
                    content: "Operator mains Saryn Prime for Steel Path survival".into(),
                    importance: Some(5),
                    pinned: Some(true),
                    source: Some("test".into()),
                    topic_key: Some("main_warframe".into()),
                    confidence: Some(0.95),
                    seen_count: Some(2),
                    memory_type: Some("semantic".into()),
                    valid_until_ms: None,
                    superseded_by: None,
                    recall_count: Some(0),
                    created_at_ms: 1_700_000_000_000,
                    updated_at_ms: 1_700_000_000_000,
                    last_used_at_ms: Some(1_700_000_000_000),
                    ..Default::default()
                },
            )
            .expect("memory upsert failed");
        store
            .episode_record(
                Some(scope),
                &OrdisEpisodeInput {
                    id: "ep-trade-1".into(),
                    kind: "trade".into(),
                    title: "Sold Glaive Prime Set".into(),
                    summary: "Sold Glaive Prime Set for 180 platinum".into(),
                    entities: vec!["Glaive Prime".into()],
                    importance: Some(4),
                    occurred_at_ms: 1_700_000_000_000,
                    created_at_ms: Some(1_700_000_000_000),
                },
            )
            .expect("episode record failed");
        store
            .emotion_save(
                Some(scope),
                &OrdisEmotionSaveInput {
                    mood: "proud".into(),
                    valence: 0.72,
                    energy: 0.8,
                    affinity: 420,
                    total_turns: 33,
                    streak_days: 5,
                    last_interaction_day: Some("2026-12-04".into()),
                    last_interaction_ms: 1_700_000_000_000,
                    glitch_intensity: Some("classic".into()),
                    updated_at_ms: 1_700_000_000_000,
                },
            )
            .expect("emotion save failed");
        store
            .upsert_turn(
                Some(scope),
                &SessionUpsertInput {
                    id: "sess-eidolon".into(),
                    title: "Eidolon Hydrolyst Hunt Setup".into(),
                    pinned: Some(false),
                    rolling_summary: Some("Discussed Rubico Prime radiation build".into()),
                    summary_upto_seq: Some(1),
                    created_at_ms: 1_700_000_000_000,
                    updated_at_ms: 1_700_000_000_000,
                },
                &[],
            )
            .expect("session upsert failed");

        let manifest = vec![
            serde_json::json!({
                "name": "query_inventory_summary",
                "description": "Read-only inventory summary",
                "inputSchema": { "type": "object", "properties": {} },
                "annotations": { "readOnlyHint": true, "destructiveHint": false }
            }),
            serde_json::json!({
                "name": "delete_all_orders",
                "description": "Destructive action must be filtered out",
                "inputSchema": { "type": "object", "properties": {} },
                "annotations": { "readOnlyHint": true, "destructiveHint": true }
            }),
            serde_json::json!({
                "name": "mutate_memory_unmarked",
                "description": "Missing readOnlyHint must be filtered out",
                "inputSchema": { "type": "object", "properties": {} },
                "annotations": { "destructiveHint": false }
            }),
        ];

        assert_eq!(
            mcp_server_get_client_config().unwrap_err(),
            crate::i18n_error::code("MCP_SERVER_NOT_RUNNING")
        );

        let status = start_server_with_backend(
            Some(0),
            Some(manifest),
            McpBackend::Direct {
                store: Arc::clone(&store),
                default_scope: Some(scope.to_string()),
            },
        )
        .expect("server start failed");

        assert!(status.running);
        assert!(status.port > 0);
        assert_eq!(status.url, format!("http://127.0.0.1:{}/mcp", status.port));
        assert_eq!(status.tool_count, 6);
        assert!(status.auth_header_preview.starts_with("Bearer "));

        let config_json = mcp_server_get_client_config().expect("client config failed");
        let parsed_cfg: serde_json::Value =
            serde_json::from_str(&config_json).expect("valid config json");
        let auth_key = current_server_key_for_test();
        assert_eq!(
            parsed_cfg["mcpServers"][MCP_SERVER_NAME]["url"],
            status.url
        );
        assert_eq!(
            parsed_cfg["mcpServers"][MCP_SERVER_NAME]["headers"]["Authorization"],
            format!("Bearer {auth_key}")
        );

        tauri::async_runtime::block_on(async {
            let client = build_loopback_test_client();

            // 1. 401 without Bearer
            let unauth = client
                .post(&status.url)
                .json(&serde_json::json!({"jsonrpc":"2.0","id":1,"method":"ping"}))
                .send()
                .await
                .expect("unauth request failed");
            assert_eq!(unauth.status().as_u16(), 401);

            // 2. 401 with wrong Bearer
            let wrong_auth = client
                .post(&status.url)
                .header("Authorization", "Bearer wrong-key")
                .json(&serde_json::json!({"jsonrpc":"2.0","id":1,"method":"ping"}))
                .send()
                .await
                .expect("wrong auth request failed");
            assert_eq!(wrong_auth.status().as_u16(), 401);

            // 3. 404 on wrong path and 405 on GET
            let not_found = client
                .post(format!("http://127.0.0.1:{}/other", status.port))
                .header("Authorization", format!("Bearer {auth_key}"))
                .send()
                .await
                .expect("404 request failed");
            assert_eq!(not_found.status().as_u16(), 404);

            let method_not_allowed = client
                .get(&status.url)
                .header("Authorization", format!("Bearer {auth_key}"))
                .send()
                .await
                .expect("405 request failed");
            assert_eq!(method_not_allowed.status().as_u16(), 405);

            // 4. 413 Payload Too Large (> 512 KiB)
            let oversized = "a".repeat(MAX_HTTP_BODY_BYTES + 128);
            let too_large = client
                .post(&status.url)
                .header("Authorization", format!("Bearer {auth_key}"))
                .body(oversized)
                .send()
                .await
                .expect("413 request failed");
            assert_eq!(too_large.status().as_u16(), 413);

            // 4b. Oversized header line and POST without body framing
            let mut huge_header = b"POST /mcp HTTP/1.1\r\nX-Fill: ".to_vec();
            huge_header.extend(std::iter::repeat(b'a').take(MAX_HTTP_HEADER_BYTES + 1024));
            let (resp, _) = raw_http_exchange(status.port, &huge_header);
            assert!(resp.starts_with("HTTP/1.1 431"), "unexpected response: {resp}");

            let unframed = format!(
                "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer {auth_key}\r\n\r\n"
            );
            let (resp, elapsed) = raw_http_exchange(status.port, unframed.as_bytes());
            assert!(resp.starts_with("HTTP/1.1 200"), "unexpected response: {resp}");
            assert!(resp.contains("-32700"), "expected parse error: {resp}");
            assert!(elapsed < Duration::from_secs(3), "unframed POST took {elapsed:?}");

            // 5. 200 on initialize, ping, and notifications/initialized directly
            let init_resp = client
                .post(&status.url)
                .header("Authorization", format!("Bearer {auth_key}"))
                .json(&serde_json::json!({"jsonrpc":"2.0","id":10,"method":"initialize","params":{}}))
                .send()
                .await
                .expect("init request failed");
            assert_eq!(init_resp.status().as_u16(), 200);
            let init_body: serde_json::Value = init_resp.json().await.expect("init json");
            assert_eq!(init_body["result"]["protocolVersion"], MCP_PROTOCOL_VERSION);
            assert_eq!(init_body["result"]["serverInfo"]["name"], MCP_SERVER_NAME);

            let notif_resp = client
                .post(&status.url)
                .header("Authorization", format!("Bearer {auth_key}"))
                .json(&serde_json::json!({"jsonrpc":"2.0","method":"notifications/initialized"}))
                .send()
                .await
                .expect("notifications/initialized failed");
            assert_eq!(notif_resp.status().as_u16(), 200);
            let notif_body: serde_json::Value = notif_resp.json().await.expect("notif json");
            assert_eq!(notif_body["result"], serde_json::json!({}));

            let ping_resp = client
                .post(&status.url)
                .header("Authorization", format!("Bearer {auth_key}"))
                .json(&serde_json::json!({"jsonrpc":"2.0","id":11,"method":"ping"}))
                .send()
                .await
                .expect("ping failed");
            assert_eq!(ping_resp.status().as_u16(), 200);
            let ping_body: serde_json::Value = ping_resp.json().await.expect("ping json");
            assert_eq!(ping_body["result"], serde_json::json!({}));

            // 6. Client bridge discover_tools against live local server
            let discovered = discover_tools_with_client(&client, &status.url, Some(&auth_key))
                .await
                .expect("discover_tools failed");
            assert_eq!(discovered["ok"], true);
            assert_eq!(discovered["serverName"], MCP_SERVER_NAME);
            assert_eq!(discovered["protocolVersion"], MCP_PROTOCOL_VERSION);
            let tool_names: Vec<String> = discovered["tools"]
                .as_array()
                .expect("tools array")
                .iter()
                .filter_map(|t| t.get("name").and_then(serde_json::Value::as_str).map(str::to_string))
                .collect();
            assert!(tool_names.contains(&"ordis_list_goals".to_string()));
            assert!(tool_names.contains(&"ordis_search_memories".to_string()));
            assert!(tool_names.contains(&"ordis_search_past_sessions".to_string()));
            assert!(tool_names.contains(&"ordis_list_episodes".to_string()));
            assert!(tool_names.contains(&"ordis_get_emotion_state".to_string()));
            assert!(tool_names.contains(&"ordis_get_interruptibility".to_string()));
            assert_eq!(tool_names.len(), 6);
            assert!(!tool_names.contains(&"query_inventory_summary".to_string()));
            assert!(!tool_names.contains(&"delete_all_orders".to_string()));
            assert!(!tool_names.contains(&"mutate_memory_unmarked".to_string()));

            // 7. Client bridge call_tool: ordis_list_goals against live SQLite
            let goals_res = call_tool_with_client(
                &client,
                &status.url,
                "ordis_list_goals",
                serde_json::json!({ "status": "active" }),
                Some(&auth_key),
            )
            .await
            .expect("ordis_list_goals failed");
            assert_eq!(goals_res["ok"], true);
            assert_eq!(goals_res["isError"], false);
            let goals_payload: serde_json::Value =
                serde_json::from_str(goals_res["content"].as_str().unwrap()).unwrap();
            assert_eq!(goals_payload["count"], 1);
            assert_eq!(goals_payload["goals"][0]["title"], "Farm Torid Incarnon Adapter");

            // 8. Client bridge call_tool: ordis_search_memories against live SQLite
            let mem_res = call_tool_with_client(
                &client,
                &status.url,
                "ordis_search_memories",
                serde_json::json!({ "query": "Saryn Prime" }),
                Some(&auth_key),
            )
            .await
            .expect("ordis_search_memories failed");
            assert_eq!(mem_res["ok"], true);
            assert_eq!(mem_res["isError"], false);
            let mem_payload: serde_json::Value =
                serde_json::from_str(mem_res["content"].as_str().unwrap()).unwrap();
            assert_eq!(mem_payload["count"], 1);
            assert!(mem_payload["hits"][0]["record"]["content"]
                .as_str()
                .unwrap()
                .contains("Saryn Prime"));

            // 9. Client bridge call_tool: ordis_list_episodes, ordis_search_past_sessions,
            //    ordis_get_emotion_state, ordis_get_interruptibility
            let ep_res = call_tool_with_client(
                &client,
                &status.url,
                "ordis_list_episodes",
                serde_json::json!({ "limit": 5 }),
                Some(&auth_key),
            )
            .await
            .expect("ordis_list_episodes failed");
            assert_eq!(ep_res["isError"], false);
            let ep_payload: serde_json::Value =
                serde_json::from_str(ep_res["content"].as_str().unwrap()).unwrap();
            assert_eq!(ep_payload["count"], 1);
            assert_eq!(ep_payload["episodes"][0]["title"], "Sold Glaive Prime Set");

            let sess_res = call_tool_with_client(
                &client,
                &status.url,
                "ordis_search_past_sessions",
                serde_json::json!({ "query": "Rubico" }),
                Some(&auth_key),
            )
            .await
            .expect("ordis_search_past_sessions failed");
            assert_eq!(sess_res["isError"], false);
            let sess_payload: serde_json::Value =
                serde_json::from_str(sess_res["content"].as_str().unwrap()).unwrap();
            assert_eq!(sess_payload["count"], 1);
            assert_eq!(sess_payload["hits"][0]["sessionId"], "sess-eidolon");

            let emo_res = call_tool_with_client(
                &client,
                &status.url,
                "ordis_get_emotion_state",
                serde_json::json!({}),
                Some(&auth_key),
            )
            .await
            .expect("ordis_get_emotion_state failed");
            assert_eq!(emo_res["isError"], false);
            let emo_payload: serde_json::Value =
                serde_json::from_str(emo_res["content"].as_str().unwrap()).unwrap();
            assert_eq!(emo_payload["state"]["mood"], "proud");
            assert_eq!(emo_payload["state"]["affinity"], 420);

            let int_res = call_tool_with_client(
                &client,
                &status.url,
                "ordis_get_interruptibility",
                serde_json::json!({}),
                Some(&auth_key),
            )
            .await
            .expect("ordis_get_interruptibility failed");
            assert_eq!(int_res["isError"], false);
            let int_payload: serde_json::Value =
                serde_json::from_str(int_res["content"].as_str().unwrap()).unwrap();
            assert!(int_payload.get("notificationState").is_some());

            // 10. Unknown / non-read-only tool returns JSON-RPC error -32601
            let unknown_res = call_tool_with_client(
                &client,
                &status.url,
                "delete_all_orders",
                serde_json::json!({}),
                Some(&auth_key),
            )
            .await;
            assert!(unknown_res.is_err());
            assert!(unknown_res
                .unwrap_err()
                .starts_with("ERR::MCP_CLIENT_PROTOCOL_INVALID"));
        });

        assert!(mcp_server_stop());
        assert!(!mcp_server_status().running);
        assert!(!mcp_server_stop());
    }

    #[test]
    fn synced_readonly_manifest_merges_and_executes_via_frontend_bridge() {
        let _lock = TEST_SERVER_MUTEX.lock().unwrap_or_else(|p| p.into_inner());
        let _ = mcp_server_stop();
        update_synced_manifest(Vec::new());

        let store = Arc::new(
            AssistantSessionStore::open(std::path::Path::new(":memory:"))
                .expect("in-memory sqlite failed"),
        );
        let manifest = vec![
            serde_json::json!({
                "name": "search_catalog",
                "description": "Search Warframe item catalog",
                "inputSchema": { "type": "object", "properties": { "queries": { "type": "array" } } },
                "annotations": { "readOnlyHint": true, "destructiveHint": false }
            }),
            serde_json::json!({
                "name": "propose_app_actions",
                "description": "Mutating tool must be excluded",
                "inputSchema": { "type": "object", "properties": {} },
                "annotations": { "readOnlyHint": false, "destructiveHint": true }
            }),
        ];

        let status = start_server_with_backend(
            Some(0),
            Some(manifest),
            McpBackend::DirectBridged {
                store,
                default_scope: Some("bridge-scope".into()),
                dispatcher: Arc::new(|tool_name, args| {
                    Ok((
                        serde_json::json!({
                            "bridgedTool": tool_name,
                            "receivedArgs": args
                        })
                        .to_string(),
                        false,
                    ))
                }),
            },
        )
        .expect("bridged server start failed");

        assert_eq!(status.tool_count, 7);
        let auth_key = current_server_key_for_test();

        tauri::async_runtime::block_on(async {
            let client = build_loopback_test_client();
            let discovered = discover_tools_with_client(&client, &status.url, Some(&auth_key))
                .await
                .expect("discover failed");
            let names: Vec<String> = discovered["tools"]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(|t| t.get("name").and_then(serde_json::Value::as_str).map(str::to_string))
                .collect();
            assert_eq!(names.len(), 7);
            assert!(names.contains(&"search_catalog".to_string()));
            assert!(!names.contains(&"propose_app_actions".to_string()));

            let call_res = call_tool_with_client(
                &client,
                &status.url,
                "search_catalog",
                serde_json::json!({ "queries": ["Torid"] }),
                Some(&auth_key),
            )
            .await
            .expect("bridged call failed");
            assert_eq!(call_res["isError"], false);
            let payload: serde_json::Value =
                serde_json::from_str(call_res["content"].as_str().unwrap()).unwrap();
            assert_eq!(payload["bridgedTool"], "search_catalog");
            assert_eq!(payload["receivedArgs"]["queries"][0], "Torid");
        });

        assert!(mcp_server_stop());
        update_synced_manifest(Vec::new());
    }

    #[test]
    fn slow_drip_unauthenticated_connection_closes_at_total_header_deadline() {
        let _lock = TEST_SERVER_MUTEX.lock().unwrap_or_else(|p| p.into_inner());
        let _ = mcp_server_stop();
        let store = Arc::new(
            AssistantSessionStore::open(std::path::Path::new(":memory:"))
                .expect("in-memory sqlite failed"),
        );
        let status = start_server_with_backend_and_timeout(
            Some(0),
            None,
            McpBackend::Direct {
                store,
                default_scope: Some("slow-drip-scope".into()),
            },
            Duration::from_millis(260),
        )
        .expect("server start failed");

        let started = Instant::now();
        let mut stream = TcpStream::connect(("127.0.0.1", status.port)).expect("connect failed");
        stream.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        stream.write_all(b"POST /mcp HTTP/1.1\r\nX-Drip: ").unwrap();
        let _ = stream.flush();

        // Drip bytes faster than timeout; total deadline must still expire without resetting.
        for _ in 0..12 {
            std::thread::sleep(Duration::from_millis(40));
            if stream.write_all(b"a").is_err() {
                break;
            }
            let _ = stream.flush();
            if started.elapsed() > Duration::from_millis(450) {
                break;
            }
        }
        let mut resp = Vec::new();
        let _ = stream.read_to_end(&mut resp);
        let elapsed = started.elapsed();
        let text = String::from_utf8_lossy(&resp);
        assert!(
            text.starts_with("HTTP/1.1 408") || text.is_empty(),
            "expected 408 or closed socket, got: {text}"
        );
        assert!(
            elapsed < Duration::from_millis(1200),
            "slow-drip connection held slot too long: {elapsed:?}"
        );

        assert!(mcp_server_stop());
    }

    #[test]
    fn stop_server_drains_pending_frontend_calls_and_joins_active_workers() {
        let _lock = TEST_SERVER_MUTEX.lock().unwrap_or_else(|p| p.into_inner());
        let _ = mcp_server_stop();
        let store = Arc::new(
            AssistantSessionStore::open(std::path::Path::new(":memory:"))
                .expect("in-memory sqlite failed"),
        );
        let status = start_server_with_backend_and_timeout(
            Some(0),
            None,
            McpBackend::Direct {
                store,
                default_scope: Some("drain-scope".into()),
            },
            Duration::from_secs(10),
        )
        .expect("server start failed");

        let (tx, rx) = mpsc::channel::<(String, bool)>();
        {
            let mut pending = pending_frontend_calls().lock().unwrap();
            pending.insert("mcp-fe-drain-test".into(), tx);
        }

        // Hold an open unauthenticated TCP connection active while stopping the server.
        let mut idle_conn = TcpStream::connect(("127.0.0.1", status.port)).expect("connect failed");
        let _ = idle_conn.write_all(b"POST /mcp HTTP/1.1\r\n");
        let _ = idle_conn.flush();
        std::thread::sleep(Duration::from_millis(40));

        let stop_started = Instant::now();
        assert!(mcp_server_stop());
        let stop_elapsed = stop_started.elapsed();
        assert!(
            stop_elapsed < Duration::from_secs(2),
            "mcp_server_stop hung on active worker: {stop_elapsed:?}"
        );

        assert_eq!(
            rx.recv_timeout(Duration::from_millis(100)),
            Err(mpsc::RecvTimeoutError::Disconnected)
        );
        assert!(pending_frontend_calls().lock().unwrap().is_empty());
        drop(idle_conn);
    }

    #[test]
    fn mcp_client_pool_reuses_session_and_reinitializes_on_404_and_400() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("mock bind failed");
        let url = format!("http://127.0.0.1:{}/mcp", listener.local_addr().unwrap().port());
        let server = std::thread::spawn(move || {
            let mut seen = Vec::new();
            let mut init_count = 0usize;
            let mut call_count = 0usize;
            for _ in 0..12 {
                let (mut stream, _) = listener.accept().expect("mock accept failed");
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let _ = read_bounded_line(&mut reader, 4096);
                let mut session = None;
                let mut len = 0usize;
                while let Ok(Some(line)) = read_bounded_line(&mut reader, 4096) {
                    if line == "\r\n" {
                        break;
                    }
                    if let Some((k, v)) = line.split_once(':') {
                        match k.trim().to_ascii_lowercase().as_str() {
                            "content-length" => len = v.trim().parse().unwrap_or(0),
                            "mcp-session-id" => session = Some(v.trim().to_string()),
                            _ => {}
                        }
                    }
                }
                let mut body = vec![0u8; len];
                reader.read_exact(&mut body).expect("mock body read failed");
                let req: serde_json::Value = serde_json::from_slice(&body).unwrap();
                let method = req["method"].as_str().unwrap_or("").to_string();
                let (status, sid_hdr, result) = match method.as_str() {
                    "initialize" => {
                        init_count += 1;
                        (
                            "200 OK",
                            Some(format!("sess-{init_count}")),
                            serde_json::json!({
                                "protocolVersion": MCP_PROTOCOL_VERSION,
                                "serverInfo": { "name": "session-mock" }
                            }),
                        )
                    }
                    "notifications/initialized" => (
                        "202 Accepted",
                        None,
                        serde_json::json!({}),
                    ),
                    "tools/call" => {
                        call_count += 1;
                        match (call_count, session.as_deref()) {
                            (1, Some("sess-1")) | (2, Some("sess-1")) => (
                                "200 OK",
                                None,
                                serde_json::json!({
                                    "content": [{ "type": "text", "text": format!("ok-{call_count}") }],
                                    "isError": false
                                }),
                            ),
                            (3, Some("sess-1")) => ("404 Not Found", None, serde_json::json!({})),
                            (4, Some("sess-2")) => (
                                "200 OK",
                                None,
                                serde_json::json!({
                                    "content": [{ "type": "text", "text": "recovered-404" }],
                                    "isError": false
                                }),
                            ),
                            (5, Some("sess-2")) => ("400 Bad Request", None, serde_json::json!({})),
                            (6, Some("sess-3")) => (
                                "200 OK",
                                None,
                                serde_json::json!({
                                    "content": [{ "type": "text", "text": "recovered-400" }],
                                    "isError": false
                                }),
                            ),
                            _ => ("500 Internal Server Error", None, serde_json::json!({})),
                        }
                    }
                    _ => ("400 Bad Request", None, serde_json::json!({})),
                };
                let payload = serde_json::to_vec(&jsonrpc_ok(req["id"].clone(), result)).unwrap();
                let headers: Vec<(&str, &str)> = sid_hdr
                    .as_deref()
                    .map(|s| vec![("Mcp-Session-Id", s)])
                    .unwrap_or_default();
                write_http_response(&mut stream, status, &headers, &payload);
                seen.push((method, session));
            }
            seen
        });

        let pool = McpClientPool::new();
        let client = build_mcp_http_client().expect("production mcp client build failed");
        tauri::async_runtime::block_on(async {
            let r1 = call_tool_with_pool(&pool, &client, &url, "ping_tool", serde_json::json!({}), Some("tok"))
                .await
                .unwrap();
            assert_eq!(r1["content"], "ok-1");

            let r2 = call_tool_with_pool(&pool, &client, &url, "ping_tool", serde_json::json!({}), Some("tok"))
                .await
                .unwrap();
            assert_eq!(r2["content"], "ok-2");

            let r3 = call_tool_with_pool(&pool, &client, &url, "ping_tool", serde_json::json!({}), Some("tok"))
                .await
                .unwrap();
            assert_eq!(r3["content"], "recovered-404");

            let r4 = call_tool_with_pool(&pool, &client, &url, "ping_tool", serde_json::json!({}), Some("tok"))
                .await
                .unwrap();
            assert_eq!(r4["content"], "recovered-400");
        });

        let seen = server.join().unwrap();
        assert_eq!(
            seen,
            vec![
                ("initialize".into(), None),
                ("notifications/initialized".into(), Some("sess-1".into())),
                ("tools/call".into(), Some("sess-1".into())),
                ("tools/call".into(), Some("sess-1".into())),
                ("tools/call".into(), Some("sess-1".into())),
                ("initialize".into(), None),
                ("notifications/initialized".into(), Some("sess-2".into())),
                ("tools/call".into(), Some("sess-2".into())),
                ("tools/call".into(), Some("sess-2".into())),
                ("initialize".into(), None),
                ("notifications/initialized".into(), Some("sess-3".into())),
                ("tools/call".into(), Some("sess-3".into())),
            ]
        );
    }

    #[test]
    fn mcp_safe_dns_resolver_exempts_loopback_literals() {
        use reqwest::dns::Resolve as _;
        use std::str::FromStr as _;

        let resolver = McpSafeDnsResolver::system(HashSet::new());
        let rt = tauri::async_runtime::handle();
        for host in ["localhost", "127.0.0.1", "::1"] {
            let name = reqwest::dns::Name::from_str(host).unwrap();
            let resolved: Vec<SocketAddr> = rt
                .block_on(resolver.resolve(name))
                .unwrap_or_else(|e| panic!("loopback host {host} should resolve: {e}"))
                .collect();
            assert!(!resolved.is_empty());
            assert!(resolved.iter().all(|a| a.ip().is_loopback()));
        }

        let (url, server) = spawn_session_mock_server(3);
        let pool = McpClientPool::new();
        let res = rt
            .block_on(async {
                let client = pool.get_client_async().await?;
                call_tool_with_pool(&pool, &client, &url, "direct_loopback", serde_json::json!({}), None).await
            })
            .expect("production loopback call failed");
        assert_eq!(res["content"], "pong");
        server.join().unwrap();
    }

    #[test]
    fn mcp_client_loopback_bypasses_proxy_while_remote_https_uses_resolved_proxy_and_dns_guard() {
        use reqwest::dns::Resolve as _;
        use std::str::FromStr as _;

        let rt = tauri::async_runtime::handle();

        // 1. McpSafeDnsResolver exempts only configured public/loopback proxy hosts and loopback literals, blocking private LAN & SSRF DNS rebinding.
        let mut exempt = HashSet::new();
        exempt.insert("proxy.corp.local".to_string());
        let proxy_lan: SocketAddr = "10.0.0.8:0".parse().unwrap();
        let dns_with_private_proxy = McpSafeDnsResolver::with_lookup_and_proxy_hosts(
            move |_| Ok(vec![proxy_lan]),
            exempt.clone(),
        );
        let proxy_name = reqwest::dns::Name::from_str("proxy.corp.local").unwrap();
        let proxy_name_blocked = reqwest::dns::Name::from_str("proxy.corp.local").unwrap();
        assert!(
            rt.block_on(dns_with_private_proxy.resolve(proxy_name_blocked)).is_err(),
            "MCP proxy host resolving to private LAN IP must be blocked"
        );

        let proxy_public: SocketAddr = "93.184.216.34:7897".parse().unwrap();
        let dns_with_proxy = McpSafeDnsResolver::with_lookup_and_proxy_hosts(
            move |_| Ok(vec![proxy_public]),
            exempt.clone(),
        );
        let proxy_resolved: Vec<SocketAddr> = rt
            .block_on(dns_with_proxy.resolve(proxy_name))
            .expect("configured public proxy host should resolve")
            .collect();
        assert_eq!(proxy_resolved, vec![proxy_public]);

        for blocked_ip in [
            "10.0.0.8:0",
            "192.168.1.5:0",
            "127.0.0.1:0",
            "169.254.169.254:0",
            "[fe80::1]:0",
        ] {
            let addr: SocketAddr = blocked_ip.parse().unwrap();
            let dns_rebind = McpSafeDnsResolver::with_lookup_and_proxy_hosts(
                move |_| Ok(vec![addr]),
                exempt.clone(),
            );
            let target = reqwest::dns::Name::from_str("evil.example").unwrap();
            assert!(
                rt.block_on(dns_rebind.resolve(target)).is_err(),
                "non-proxy remote host resolving to {blocked_ip} must be blocked"
            );
        }

        let public_ip: SocketAddr = "93.184.216.34:0".parse().unwrap();
        let dns_public = McpSafeDnsResolver::with_lookup_and_proxy_hosts(
            move |_| Ok(vec![public_ip]),
            exempt,
        );
        let public_name = reqwest::dns::Name::from_str("mcp.example.com").unwrap();
        let public_resolved: Vec<SocketAddr> = rt
            .block_on(dns_public.resolve(public_name))
            .expect("public host should resolve")
            .collect();
        assert_eq!(public_resolved, vec![public_ip]);

        // 2. Real TCP mock proxy + loopback server: loopback bypasses proxy while remote HTTPS tunnels via CONNECT.
        let proxy_listener = TcpListener::bind("127.0.0.1:0").expect("proxy bind failed");
        let proxy_addr = proxy_listener.local_addr().unwrap();
        let proxy_hits = Arc::new(AtomicUsize::new(0));
        let proxy_hits_srv = Arc::clone(&proxy_hits);
        let proxy_server = std::thread::spawn(move || {
            let (mut stream, _) = proxy_listener.accept().expect("proxy accept failed");
            proxy_hits_srv.fetch_add(1, Ordering::SeqCst);
            let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let first_line = read_bounded_line(&mut reader, 4096)
                .ok()
                .flatten()
                .unwrap_or_default();
            while let Ok(Some(line)) = read_bounded_line(&mut reader, 4096) {
                if line == "\r\n" || line == "\n" {
                    break;
                }
            }
            let _ = stream.write_all(
                b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            );
            let _ = stream.flush();
            first_line
        });

        let win_settings = crate::assistant_proxy::WindowsInternetProxySettings {
            proxy_enable: true,
            proxy_server: Some(proxy_addr.to_string()),
            proxy_override: Some("<local>".into()),
        };
        let plan = crate::assistant_proxy::resolve_system_auto_proxy_plan_with(
            &win_settings,
            &|_| None,
            true,
            &|_| false,
        );
        assert_eq!(plan.all.as_deref(), Some(format!("http://{proxy_addr}").as_str()));
        let client = build_mcp_http_client_from_plan(&plan).expect("proxy client build failed");

        // Loopback 127.0.0.1 and localhost connect directly without hitting the proxy.
        let (loopback_url, loopback_server) = spawn_session_mock_server(6);
        let localhost_url = loopback_url.replace("127.0.0.1", "localhost");
        let pool = McpClientPool::new();
        rt.block_on(async {
            let r_ip = call_tool_with_pool(
                &pool,
                &client,
                &loopback_url,
                "loopback_ip",
                serde_json::json!({}),
                None,
            )
            .await
            .expect("127.0.0.1 loopback should bypass proxy");
            assert_eq!(r_ip["content"], "pong");

            let r_host = call_tool_with_pool(
                &pool,
                &client,
                &localhost_url,
                "loopback_host",
                serde_json::json!({}),
                None,
            )
            .await
            .expect("localhost loopback should bypass proxy");
            assert_eq!(r_host["content"], "pong");

            assert_eq!(
                proxy_hits.load(Ordering::SeqCst),
                0,
                "loopback MCP calls must never contact the configured proxy"
            );

            // Remote HTTPS request must route through the resolved system proxy via CONNECT.
            let _ = client.post("https://mcp.example.com/mcp").send().await;
        });
        loopback_server.join().unwrap();

        let connect_line = proxy_server.join().unwrap();
        assert_eq!(proxy_hits.load(Ordering::SeqCst), 1);
        assert!(
            connect_line.starts_with("CONNECT mcp.example.com:443 "),
            "expected remote HTTPS request to tunnel via resolved proxy, got: {connect_line:?}"
        );

        // 3. With ProxyEnable=0, unreachable loopback env proxy falls back to direct while reachable env proxy is adopted.
        let win_disabled = crate::assistant_proxy::WindowsInternetProxySettings {
            proxy_enable: false,
            proxy_server: None,
            proxy_override: None,
        };
        let env_proxy = |name: &str| match name {
            "HTTPS_PROXY" => Some("http://127.0.0.1:7897".to_string()),
            _ => None,
        };
        let direct_plan = crate::assistant_proxy::resolve_system_auto_proxy_plan_with(
            &win_disabled,
            &env_proxy,
            true,
            &|_| false,
        );
        assert!(direct_plan.https.is_none());
        let env_adopted = crate::assistant_proxy::resolve_system_auto_proxy_plan_with(
            &win_disabled,
            &env_proxy,
            true,
            &|_| true,
        );
        assert_eq!(env_adopted.https.as_deref(), Some("http://127.0.0.1:7897"));
        assert!(crate::assistant_proxy::collect_plan_proxy_hosts(&env_adopted).contains("127.0.0.1"));
    }

    #[test]
    fn parse_mcp_response_payload_matches_expected_id_across_sse_notifications_and_interleaved_ids() {
        let sse = concat!(
            "event: message\n",
            "data: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/progress\",\"params\":{\"progress\":1}}\n\n",
            "event: message\n",
            "data: {\"jsonrpc\":\"2.0\",\"id\":999,\"result\":{\"content\":[{\"type\":\"text\",\"text\":\"wrong\"}]}}\n\n",
            "event: message\n",
            "data: {\"jsonrpc\":\"2.0\",\"id\":7,\"result\":{\"content\":[{\"type\":\"text\",\"text\":\"matched\"}],\"isError\":false}}\n\n",
            "event: message\n",
            "data: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/message\",\"params\":{\"level\":\"info\",\"data\":\"trailing\"}}\n\n"
        );
        let parsed = parse_mcp_response_payload("text/event-stream; charset=utf-8", sse.as_bytes(), 7)
            .expect("matching id in SSE should succeed");
        assert_eq!(parsed["id"], 7);
        assert_eq!(parsed["result"]["content"][0]["text"], "matched");

        // Missing expected id fails closed instead of returning notifications or unrelated responses.
        let missing = parse_mcp_response_payload("text/event-stream", sse.as_bytes(), 8);
        assert_eq!(
            missing.unwrap_err(),
            crate::i18n_error::code("MCP_CLIENT_PROTOCOL_INVALID")
        );

        // Non-SSE JSON rejects mismatched response id.
        let wrong_json = br#"{"jsonrpc":"2.0","id":10,"result":{"ok":true}}"#;
        assert_eq!(
            parse_mcp_response_payload("application/json", wrong_json, 11).unwrap_err(),
            crate::i18n_error::code("MCP_CLIENT_PROTOCOL_INVALID")
        );
        assert_eq!(
            parse_mcp_response_payload("application/json", wrong_json, 10).unwrap()["id"],
            10
        );

        // JSON-RPC batch response selects matching id.
        let batch = br#"[{"jsonrpc":"2.0","id":1,"result":{"v":"a"}},{"jsonrpc":"2.0","id":2,"result":{"v":"b"}}]"#;
        assert_eq!(
            parse_mcp_response_payload("application/json", batch, 2).unwrap()["result"]["v"],
            "b"
        );
    }

    #[test]
    fn mcp_client_cancel_aborts_inflight_and_early_cancelled_calls() {
        let rt = tauri::async_runtime::handle();

        // Early cancellation tombstone aborts immediately before work runs.
        assert!(!cancel_mcp_client_request("mcp-cancel-early-1"));
        let ran = Arc::new(AtomicBool::new(false));
        let ran_clone = Arc::clone(&ran);
        let early_err = rt
            .block_on(run_cancellable_mcp_call(
                Some("mcp-cancel-early-1".into()),
                async move {
                    ran_clone.store(true, Ordering::SeqCst);
                    Ok(serde_json::json!({"ok": true}))
                },
            ))
            .unwrap_err();
        assert_eq!(early_err, crate::i18n_error::code("AI_REQUEST_ABORTED"));
        assert!(!ran.load(Ordering::SeqCst));

        // Active in-flight HTTP MCP call aborts promptly on mcp_client_cancel.
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind failed");
        let url = format!("http://127.0.0.1:{}/mcp", listener.local_addr().unwrap().port());
        let accepted = Arc::new(AtomicBool::new(false));
        let accepted_srv = Arc::clone(&accepted);
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept failed");
            accepted_srv.store(true, Ordering::SeqCst);
            let mut buf = [0u8; 256];
            let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
            let _ = stream.read(&mut buf);
            std::thread::sleep(Duration::from_millis(600));
        });

        let started = Instant::now();
        let accepted_cancel = Arc::clone(&accepted);
        let (call_res, did_cancel) = rt.block_on(async move {
            let canceller = tauri::async_runtime::spawn(async move {
                let deadline = Instant::now() + Duration::from_secs(2);
                while !accepted_cancel.load(Ordering::SeqCst) && Instant::now() < deadline {
                    std::thread::sleep(Duration::from_millis(10));
                }
                mcp_client_cancel("mcp-cancel-active-1".into()).await
            });
            let pool = McpClientPool::new();
            let client = build_mcp_http_client().unwrap();
            let res = run_cancellable_mcp_call(Some("mcp-cancel-active-1".into()), async move {
                call_tool_with_pool(&pool, &client, &url, "slow_tool", serde_json::json!({}), None)
                    .await
            })
            .await;
            let cancelled = canceller.await.unwrap();
            (res, cancelled)
        });
        assert!(did_cancel);
        assert_eq!(call_res.unwrap_err(), crate::i18n_error::code("AI_REQUEST_ABORTED"));
        assert!(started.elapsed() < Duration::from_secs(2));
        server.join().unwrap();
    }

    #[test]
    fn mcp_safe_dns_resolver_allows_clash_tun_dual_stack_fake_ip() {
        let resolver = McpSafeDnsResolver::with_lookup_and_proxy_hosts(
            |_host| {
                Ok(vec![
                    SocketAddr::new("fc00::1".parse().unwrap(), 443),
                    SocketAddr::new("198.18.0.42".parse().unwrap(), 443),
                ])
            },
            HashSet::new(),
        );
        let name: reqwest::dns::Name = "remote.mcp.example".parse().unwrap();
        let resolved: Vec<SocketAddr> = tauri::async_runtime::block_on(async move {
            reqwest::dns::Resolve::resolve(&resolver, name).await
        })
        .expect("Clash TUN dual-stack Fake-IP must pass")
        .collect();
        assert_eq!(resolved.len(), 1);
        assert_eq!(resolved[0].ip().to_string(), "198.18.0.42");
    }

    #[test]
    fn mcp_client_sends_notifications_initialized_before_tools_list() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind failed");
        let url = format!("http://127.0.0.1:{}/mcp", listener.local_addr().unwrap().port());
        let server = std::thread::spawn(move || {
            let mut initialized_notified = false;
            for _ in 0..3 {
                let (mut stream, _) = listener.accept().expect("accept failed");
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let _ = read_bounded_line(&mut reader, 4096);
                let mut len = 0usize;
                while let Ok(Some(line)) = read_bounded_line(&mut reader, 4096) {
                    if line == "\r\n" {
                        break;
                    }
                    if let Some((k, v)) = line.split_once(':') {
                        if k.trim().eq_ignore_ascii_case("content-length") {
                            len = v.trim().parse().unwrap_or(0);
                        }
                    }
                }
                let mut body = vec![0u8; len];
                reader.read_exact(&mut body).unwrap();
                let req: serde_json::Value = serde_json::from_slice(&body).unwrap();
                let method = req["method"].as_str().unwrap_or("");
                match method {
                    "initialize" => {
                        let payload = serde_json::to_vec(&jsonrpc_ok(
                            req["id"].clone(),
                            serde_json::json!({
                                "protocolVersion": MCP_PROTOCOL_VERSION,
                                "serverInfo": { "name": "strict-mcp" }
                            }),
                        ))
                        .unwrap();
                        write_http_response(
                            &mut stream,
                            "200 OK",
                            &[("Mcp-Session-Id", "strict-1")],
                            &payload,
                        );
                    }
                    "notifications/initialized" => {
                        assert!(req.get("id").is_none());
                        initialized_notified = true;
                        write_http_response(&mut stream, "202 Accepted", &[], b"");
                    }
                    "tools/list" => {
                        let resp = if initialized_notified {
                            jsonrpc_ok(req["id"].clone(), serde_json::json!({ "tools": [] }))
                        } else {
                            jsonrpc_error(
                                req["id"].clone(),
                                -32600,
                                "Received request before initialization was complete",
                            )
                        };
                        let payload = serde_json::to_vec(&resp).unwrap();
                        write_http_response(&mut stream, "200 OK", &[], &payload);
                    }
                    _ => write_http_response(&mut stream, "400 Bad Request", &[], b"{}"),
                }
            }
            initialized_notified
        });

        let pool = McpClientPool::new();
        let client = build_loopback_test_client();
        let res = tauri::async_runtime::block_on(discover_tools_with_pool(&pool, &client, &url, None))
            .expect("strict MCP discover_tools must succeed after notifications/initialized");
        assert_eq!(res["serverName"], "strict-mcp");
        assert!(server.join().unwrap());
    }

    #[test]
    fn register_pending_frontend_call_rejects_immediately_after_shutdown() {
        let shutdown = AtomicBool::new(true);
        let (tx, _rx) = mpsc::channel();
        let err = register_pending_frontend_call("mcp-fe-test-shutdown".into(), tx, &shutdown)
            .unwrap_err();
        assert_eq!(err, "Local MCP server stopped");
        assert!(!pending_frontend_calls()
            .lock()
            .unwrap()
            .contains_key("mcp-fe-test-shutdown"));
    }

    #[test]
    fn r2_ordis_07_validate_mcp_server_url_blocks_metadata_lan_and_special_use() {
        for blocked in [
            "https://metadata.goog/mcp",
            "https://foo.metadata.google.internal/mcp",
            "https://evil.localhost/mcp",
            "https://nas.lan/mcp",
            "https://router.home.arpa/mcp",
            "https://gpu-box.ts.net/mcp",
            "https://localhost.localdomain/mcp",
            "https://instance-data/mcp",
            "https://192.0.2.1/mcp",
            "https://[::ffff:192.0.2.1]/mcp",
            "https://198.18.0.1/mcp",
            "https://127.0.0.2.nip.io/mcp",
        ] {
            assert!(
                validate_mcp_server_url(blocked).is_err(),
                "must block MCP URL: {blocked}"
            );
        }
        assert!(validate_mcp_server_url("http://127.0.0.1:8788/mcp").is_ok());
        assert!(validate_mcp_server_url("https://mcp.example.com/rpc").is_ok());
    }

    #[test]
    fn r2_rs_net_17_redact_reqwest_error_strips_url_and_redacts_jsonrpc_error() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let closed_addr = listener.local_addr().unwrap();
        drop(listener);
        let client = build_loopback_test_client();
        for (url_path, secret) in [
            ("/mcp?api_token=mcp_apitok_secret_222", "mcp_apitok_secret_222"),
            ("/mcp?auth_token=mcp_authtok_secret_333", "mcp_authtok_secret_333"),
            ("/mcp?client_secret=mcp_csec_secret_444", "mcp_csec_secret_444"),
            ("/t/mcp_path_secret_555/mcp", "mcp_path_secret_555"),
        ] {
            let err = tauri::async_runtime::block_on(async {
                client
                    .post(format!("http://{closed_addr}{url_path}"))
                    .send()
                    .await
            })
            .unwrap_err();
            let clean = crate::assistant_proxy::redact::redact_reqwest_error(&err);
            assert!(!clean.contains(secret), "leaked {secret} in: {clean}");
        }

        // Remote JSON-RPC error message must be redacted and bounded.
        let srv_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let srv_url = format!(
            "http://127.0.0.1:{}/mcp",
            srv_listener.local_addr().unwrap().port()
        );
        let srv = std::thread::spawn(move || {
            let (mut stream, _) = srv_listener.accept().unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let _ = read_bounded_line(&mut reader, 4096);
            let mut len = 0usize;
            while let Ok(Some(line)) = read_bounded_line(&mut reader, 4096) {
                if line == "\r\n" {
                    break;
                }
                if let Some((k, v)) = line.split_once(':') {
                    if k.trim().eq_ignore_ascii_case("content-length") {
                        len = v.trim().parse().unwrap_or(0);
                    }
                }
            }
            let mut body = vec![0u8; len];
            let _ = reader.read_exact(&mut body);
            let req: serde_json::Value = serde_json::from_slice(&body).unwrap();
            let huge = format!(
                "Bearer sk-proj-supersecret1234567890 {}",
                "X".repeat(500)
            );
            let payload = serde_json::to_vec(&jsonrpc_error(req["id"].clone(), -32000, &huge)).unwrap();
            write_http_response(&mut stream, "200 OK", &[], &payload);
        });
        let parsed_url = reqwest::Url::parse(&srv_url).unwrap();
        let err = tauri::async_runtime::block_on(send_mcp_jsonrpc(
            &client,
            &parsed_url,
            None,
            None,
            1,
            "tools/list",
            serde_json::json!({}),
        ))
        .unwrap_err();
        assert!(!err.contains("sk-proj-supersecret"), "leaked secret: {err}");
        assert!(err.len() < 340, "remote error was not bounded: len={}", err.len());
        srv.join().unwrap();
    }

    #[test]
    fn r2_rs_net_28_arg_u32_clamps_u64_overflow_and_server_preserves_running_on_bind_fail() {
        let _lock = TEST_SERVER_MUTEX.lock().unwrap_or_else(|p| p.into_inner());
        let dir = std::env::temp_dir().join(format!(
            "tl-r2-mcp-u32-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let store = Arc::new(AssistantSessionStore::open(&dir.join("test.sqlite3")).unwrap());
        for i in 0..3 {
            store
                .memory_upsert(
                    Some("__default__"),
                    &OrdisMemoryUpsertInput {
                        id: format!("mem-{i}"),
                        category: "fact".into(),
                        content: format!("Warframe item {i}"),
                        importance: Some(3),
                        pinned: Some(false),
                        source: Some("user".into()),
                        ..Default::default()
                    },
                )
                .unwrap();
        }
        let backend = McpBackend::Direct {
            store: Arc::clone(&store),
            default_scope: Some("__default__".into()),
        };
        let res = execute_builtin_tool(
            &backend,
            "ordis_search_memories",
            &serde_json::json!({ "query": "Warframe", "limit": 4294967296u64 }),
        )
        .unwrap()
        .unwrap();
        let hits = res["hits"].as_array().unwrap();
        assert_eq!(hits.len(), 3, "limit=2^32 must clamp to max, not wrap to 1");

        // Starting on an occupied port must NOT kill an already-running healthy server.
        let running = start_server_with_backend_and_timeout(
            Some(0),
            None,
            backend.clone(),
            Duration::from_secs(2),
        )
        .unwrap();
        let blocker = TcpListener::bind("127.0.0.1:0").unwrap();
        let busy_port = blocker.local_addr().unwrap().port();
        assert!(start_server_with_backend_and_timeout(
            Some(busy_port),
            None,
            backend,
            Duration::from_secs(2),
        )
        .is_err());
        {
            let guard = server_state().lock().unwrap_or_else(|p| p.into_inner());
            let active = guard
                .as_ref()
                .expect("healthy server must remain running after failed rebind");
            assert_eq!(active.port, running.port);
        }
        shutdown();
        drop(blocker);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
