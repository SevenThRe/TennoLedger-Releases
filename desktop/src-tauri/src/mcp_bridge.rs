use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpListener, TcpStream, ToSocketAddrs};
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
const HTTP_IO_TIMEOUT: Duration = Duration::from_secs(10);
const RESPONSE_DRAIN_WINDOW: Duration = Duration::from_millis(80);
const REJECT_WRITE_TIMEOUT: Duration = Duration::from_millis(200);
const CLIENT_CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
const CLIENT_REQUEST_TIMEOUT: Duration = Duration::from_secs(15);

static SERVER_STATE: OnceLock<Mutex<Option<McpServerHandle>>> = OnceLock::new();
static SYNCED_MANIFEST: OnceLock<Mutex<Vec<serde_json::Value>>> = OnceLock::new();
static PENDING_FRONTEND_CALLS: OnceLock<Mutex<HashMap<String, mpsc::Sender<(String, bool)>>>> =
    OnceLock::new();
static KEY_SEQ: AtomicU64 = AtomicU64::new(1);
static CALL_SEQ: AtomicU64 = AtomicU64::new(1);
const FRONTEND_TOOL_TIMEOUT: Duration = Duration::from_secs(8);
const MAX_PENDING_FRONTEND_CALLS: usize = 32;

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

struct McpServerHandle {
    port: u16,
    url: String,
    auth_key: String,
    has_frontend_bridge: bool,
    shutdown_flag: Arc<AtomicBool>,
    join_handle: Option<std::thread::JoinHandle<()>>,
}

struct ActiveConnGuard(Arc<AtomicUsize>);

impl Drop for ActiveConnGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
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

fn execute_synced_frontend_tool(
    backend: &McpBackend,
    tool_name: &str,
    args: &serde_json::Value,
) -> Option<Result<(String, bool), String>> {
    if !backend.supports_frontend_bridge() || !is_synced_readonly_tool(tool_name) {
        return None;
    }
    match backend {
        McpBackend::App(app) => {
            let seq = CALL_SEQ.fetch_add(1, Ordering::Relaxed);
            let req_id = format!("mcp-fe-{}-{}", std::process::id(), seq);
            let (tx, rx) = mpsc::channel::<(String, bool)>();
            {
                let mut pending = pending_frontend_calls()
                    .lock()
                    .unwrap_or_else(|p| p.into_inner());
                if pending.len() >= MAX_PENDING_FRONTEND_CALLS {
                    return Some(Err("Too many concurrent MCP frontend tool calls".into()));
                }
                pending.insert(req_id.clone(), tx);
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
                Err(_) => Some(Err("Frontend tool execution timed out".into())),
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
            .map(|n| (n as u32).clamp(1, max))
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

fn handle_jsonrpc_body(backend: &McpBackend, body: &[u8]) -> serde_json::Value {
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
                None => match execute_synced_frontend_tool(backend, tool_name, &arguments) {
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
}

/// Reads one `\n`-terminated line of at most `limit` bytes; `Ok(None)` on clean EOF.
fn read_bounded_line<R: BufRead>(reader: &mut R, limit: usize) -> Result<Option<String>, ReadError> {
    let mut buf = Vec::new();
    let n = reader
        .by_ref()
        .take(limit as u64 + 1)
        .read_until(b'\n', &mut buf)
        .map_err(|_| ReadError::Malformed)?;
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
        let line = read_bounded_line(reader, MAX_CHUNK_LINE_BYTES)
            .map_err(|_| ReadError::Malformed)?
            .ok_or(ReadError::Malformed)?;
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
            .map_err(|_| ReadError::Malformed)?;
        let mut crlf = [0u8; 2];
        reader
            .read_exact(&mut crlf)
            .map_err(|_| ReadError::Malformed)?;
        if &crlf != b"\r\n" {
            return Err(ReadError::Malformed);
        }
    }
    Ok(out)
}

fn handle_http_connection(mut stream: TcpStream, expected_auth_key: &str, backend: &McpBackend) {
    let _ = stream.set_read_timeout(Some(HTTP_IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(HTTP_IO_TIMEOUT));

    let Ok(read_stream) = stream.try_clone() else {
        return;
    };
    let mut reader = BufReader::new(read_stream);

    let request_line = match read_bounded_line(&mut reader, MAX_HTTP_REQUEST_LINE_BYTES) {
        Ok(Some(line)) => line,
        Ok(None) => return,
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
        let remaining = MAX_HTTP_HEADER_BYTES.saturating_sub(header_bytes);
        let line = match read_bounded_line(&mut reader, remaining) {
            Ok(Some(line)) => line,
            Ok(None) => break,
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
        write_http_response(&mut stream, "404 Not Found", &[], br#"{"error":"Not Found"}"#);
        return;
    }

    if method != "POST" {
        write_http_response(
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
        write_http_response(
            &mut stream,
            "401 Unauthorized",
            &[("WWW-Authenticate", "Bearer")],
            br#"{"error":"Unauthorized"}"#,
        );
        return;
    }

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
        if reader.read_exact(&mut buf).is_err() {
            write_http_response(
                &mut stream,
                "400 Bad Request",
                &[],
                br#"{"error":"Incomplete request body"}"#,
            );
            return;
        }
        buf
    } else {
        Vec::new()
    };

    let response_json = handle_jsonrpc_body(backend, &body);
    let response_bytes = serde_json::to_vec(&response_json)
        .unwrap_or_else(|_| br#"{"jsonrpc":"2.0","id":null,"error":{"code":-32603,"message":"Internal error"}}"#.to_vec());
    write_http_response(&mut stream, "200 OK", &[], &response_bytes);
}

fn start_server_with_backend(
    port: Option<u16>,
    manifest: Option<Vec<serde_json::Value>>,
    backend: McpBackend,
) -> Result<McpServerStatus, String> {
    if let Some(entries) = manifest {
        update_synced_manifest(entries);
    }

    let has_frontend_bridge = backend.supports_frontend_bridge();
    let requested_port = port.unwrap_or(DEFAULT_MCP_PORT);
    let mut guard = server_state().lock().unwrap_or_else(|p| p.into_inner());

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
        if let Some(old) = guard.take() {
            stop_handle(old);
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

    let thread_shutdown = Arc::clone(&shutdown_flag);
    let thread_key = auth_key.clone();
    let thread_active = Arc::clone(&active_conns);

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
                let prev = thread_active.fetch_add(1, Ordering::AcqRel);
                if prev >= MAX_ACTIVE_CONNECTIONS {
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
                let conn_guard = ActiveConnGuard(Arc::clone(&thread_active));
                let conn_key = thread_key.clone();
                let conn_backend = backend.clone();
                let _ = std::thread::Builder::new()
                    .name("tennoledger-mcp-conn".into())
                    .spawn(move || {
                        let _guard = conn_guard;
                        handle_http_connection(stream, &conn_key, &conn_backend);
                    });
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

    *guard = Some(McpServerHandle {
        port: actual_port,
        url,
        auth_key,
        has_frontend_bridge,
        shutdown_flag,
        join_handle: Some(join_handle),
    });

    Ok(status)
}

fn stop_handle(mut handle: McpServerHandle) {
    handle.shutdown_flag.store(true, Ordering::SeqCst);
    let wake_addr = SocketAddr::from(([127, 0, 0, 1], handle.port));
    let _ = TcpStream::connect_timeout(&wake_addr, Duration::from_millis(250));
    if let Some(join) = handle.join_handle.take() {
        let _ = join.join();
    }
}

pub fn shutdown() {
    let existing = {
        let mut guard = server_state().lock().unwrap_or_else(|p| p.into_inner());
        guard.take()
    };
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

fn is_disallowed_remote_ipv4(ip: Ipv4Addr) -> bool {
    let octets = ip.octets();
    ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_multicast()
        || ip.is_broadcast()
        || octets[0] == 0
        || (octets[0] == 100 && (64..=127).contains(&octets[1]))
        || octets[0] >= 240
}

fn is_disallowed_remote_ipv6(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped().or_else(|| ip.to_ipv4()) {
        return is_disallowed_remote_ipv4(v4);
    }
    let seg0 = ip.segments()[0];
    ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        || (seg0 & 0xfe00) == 0xfc00
        || (seg0 & 0xffc0) == 0xfe80
}

fn is_disallowed_remote_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_disallowed_remote_ipv4(v4),
        IpAddr::V6(v6) => is_disallowed_remote_ipv6(v6),
    }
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
    match parsed.scheme() {
        "https" => {
            if !loopback {
                if let Some(ip) = parse_literal_ip(host) {
                    if is_disallowed_remote_ip(ip) {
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

struct McpSafeDnsResolver;

impl reqwest::dns::Resolve for McpSafeDnsResolver {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let host = name.as_str().to_string();
        let is_literal_localhost = host.eq_ignore_ascii_case("localhost");
        Box::pin(async move {
            let lookup_host = host.clone();
            let resolved = tauri::async_runtime::spawn_blocking(move || {
                (lookup_host.as_str(), 0u16)
                    .to_socket_addrs()
                    .map(|iter| iter.collect::<Vec<_>>())
            })
            .await
            .map_err(|_| {
                Box::new(McpDnsError(crate::i18n_error::code("MCP_CLIENT_REQUEST_FAILED")))
                    as Box<dyn std::error::Error + Send + Sync>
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

            for addr in &resolved {
                let ip = addr.ip();
                if is_literal_localhost && ip.is_loopback() {
                    continue;
                }
                if is_disallowed_remote_ip(ip) {
                    return Err(Box::new(McpDnsError(crate::i18n_error::code(
                        "MCP_CLIENT_URL_INVALID",
                    ))) as Box<dyn std::error::Error + Send + Sync>);
                }
            }

            let addrs: reqwest::dns::Addrs = Box::new(resolved.into_iter());
            Ok(addrs)
        })
    }
}

fn build_mcp_http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .dns_resolver(Arc::new(McpSafeDnsResolver))
        .connect_timeout(CLIENT_CONNECT_TIMEOUT)
        .timeout(CLIENT_REQUEST_TIMEOUT)
        .build()
        .map_err(|e| crate::i18n_error::with_detail("MCP_CLIENT_REQUEST_FAILED", e))
}

fn resolve_optional_bearer_key(
    app: &tauri::AppHandle,
    bearer_profile_id: Option<&str>,
) -> Result<Option<String>, String> {
    let Some(profile) = bearer_profile_id.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if !crate::assistant_proxy::valid_profile_id(profile) {
        return Err(crate::i18n_error::code("MCP_CLIENT_REQUEST_FAILED"));
    }
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| crate::i18n_error::code("APP_DATA_DIR_UNAVAILABLE"))?;
    let vault_path = crate::assistant_proxy::secret_path(&dir);
    crate::assistant_proxy::load_profile_key_from_path(&vault_path, Some(profile))
}

async fn read_response_capped(
    mut response: reqwest::Response,
    max_bytes: usize,
) -> Result<Vec<u8>, String> {
    if let Some(len) = response.content_length() {
        if len > max_bytes as u64 {
            return Err(crate::i18n_error::with_detail(
                "MCP_CLIENT_PROTOCOL_INVALID",
                "response exceeded size limit",
            ));
        }
    }
    let mut out = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| crate::i18n_error::with_detail("MCP_CLIENT_REQUEST_FAILED", e))?
    {
        if out.len().saturating_add(chunk.len()) > max_bytes {
            return Err(crate::i18n_error::with_detail(
                "MCP_CLIENT_PROTOCOL_INVALID",
                "response exceeded size limit",
            ));
        }
        out.extend_from_slice(&chunk);
    }
    Ok(out)
}

fn parse_mcp_response_payload(
    content_type: &str,
    body: &[u8],
) -> Result<serde_json::Value, String> {
    if content_type.to_ascii_lowercase().contains("text/event-stream") {
        let text = std::str::from_utf8(body)
            .map_err(|_| crate::i18n_error::code("MCP_CLIENT_PROTOCOL_INVALID"))?;
        let mut last_json: Option<serde_json::Value> = None;
        for line in text.lines() {
            if let Some(data) = line.strip_prefix("data:") {
                let trimmed = data.trim();
                if !trimmed.is_empty() && trimmed != "[DONE]" {
                    if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
                        last_json = Some(val);
                    }
                }
            }
        }
        return last_json.ok_or_else(|| crate::i18n_error::code("MCP_CLIENT_PROTOCOL_INVALID"));
    }
    serde_json::from_slice(body)
        .map_err(|_| crate::i18n_error::code("MCP_CLIENT_PROTOCOL_INVALID"))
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

    let response = req
        .send()
        .await
        .map_err(|e| crate::i18n_error::with_detail("MCP_CLIENT_REQUEST_FAILED", e))?;

    let status = response.status();
    if !status.is_success() {
        return Err(crate::i18n_error::with_detail(
            "MCP_CLIENT_REQUEST_FAILED",
            format!("HTTP {}", status.as_u16()),
        ));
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

    let body = read_response_capped(response, MAX_CLIENT_RESPONSE_BYTES).await?;
    let parsed = parse_mcp_response_payload(&content_type, &body)?;
    let Some(obj) = parsed.as_object() else {
        return Err(crate::i18n_error::code("MCP_CLIENT_PROTOCOL_INVALID"));
    };

    if let Some(ver) = obj.get("jsonrpc").and_then(serde_json::Value::as_str) {
        if ver != "2.0" {
            return Err(crate::i18n_error::code("MCP_CLIENT_PROTOCOL_INVALID"));
        }
    }

    if let Some(err_obj) = obj.get("error") {
        let msg = err_obj
            .get("message")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("JSON-RPC error");
        return Err(crate::i18n_error::with_detail(
            "MCP_CLIENT_PROTOCOL_INVALID",
            msg,
        ));
    }

    let result = obj
        .get("result")
        .cloned()
        .ok_or_else(|| crate::i18n_error::code("MCP_CLIENT_PROTOCOL_INVALID"))?;

    Ok((result, next_session_id))
}

async fn initialize_mcp_session(
    client: &reqwest::Client,
    url: &reqwest::Url,
    bearer_key: Option<&str>,
) -> Result<(serde_json::Value, Option<String>), String> {
    send_mcp_jsonrpc(
        client,
        url,
        bearer_key,
        None,
        1,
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
    .await
}

async fn discover_tools_with_client(
    client: &reqwest::Client,
    server_url: &str,
    bearer_key: Option<&str>,
) -> Result<serde_json::Value, String> {
    let url = validate_mcp_server_url(server_url)?;
    let (init_result, session_id) = initialize_mcp_session(client, &url, bearer_key).await?;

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

    let (list_result, _) = send_mcp_jsonrpc(
        client,
        &url,
        bearer_key,
        session_id.as_deref(),
        2,
        "tools/list",
        serde_json::json!({}),
    )
    .await?;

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

async fn call_tool_with_client(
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

    let (_, session_id) = initialize_mcp_session(client, &url, bearer_key).await?;
    let (result, _) = send_mcp_jsonrpc(
        client,
        &url,
        bearer_key,
        session_id.as_deref(),
        2,
        "tools/call",
        serde_json::json!({
            "name": trimmed_tool,
            "arguments": arguments
        }),
    )
    .await?;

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
    let existing = {
        let mut guard = server_state().lock().unwrap_or_else(|p| p.into_inner());
        guard.take()
    };
    match existing {
        Some(handle) => {
            stop_handle(handle);
            true
        }
        None => false,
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
    let bearer_key = resolve_optional_bearer_key(&app, bearer_profile_id.as_deref())?;
    let client = build_mcp_http_client()?;
    discover_tools_with_client(&client, &server_url, bearer_key.as_deref()).await
}

#[tauri::command]
pub async fn mcp_client_call_tool(
    server_url: String,
    tool_name: String,
    arguments: serde_json::Value,
    bearer_profile_id: Option<String>,
    app: tauri::AppHandle,
) -> Result<serde_json::Value, String> {
    let bearer_key = resolve_optional_bearer_key(&app, bearer_profile_id.as_deref())?;
    let client = build_mcp_http_client()?;
    call_tool_with_client(&client, &server_url, &tool_name, arguments, bearer_key.as_deref()).await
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
        let (url, server) = spawn_session_mock_server(2);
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
}
