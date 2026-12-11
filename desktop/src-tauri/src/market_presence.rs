//! WFM WebSocket v0.13 contract; token stays inside Rust memory.
//! Official: 42bytes-team/wfm-docs/docs/websockets/{authentication,status-and-activity,overview}.mdx
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashSet, VecDeque},
    net::{Shutdown, TcpStream},
    sync::{mpsc, Arc, Mutex, OnceLock},
    time::{Duration, Instant},
};
use tauri::Manager;
use tungstenite::{
    protocol::{Message, WebSocketConfig},
    stream::MaybeTlsStream,
    WebSocket,
};
use crate::market::PresenceCredential;

const SEEN_MESSAGE_CAPACITY: usize = 256;

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PresenceView {
    pub account_id: String,
    pub platform: String,
    pub connected: bool,
    pub authenticated: bool,
    pub ready: bool,
    pub status: Option<String>,
    pub pending: bool,
    pub error: Option<String>,
    pub revision: Option<u64>,
    pub auto_mode: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct IncomingWfmMessage {
    message_id: String,
    sender_name: Option<String>,
    body: String,
}

fn is_chat_message_route(route: &str) -> bool {
    let lower = route.trim().to_ascii_lowercase();
    if lower.is_empty()
        || lower.ends_with(":ok")
        || lower.ends_with(":error")
        || lower.contains("typing")
        || lower.contains("delete")
        || lower.contains("remove")
        || lower.contains("read")
        || lower.contains("seen")
        || lower.contains("status")
    {
        return false;
    }
    lower.starts_with("@wfm|event/chat")
        || lower.starts_with("@wfm|event/message")
        || lower == "@ws/chats/new_message"
        || lower == "new_message"
        || lower.ends_with("/new_message")
        || lower.ends_with("/newmessage")
}

fn value_id_string(value: Option<&Value>) -> Option<String> {
    let v = value?;
    if let Some(s) = v.as_str() {
        let trimmed = s.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_owned());
        }
    } else if let Some(n) = v.as_u64() {
        return Some(n.to_string());
    } else if let Some(n) = v.as_i64() {
        return Some(n.to_string());
    }
    None
}

fn normalize_message_id(raw: &str) -> String {
    if !raw.is_empty()
        && raw.len() <= 100
        && raw
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-.:".contains(&b))
    {
        raw.to_owned()
    } else {
        let digest = Sha256::digest(raw.as_bytes());
        let mut hex = String::with_capacity(35);
        hex.push_str("sha");
        for byte in &digest[..16] {
            use std::fmt::Write;
            let _ = write!(&mut hex, "{byte:02x}");
        }
        hex
    }
}

fn extract_sender_id<'a>(msg: &'a Value, payload: &'a Value) -> Option<&'a str> {
    [
        msg.get("message_from").and_then(Value::as_str),
        msg.get("senderId").and_then(Value::as_str),
        msg.get("sender_id").and_then(Value::as_str),
        msg.get("from").and_then(Value::as_str),
        msg.pointer("/sender/id").and_then(Value::as_str),
        msg.pointer("/sender/_id").and_then(Value::as_str),
        msg.pointer("/user/id").and_then(Value::as_str),
        msg.pointer("/user/_id").and_then(Value::as_str),
        msg.pointer("/from/id").and_then(Value::as_str),
        payload.get("message_from").and_then(Value::as_str),
        payload.get("senderId").and_then(Value::as_str),
        payload.get("sender_id").and_then(Value::as_str),
    ]
    .into_iter()
    .flatten()
    .map(str::trim)
    .find(|s| !s.is_empty())
}

fn extract_sender_name(msg: &Value, payload: &Value, own_account_id: &str) -> Option<String> {
    let direct = [
        msg.pointer("/sender/ingameName").and_then(Value::as_str),
        msg.pointer("/sender/ingame_name").and_then(Value::as_str),
        msg.pointer("/sender/name").and_then(Value::as_str),
        msg.pointer("/user/ingameName").and_then(Value::as_str),
        msg.pointer("/user/ingame_name").and_then(Value::as_str),
        msg.pointer("/from/ingameName").and_then(Value::as_str),
        msg.pointer("/from/ingame_name").and_then(Value::as_str),
        msg.get("senderName").and_then(Value::as_str),
        msg.get("sender_name").and_then(Value::as_str),
        msg.get("ingameName").and_then(Value::as_str),
        msg.get("ingame_name").and_then(Value::as_str),
        msg.get("author").and_then(Value::as_str),
        payload.pointer("/sender/ingameName").and_then(Value::as_str),
        payload.pointer("/sender/ingame_name").and_then(Value::as_str),
        payload.get("senderName").and_then(Value::as_str),
        payload.get("sender_name").and_then(Value::as_str),
    ]
    .into_iter()
    .flatten()
    .map(str::trim)
    .find(|s| !s.is_empty())
    .map(str::to_owned);

    if direct.is_some() {
        return direct;
    }

    // WFM chat envelopes sometimes list participants under `chat.chat_with` or `chat_with`.
    for participants in [
        payload.pointer("/chat/chat_with").and_then(Value::as_array),
        payload.get("chat_with").and_then(Value::as_array),
        msg.get("chat_with").and_then(Value::as_array),
    ]
    .into_iter()
    .flatten()
    {
        for user in participants {
            let uid = user
                .get("id")
                .or_else(|| user.get("_id"))
                .and_then(Value::as_str)
                .unwrap_or("");
            if !own_account_id.is_empty() && uid == own_account_id {
                continue;
            }
            if let Some(name) = user
                .get("ingameName")
                .or_else(|| user.get("ingame_name"))
                .or_else(|| user.get("name"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                return Some(name.to_owned());
            }
        }
    }
    None
}

fn parse_chat_message(value: &Value, own_account_id: &str) -> Option<IncomingWfmMessage> {
    let route = value
        .get("route")
        .or_else(|| value.get("type"))
        .and_then(Value::as_str)?;
    if !is_chat_message_route(route) {
        return None;
    }
    let payload = value.get("payload")?;
    let msg = payload
        .get("message")
        .filter(|v| v.is_object())
        .unwrap_or(payload);

    if let Some(sender_id) = extract_sender_id(msg, payload) {
        if !own_account_id.is_empty() && sender_id == own_account_id {
            return None;
        }
    }

    let body = [
        msg.get("message").and_then(Value::as_str),
        msg.get("raw_message").and_then(Value::as_str),
        msg.get("rawMessage").and_then(Value::as_str),
        msg.get("text").and_then(Value::as_str),
        msg.get("body").and_then(Value::as_str),
        msg.get("content").and_then(Value::as_str),
        payload.get("message").and_then(Value::as_str),
        payload.get("raw_message").and_then(Value::as_str),
        payload.get("text").and_then(Value::as_str),
    ]
    .into_iter()
    .flatten()
    .map(str::trim)
    .find(|s| !s.is_empty())?
    .to_owned();

    let nested_msg = payload.get("message").is_some_and(Value::is_object);
    let sender_name = extract_sender_name(msg, payload, own_account_id);
    let raw_id = value_id_string(msg.get("id"))
        .or_else(|| value_id_string(msg.get("_id")))
        .or_else(|| value_id_string(msg.get("messageId")))
        .or_else(|| value_id_string(msg.get("message_id")))
        .or_else(|| (!nested_msg).then(|| value_id_string(payload.get("id"))).flatten())
        .or_else(|| (!nested_msg).then(|| value_id_string(payload.get("_id"))).flatten())
        .or_else(|| value_id_string(value.get("id")))
        .or_else(|| {
            let rev = value.pointer("/meta/revision").and_then(Value::as_u64)?;
            let stream = value
                .pointer("/meta/stream")
                .and_then(Value::as_str)
                .unwrap_or("chat");
            Some(format!("{stream}:{rev}"))
        })
        .unwrap_or_else(|| {
            let chat_id = value_id_string(msg.get("chat_id"))
                .or_else(|| value_id_string(msg.get("chatId")))
                .or_else(|| value_id_string(payload.get("chat_id")))
                .or_else(|| value_id_string(payload.get("chatId")))
                .unwrap_or_default();
            let sent_at = msg
                .get("send_date")
                .or_else(|| msg.get("createdAt"))
                .or_else(|| msg.get("timestamp"))
                .and_then(Value::as_str)
                .unwrap_or("");
            format!(
                "{chat_id}|{}|{sent_at}|{body}",
                sender_name.as_deref().unwrap_or("")
            )
        });

    Some(IncomingWfmMessage {
        message_id: normalize_message_id(&raw_id),
        sender_name,
        body,
    })
}

struct Protocol {
    view: PresenceView,
    auth_id: String,
    pending_id: Option<String>,
    seen_messages: VecDeque<String>,
    seen_message_set: HashSet<String>,
}

impl Protocol {
    fn new(view: PresenceView, auth_id: String) -> Self {
        Self {
            view,
            auth_id,
            pending_id: None,
            seen_messages: VecDeque::new(),
            seen_message_set: HashSet::new(),
        }
    }

    fn record_seen(&mut self, id: &str) -> bool {
        if !self.seen_message_set.insert(id.to_owned()) {
            return false;
        }
        self.seen_messages.push_back(id.to_owned());
        while self.seen_messages.len() > SEEN_MESSAGE_CAPACITY {
            if let Some(evicted) = self.seen_messages.pop_front() {
                self.seen_message_set.remove(&evicted);
            }
        }
        true
    }

    fn message(&mut self, value: &Value) -> Option<IncomingWfmMessage> {
        let route = value["route"].as_str().unwrap_or("");
        if route == "@wfm|cmd/auth/signIn:ok" && value["id"].as_str() == Some(&self.auth_id) {
            self.view.authenticated = true;
            return None;
        }
        if route == "@wfm|cmd/auth/signIn:error" {
            self.view.error = Some(crate::i18n_error::code("PRESENCE_AUTH_FAILED"));
            self.view.authenticated = false;
            return None;
        }
        let event = route == "@wfm|event/status/set";
        let ack = route == "@wfm|cmd/status/set:ok"
            && self.pending_id.as_deref() == value["id"].as_str()
            && self.pending_id.is_some();
        if self.view.authenticated && (event || ack) {
            if let Some(stream) = value.pointer("/meta/stream").and_then(Value::as_str) {
                if stream != format!("status:{}", self.view.account_id) {
                    return None;
                }
            }
            let revision = value.pointer("/meta/revision").and_then(Value::as_u64);
            if let (Some(old), Some(next)) = (self.view.revision, revision) {
                if next <= old {
                    if ack {
                        self.pending_id = None;
                        self.view.pending = false;
                    }
                    return None;
                }
            }
            let Some(status) = value
                .pointer("/payload/status")
                .and_then(Value::as_str)
                .filter(|s| matches!(*s, "online" | "ingame" | "invisible" | "offline"))
            else {
                if ack {
                    self.pending_id = None;
                    self.view.pending = false;
                    self.view.error = None;
                }
                return None;
            };
            self.view.status = Some(status.into());
            self.view.ready = true;
            self.view.revision = revision.or(self.view.revision);
            self.view.error = None;
            if ack {
                self.pending_id = None;
                self.view.pending = false;
            }
            return None;
        } else if route == "@wfm|cmd/status/set:error" || route == "@wfm|protect/error" {
            if self.pending_id.as_deref() == value["id"].as_str() {
                self.pending_id = None;
                self.view.pending = false;
                self.view.error = Some(crate::i18n_error::code("PRESENCE_STATUS_REJECTED"));
            }
            return None;
        }

        if self.view.authenticated {
            if let Some(incoming) = parse_chat_message(value, &self.view.account_id) {
                if self.record_seen(&incoming.message_id) {
                    return Some(incoming);
                }
            }
        }
        None
    }
}

type Socket = WebSocket<MaybeTlsStream<TcpStream>>;
struct Active {
    socket: Socket,
    protocol: Protocol,
    epoch: u64,
    received: Instant,
    ping: Instant,
    pending_at: Option<Instant>,
    started: Instant,
}
enum Command {
    Connect(PresenceCredential, bool),
    Set { epoch: u64, status: String },
    Auto { epoch: u64, enabled: bool, offline_online: bool },
    Stop(Option<mpsc::SyncSender<()>>),
}
struct Actor {
    tx: mpsc::SyncSender<Command>,
    view: Arc<Mutex<PresenceView>>,
}
static ACTOR: OnceLock<Actor> = OnceLock::new();
static TCP: OnceLock<Mutex<Option<TcpStream>>> = OnceLock::new();

fn close_transport() {
    if let Ok(mut tcp) = TCP.get_or_init(|| Mutex::new(None)).lock() {
        if let Some(stream) = tcp.take() {
            let _ = stream.shutdown(Shutdown::Both);
        }
    }
}
pub fn invalidate() {
    close_transport();
    if let Some(actor) = ACTOR.get() {
        if let Ok(mut view) = actor.view.lock() {
            *view = PresenceView::default();
        }
    }
}
pub fn shutdown() {
    if let Some(actor) = ACTOR.get() {
        let (done_tx, done_rx) = mpsc::sync_channel::<()>(1);
        if actor.tx.try_send(Command::Stop(Some(done_tx))).is_ok() {
            let _ = done_rx.recv_timeout(Duration::from_millis(600));
        }
    }
    invalidate();
}
fn publish(state: &Arc<Mutex<PresenceView>>, view: PresenceView) {
    if let Ok(mut target) = state.lock() {
        *target = view;
    }
}
fn apply_auto_command(
    epoch: u64,
    enabled: bool,
    epoch_current: bool,
    active: &mut Option<Active>,
    auto_epoch: &mut Option<u64>,
    auto_checked: &mut Option<Instant>,
    desired_manual_status: &mut Option<(u64, String)>,
    output: &Arc<Mutex<PresenceView>>,
) {
    if !epoch_current {
        return;
    }
    *auto_epoch = if enabled { Some(epoch) } else { None };
    if enabled {
        *desired_manual_status = None;
    }
    *auto_checked = None;
    if let Some(a) = active.as_mut().filter(|a| a.epoch == epoch) {
        a.protocol.view.auto_mode = enabled;
        publish(output, a.protocol.view.clone());
    } else if let Ok(mut target) = output.lock() {
        target.auto_mode = enabled;
    }
}

fn queue_manual_set_command(
    epoch: u64,
    status: String,
    epoch_current: bool,
    active: &mut Option<Active>,
    auto_epoch: &mut Option<u64>,
    desired_manual_status: &mut Option<(u64, String)>,
    output: &Arc<Mutex<PresenceView>>,
) -> bool {
    if !epoch_current {
        return false;
    }
    *auto_epoch = None;
    *desired_manual_status = Some((epoch, status));
    if let Some(a) = active.as_mut().filter(|a| a.epoch == epoch) {
        a.protocol.view.auto_mode = false;
        publish(output, a.protocol.view.clone());
    } else if let Ok(mut target) = output.lock() {
        target.auto_mode = false;
    }
    true
}

fn publish_if_epoch_current(
    epoch_current: bool,
    output: &Arc<Mutex<PresenceView>>,
    view: PresenceView,
) {
    if epoch_current {
        publish(output, view);
    } else {
        publish(output, PresenceView::default());
    }
}
fn connect(credential: PresenceCredential) -> Result<Active, String> {
    if !crate::market::presence_epoch_current(credential.epoch) {
        return Err(crate::i18n_error::code("PRESENCE_SESSION_CHANGED"));
    }
    let stream = crate::presence_transport::open()?;
    if let Ok(mut control) = TCP.get_or_init(|| Mutex::new(None)).lock() {
        *control = Some(stream.try_clone().map_err(|_| crate::i18n_error::code("PRESENCE_CONNECT_INIT_FAILED"))?);
    }
    let request = crate::presence_transport::request()?;
    let config = WebSocketConfig::default()
        .max_message_size(Some(65536))
        .max_frame_size(Some(65536));
    let (mut socket, response) =
        tungstenite::client_tls_with_config(request, stream, Some(config), None)
            .map_err(|e| crate::presence_transport::handshake_error(&e))?;
    if response
        .headers()
        .get("Sec-WebSocket-Protocol")
        .and_then(|h| h.to_str().ok())
        != Some("wfm")
    {
        return Err(crate::i18n_error::code("PRESENCE_SUBPROTOCOL_MISSING"));
    }
    match socket.get_mut() {
        MaybeTlsStream::Plain(t) => {
            let _ = t.set_read_timeout(Some(Duration::from_millis(150)));
        }
        MaybeTlsStream::Rustls(t) => {
            let _ = t.sock.set_read_timeout(Some(Duration::from_millis(150)));
        }
        _ => {}
    }
    if !crate::market::presence_epoch_current(credential.epoch) {
        return Err(crate::i18n_error::code("PRESENCE_SESSION_CHANGED"));
    }
    let auth_id = format!("auth-{}", credential.epoch);
    socket
        .send(Message::Text(
            json!({"route":"@wfm|cmd/auth/signIn","id":auth_id,"payload":{"token":credential.token}})
                .to_string()
                .into(),
        ))
        .map_err(|_| crate::i18n_error::code("PRESENCE_AUTH_SEND_FAILED"))?;
    Ok(Active {
        socket,
        epoch: credential.epoch,
        received: Instant::now(),
        ping: Instant::now(),
        pending_at: None,
        started: Instant::now(),
        protocol: Protocol::new(
            PresenceView {
                account_id: credential.account_id,
                platform: credential.platform,
                connected: true,
                ..Default::default()
            },
            auth_id,
        ),
    })
}
fn auto_status(running: Option<bool>) -> Option<&'static str> {
    auto_status_with_offline(running, false)
}
fn auto_status_with_offline(running: Option<bool>, offline_online: bool) -> Option<&'static str> {
    running.map(|open| {
        if open {
            "ingame"
        } else if offline_online {
            "online"
        } else {
            "invisible"
        }
    })
}
fn auto_retry_delay_secs(failures: u32) -> u64 {
    (5u64 << failures.min(6)).min(300)
}
struct AutoGameDebouncer {
    stable: Option<bool>,
    pending: Option<(bool, Instant)>,
    hold: Duration,
}
impl AutoGameDebouncer {
    fn new(hold: Duration) -> Self {
        Self {
            stable: None,
            pending: None,
            hold,
        }
    }
    fn reset(&mut self) {
        self.stable = None;
        self.pending = None;
    }
    fn observe(&mut self, running: Option<bool>, now: Instant) -> Option<bool> {
        let current = running?;
        match self.stable {
            None => {
                self.stable = Some(current);
                self.pending = None;
                Some(current)
            }
            Some(prev) if prev == current => {
                self.pending = None;
                Some(prev)
            }
            Some(prev) => match self.pending {
                Some((cand, since)) if cand == current => {
                    if now.duration_since(since) >= self.hold {
                        self.stable = Some(current);
                        self.pending = None;
                        Some(current)
                    } else {
                        Some(prev)
                    }
                }
                _ => {
                    self.pending = Some((current, now));
                    Some(prev)
                }
            },
        }
    }
}
fn game_running() -> Option<bool> {
    #[cfg(windows)]
    {
        Some(crate::helper_inventory::game_pid().is_some())
    }
    #[cfg(not(windows))]
    {
        None
    }
}
fn spawn_chat_notifier() -> mpsc::SyncSender<(String, IncomingWfmMessage)> {
    let (tx, rx) = mpsc::sync_channel::<(String, IncomingWfmMessage)>(64);
    let _ = std::thread::Builder::new()
        .name("wfm-chat-notify".into())
        .spawn(move || {
            while let Ok((account_id, incoming)) = rx.recv() {
                if let Some(app) = crate::market::app_handle() {
                    if let Some(world) = app.try_state::<Arc<crate::world::WorldService>>() {
                        let _ = world.publish_wfm_message(
                            app,
                            incoming.message_id.clone(),
                            &account_id,
                            incoming.sender_name.as_deref(),
                            &incoming.body,
                        );
                    }
                    if let Some((intent, item_name, platinum, quantity)) =
                        crate::game_events::parse_wm_trade_inquiry(&incoming.body)
                    {
                        let scope = app
                            .try_state::<crate::AppState>()
                            .and_then(|st| st.0.lock().ok().and_then(|db| db.active_scope().ok()));
                        if let Some(scope) = scope {
                            crate::game_events::notify_trade_whisper(
                                app,
                                &scope,
                                &format!("wfm-chat:{}", incoming.message_id),
                                incoming.sender_name.as_deref(),
                                &intent,
                                &item_name,
                                platinum,
                                quantity,
                                "wfm-chat",
                                None,
                            );
                        }
                    }
                }
            }
        });
    tx
}
fn actor() -> &'static Actor {
    ACTOR.get_or_init(|| {
        let (tx, rx) = mpsc::sync_channel::<Command>(16);
        let view = Arc::new(Mutex::new(PresenceView::default()));
        let output = view.clone();
        std::thread::spawn(move || {
            let chat_tx = spawn_chat_notifier();
            let mut active: Option<Active> = None;
            let mut sequence = 0u64;
            let mut desired: Option<(String, String, u64)> = None;
            let mut retry_at: Option<Instant> = None;
            let mut backoff = 0u32;
            let mut auto_epoch: Option<u64> = None;
            let mut auto_offline_online = false;
            let mut auto_checked: Option<Instant> = None;
            let mut desired_manual_status: Option<(u64, String)> = None;
            let mut last_manual_status: Option<(u64, String)> = None;
            let mut auto_failures = 0u32;
            let mut auto_retry_after: Option<Instant> = None;
            let mut last_auto_target: Option<&'static str> = None;
            let mut auto_debouncer = AutoGameDebouncer::new(Duration::from_secs(10));
            let mut last_disconnected_game: Option<bool> = game_running();
            let mut disconnected_game_checked = Instant::now();
            let mut last_loop_tick = Instant::now();
            loop {
                let tick_gap = last_loop_tick.elapsed();
                last_loop_tick = Instant::now();
                if tick_gap > Duration::from_secs(15) && active.is_none() && desired.is_some() {
                    backoff = 0;
                    retry_at = Some(Instant::now());
                }
                let mut command = if active.is_some() {
                    rx.try_recv().ok()
                } else {
                    match rx.recv_timeout(Duration::from_millis(500)) {
                        Ok(c) => Some(c),
                        Err(mpsc::RecvTimeoutError::Timeout) => None,
                        Err(_) => break,
                    }
                };
                if command.is_none() && active.is_none() {
                    if let Some((account, platform, epoch)) = desired.as_ref() {
                        if !crate::market::presence_epoch_current(*epoch) {
                            desired = None;
                            retry_at = None;
                            auto_epoch = None;
                            desired_manual_status = None;
                            last_manual_status = None;
                        } else {
                            if auto_epoch == Some(*epoch)
                                && disconnected_game_checked.elapsed() >= Duration::from_secs(3)
                            {
                                disconnected_game_checked = Instant::now();
                                let now_running = game_running();
                                if now_running != last_disconnected_game {
                                    last_disconnected_game = now_running;
                                    backoff = 0;
                                    retry_at = Some(Instant::now());
                                }
                            }
                            if retry_at.is_some_and(|at| Instant::now() >= at) {
                                match crate::market::presence_credential(account, platform, false) {
                                    Ok(credential) => {
                                        command = Some(Command::Connect(credential, false));
                                    }
                                    Err(_) => {
                                        desired = None;
                                        retry_at = None;
                                    }
                                }
                            }
                        }
                    }
                }
                let mut send_disconnect_error: Option<String> = None;
                if let Some(command) = command {
                    match command {
                        Command::Stop(ack) => {
                            if let Some(mut a) = active.take() {
                                if a.protocol.view.authenticated
                                    && a.protocol.view.ready
                                    && (a.protocol.view.auto_mode
                                        || matches!(
                                            a.protocol.view.status.as_deref(),
                                            Some("ingame" | "online")
                                        ))
                                {
                                    let _ = a.socket.send(Message::Text(
                                        json!({"route":"@wfm|cmd/status/set","id":"shutdown-invisible","payload":{"status":"invisible"}})
                                            .to_string()
                                            .into(),
                                    ));
                                }
                                let _ = a.socket.send(Message::Close(None));
                            }
                            close_transport();
                            if let Some(done) = ack {
                                let _ = done.send(());
                            }
                            break;
                        }
                        Command::Connect(credential, force) => {
                            if !force && active.as_ref().is_some_and(|a| a.epoch == credential.epoch)
                            {
                                continue;
                            }
                            if force {
                                backoff = 0;
                            }
                            close_transport();
                            active = None;
                            let account = credential.account_id.clone();
                            let platform = credential.platform.clone();
                            let connect_epoch = credential.epoch;
                            desired = Some((account.clone(), platform.clone(), connect_epoch));
                            retry_at = None;
                            auto_failures = 0;
                            auto_retry_after = None;
                            auto_debouncer.reset();
                            match connect(credential) {
                                Ok(mut next) => {
                                    let next_auto = auto_epoch == Some(next.epoch);
                                    next.protocol.view.auto_mode = next_auto;
                                    if last_manual_status
                                        .as_ref()
                                        .is_some_and(|(ep, _)| *ep != next.epoch)
                                    {
                                        last_manual_status = None;
                                    }
                                    if desired_manual_status
                                        .as_ref()
                                        .is_some_and(|(ep, _)| *ep != next.epoch)
                                    {
                                        desired_manual_status = None;
                                    }
                                    if !next_auto && desired_manual_status.is_none() {
                                        if let Some((ep, status)) = last_manual_status.as_ref() {
                                            if *ep == next.epoch {
                                                desired_manual_status =
                                                    Some((*ep, status.clone()));
                                            }
                                        }
                                    }
                                    publish(&output, next.protocol.view.clone());
                                    active = Some(next);
                                }
                                Err(error) => {
                                    close_transport();
                                    let current = crate::market::presence_epoch_current(connect_epoch);
                                    if current {
                                        backoff = (backoff + 1).min(8);
                                        retry_at = Some(
                                            Instant::now()
                                                + Duration::from_secs((1u64 << backoff).min(120)),
                                        );
                                    } else {
                                        desired = None;
                                        retry_at = None;
                                        auto_epoch = None;
                                        desired_manual_status = None;
                                        last_manual_status = None;
                                    }
                                    publish_if_epoch_current(
                                        current,
                                        &output,
                                        PresenceView {
                                            account_id: account,
                                            platform,
                                            error: Some(error),
                                            auto_mode: auto_epoch == Some(connect_epoch),
                                            ..Default::default()
                                        },
                                    );
                                }
                            }
                        }
                        Command::Auto {
                            epoch,
                            enabled,
                            offline_online,
                        } => {
                            auto_failures = 0;
                            auto_retry_after = None;
                            last_auto_target = None;
                            auto_debouncer.reset();
                            let current = crate::market::presence_epoch_current(epoch);
                            if current {
                                auto_offline_online = enabled && offline_online;
                                if enabled {
                                    last_manual_status = None;
                                }
                            }
                            apply_auto_command(
                                epoch,
                                enabled,
                                current,
                                &mut active,
                                &mut auto_epoch,
                                &mut auto_checked,
                                &mut desired_manual_status,
                                &output,
                            );
                        }
                        Command::Set { epoch, status } => {
                            let epoch_current = crate::market::presence_epoch_current(epoch);
                            if !epoch_current
                                || active.as_ref().is_some_and(|a| a.epoch != epoch)
                            {
                                close_transport();
                                active = None;
                                desired = None;
                                retry_at = None;
                                auto_epoch = None;
                                desired_manual_status = None;
                                last_manual_status = None;
                                publish(&output, PresenceView::default());
                                continue;
                            }
                            auto_failures = 0;
                            auto_retry_after = None;
                            last_auto_target = None;
                            queue_manual_set_command(
                                epoch,
                                status,
                                epoch_current,
                                &mut active,
                                &mut auto_epoch,
                                &mut desired_manual_status,
                                &output,
                            );
                            if desired_manual_status
                                .as_ref()
                                .is_some_and(|(ep, _)| *ep == epoch)
                            {
                                last_manual_status = desired_manual_status.clone();
                            }
                        }
                    }
                }
                let Some(a) = active.as_mut() else {
                    continue;
                };
                if !crate::market::presence_epoch_current(a.epoch) {
                    auto_epoch = None;
                    auto_failures = 0;
                    auto_retry_after = None;
                    last_auto_target = None;
                    desired_manual_status = None;
                    last_manual_status = None;
                    close_transport();
                    active = None;
                    desired = None;
                    retry_at = None;
                    publish(&output, PresenceView::default());
                    continue;
                }
                a.protocol.view.auto_mode = auto_epoch == Some(a.epoch);
                if send_disconnect_error.is_none()
                    && a.protocol.view.ready
                    && a.protocol.view.authenticated
                    && !a.protocol.view.pending
                {
                    if let Some((target_epoch, status)) = desired_manual_status.take() {
                        if target_epoch == a.epoch {
                            sequence += 1;
                            let id = format!("status-{}-{sequence}", a.epoch);
                            match a.socket.send(Message::Text(
                                json!({"route":"@wfm|cmd/status/set","id":id,"payload":{"status":status}})
                                    .to_string()
                                    .into(),
                            )) {
                                Ok(()) => {
                                    a.protocol.pending_id = Some(id);
                                    a.protocol.view.pending = true;
                                    a.pending_at = Some(Instant::now());
                                }
                                Err(_) => {
                                    let code = crate::i18n_error::code("PRESENCE_SEND_UNKNOWN");
                                    a.protocol.view.error = Some(code.clone());
                                    send_disconnect_error = Some(code);
                                    close_transport();
                                    a.protocol.view.connected = false;
                                    a.protocol.view.ready = false;
                                }
                            }
                            publish(&output, a.protocol.view.clone());
                        }
                    }
                }
                if send_disconnect_error.is_none()
                    && a.protocol.view.auto_mode
                    && a.protocol.view.ready
                    && a.protocol.view.authenticated
                    && !a.protocol.view.pending
                    && auto_checked.is_none_or(|at| at.elapsed() >= Duration::from_secs(5))
                {
                    let now = Instant::now();
                    auto_checked = Some(now);
                    let raw_running = game_running();
                    last_disconnected_game = raw_running;
                    let debounced = auto_debouncer.observe(raw_running, now);
                    if let Some(target) = auto_status_with_offline(debounced, auto_offline_online) {
                        if last_auto_target != Some(target) {
                            auto_failures = 0;
                            auto_retry_after = None;
                            last_auto_target = Some(target);
                        }
                        let backoff_active = auto_retry_after.is_some_and(|at| now < at);
                        if a.protocol.view.status.as_deref() != Some(target) && !backoff_active {
                            sequence += 1;
                            let id = format!("auto-{}-{sequence}", a.epoch);
                            match a.socket.send(Message::Text(
                                json!({"route":"@wfm|cmd/status/set","id":id,"payload":{"status":target}})
                                    .to_string()
                                    .into(),
                            )) {
                                Ok(()) => {
                                    a.protocol.pending_id = Some(id);
                                    a.protocol.view.pending = true;
                                    a.pending_at = Some(now);
                                }
                                Err(_) => {
                                    let code =
                                        crate::i18n_error::code("PRESENCE_AUTO_SEND_UNKNOWN");
                                    a.protocol.view.error = Some(code.clone());
                                    send_disconnect_error = Some(code);
                                    close_transport();
                                    a.protocol.view.connected = false;
                                    a.protocol.view.ready = false;
                                }
                            }
                            publish(&output, a.protocol.view.clone());
                        }
                    }
                }
                let mut disconnected = send_disconnect_error.is_some();
                let mut auth_failed = false;
                if !disconnected {
                    match a.socket.read() {
                        Ok(Message::Text(text)) => {
                            a.received = Instant::now();
                            if let Ok(value) = serde_json::from_str::<Value>(&text) {
                                let was_auto_pending = a
                                    .protocol
                                    .pending_id
                                    .as_deref()
                                    .is_some_and(|id| id.starts_with("auto-"));
                                if let Some(incoming) = a.protocol.message(&value) {
                                    let _ = chat_tx
                                        .try_send((a.protocol.view.account_id.clone(), incoming));
                                }
                                if value["route"] == "@wfm|cmd/auth/signIn:error" {
                                    auth_failed = true;
                                    disconnected = true;
                                }
                                if a.protocol.view.ready {
                                    backoff = 0;
                                }
                                if !a.protocol.view.pending {
                                    a.pending_at = None;
                                    if was_auto_pending {
                                        if a.protocol.view.error.is_some() {
                                            auto_failures = (auto_failures + 1).min(6);
                                            auto_retry_after = Some(
                                                Instant::now()
                                                    + Duration::from_secs(auto_retry_delay_secs(
                                                        auto_failures,
                                                    )),
                                            );
                                        } else {
                                            auto_failures = 0;
                                            auto_retry_after = None;
                                        }
                                    }
                                }
                                publish(&output, a.protocol.view.clone());
                            }
                        }
                        Ok(Message::Ping(payload)) => {
                            a.received = Instant::now();
                            let _ = a.socket.send(Message::Pong(payload));
                        }
                        Ok(Message::Pong(_)) => {
                            a.received = Instant::now();
                        }
                        Ok(Message::Close(_)) => {
                            disconnected = true;
                        }
                        Ok(_) => {}
                        Err(tungstenite::Error::Io(ref error))
                            if matches!(
                                error.kind(),
                                std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                            ) => {}
                        Err(_) => {
                            disconnected = true;
                        }
                    }
                }
                if !disconnected && a.ping.elapsed() > Duration::from_secs(25) {
                    a.ping = Instant::now();
                    if a.socket.send(Message::Ping(Vec::new().into())).is_err() {
                        disconnected = true;
                    }
                }
                if !disconnected
                    && (a.received.elapsed() > Duration::from_secs(90)
                        || (!a.protocol.view.ready && a.started.elapsed() > Duration::from_secs(20)))
                {
                    disconnected = true;
                }
                if a.pending_at
                    .is_some_and(|at| at.elapsed() > Duration::from_secs(15))
                {
                    let was_auto_pending = a
                        .protocol
                        .pending_id
                        .as_deref()
                        .is_some_and(|id| id.starts_with("auto-"));
                    a.protocol.view.pending = false;
                    a.protocol.pending_id = None;
                    a.pending_at = None;
                    a.protocol.view.error = Some(crate::i18n_error::code("PRESENCE_ACK_TIMEOUT"));
                    if was_auto_pending {
                        auto_failures = (auto_failures + 1).min(6);
                        auto_retry_after = Some(
                            Instant::now()
                                + Duration::from_secs(auto_retry_delay_secs(auto_failures)),
                        );
                    }
                    publish(&output, a.protocol.view.clone());
                }
                if disconnected {
                    let disconnected_epoch = a.epoch;
                    let epoch_current = crate::market::presence_epoch_current(disconnected_epoch);
                    let view = PresenceView {
                        account_id: a.protocol.view.account_id.clone(),
                        platform: a.protocol.view.platform.clone(),
                        error: Some(if auth_failed {
                            crate::i18n_error::code("PRESENCE_AUTH_FAILED")
                        } else {
                            send_disconnect_error
                                .unwrap_or_else(|| crate::i18n_error::code("PRESENCE_DISCONNECTED"))
                        }),
                        auto_mode: !auth_failed && auto_epoch == Some(disconnected_epoch),
                        ..Default::default()
                    };
                    close_transport();
                    active = None;
                    if !epoch_current || auth_failed {
                        auto_epoch = None;
                        desired = None;
                        retry_at = None;
                        desired_manual_status = None;
                        last_manual_status = None;
                    } else {
                        backoff = (backoff + 1).min(8);
                        retry_at =
                            Some(Instant::now() + Duration::from_secs((1u64 << backoff).min(120)));
                    }
                    publish_if_epoch_current(epoch_current, &output, view);
                    if epoch_current && auth_failed {
                        crate::market::expire_session_for_epoch(disconnected_epoch);
                    }
                }
            }
        });
        Actor { tx, view }
    })
}
#[tauri::command]
pub async fn market_presence(
    action: String,
    status: Option<String>,
    expected_account: String,
    expected_platform: String,
) -> Result<PresenceView, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let credential = crate::market::presence_credential(
            &expected_account,
            &expected_platform,
            matches!(action.as_str(), "set" | "auto"),
        )?;
        let worker = actor();
        match action.as_str() {
            "connect" | "reconnect" => worker
                .tx
                .try_send(Command::Connect(credential, action == "reconnect"))
                .map_err(|_| crate::i18n_error::code("PRESENCE_WORKER_BUSY"))?,
            "set" => {
                let status = status
                    .filter(|s| matches!(s.as_str(), "online" | "ingame" | "invisible"))
                    .ok_or_else(|| crate::i18n_error::code("PRESENCE_STATUS_INVALID"))?;
                worker
                    .tx
                    .try_send(Command::Set {
                        epoch: credential.epoch,
                        status,
                    })
                    .map_err(|_| crate::i18n_error::code("PRESENCE_WORKER_BUSY"))?;
            }
            "auto" => {
                let (enabled, offline_online) = match status.as_deref() {
                    Some("true" | "true:invisible") => (true, false),
                    Some("true:online" | "online") => (true, true),
                    Some("false") => (false, false),
                    _ => return Err(crate::i18n_error::code("PRESENCE_AUTO_MODE_INVALID")),
                };
                worker
                    .tx
                    .try_send(Command::Auto {
                        epoch: credential.epoch,
                        enabled,
                        offline_online,
                    })
                    .map_err(|_| crate::i18n_error::code("PRESENCE_WORKER_BUSY"))?;
            }
            "state" => {}
            _ => return Err(crate::i18n_error::code("PRESENCE_ACTION_UNKNOWN")),
        }
        let view = worker.view.lock().map_err(|_| crate::i18n_error::code("PRESENCE_LOCK_FAILED"))?.clone();
        if !view.account_id.is_empty()
            && (view.account_id != expected_account || view.platform != expected_platform)
        {
            return Ok(PresenceView::default());
        }
        Ok(view)
    })
    .await
    .map_err(|_| crate::i18n_error::code("PRESENCE_TASK_FAILED"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state() -> Protocol {
        Protocol::new(
            PresenceView {
                account_id: "a".into(),
                connected: true,
                ..Default::default()
            },
            "auth".into(),
        )
    }

    #[test]
    fn automatic_presence_uses_game_process_and_keeps_unknown_unset() {
        assert_eq!(auto_status(Some(true)), Some("ingame"));
        assert_eq!(auto_status(Some(false)), Some("invisible"));
        assert_eq!(auto_status(None), None);
        assert_eq!(auto_status_with_offline(Some(true), true), Some("ingame"));
        assert_eq!(auto_status_with_offline(Some(false), true), Some("online"));
        assert_eq!(auto_status_with_offline(None, true), None);
    }

    #[test]
    fn authentication_alone_does_not_assert_current_status() {
        let mut p = state();
        assert!(p
            .message(&json!({"route":"@wfm|cmd/auth/signIn:ok","id":"auth"}))
            .is_none());
        assert!(p.view.authenticated);
        assert!(!p.view.ready);
        assert!(p
            .message(&json!({"route":"@wfm|event/status/set","payload":{"status":"online"},"meta":{"stream":"status:a","revision":2}}))
            .is_none());
        assert!(p.view.ready);
        assert_eq!(p.view.status.as_deref(), Some("online"));
    }

    #[test]
    fn stale_foreign_and_uncorrelated_statuses_do_not_overwrite_truth() {
        let mut p = state();
        p.view.authenticated = true;
        p.view.status = Some("ingame".into());
        p.view.revision = Some(3);
        for message in [
            json!({"route":"@wfm|event/status/set","payload":{"status":"online"},"meta":{"stream":"status:b","revision":4}}),
            json!({"route":"@wfm|event/status/set","payload":{"status":"online"},"meta":{"stream":"status:a","revision":2}}),
            json!({"route":"@wfm|event/status/set","payload":{"status":"online"},"meta":{"stream":"status:a","revision":3}}),
            json!({"route":"@wfm|cmd/status/set:ok","id":"other","payload":{"status":"online"}}),
        ] {
            assert!(p.message(&message).is_none());
            assert_eq!(p.view.status.as_deref(), Some("ingame"));
        }
    }

    #[test]
    fn acknowledged_updates_clear_pending_without_optimistic_status() {
        let mut p = state();
        p.view.authenticated = true;
        p.view.pending = true;
        p.pending_id = Some("set-1".into());
        assert_eq!(p.view.status, None);
        assert!(p
            .message(&json!({"route":"@wfm|cmd/status/set:ok","id":"set-1","payload":{"status":"invisible"}}))
            .is_none());
        assert!(!p.view.pending);
        assert_eq!(p.view.status.as_deref(), Some("invisible"));
        assert!(!serde_json::to_string(&p.view).unwrap().contains("token"));
    }

    #[test]
    fn incoming_wfm_chat_events_parse_filter_self_and_deduplicate_by_id() {
        let mut p = state();
        let v2_msg = json!({
            "route": "@wfm|event/chat/newMessage",
            "payload": {
                "id": "msg-101",
                "sender": {"id": "buyer-1", "ingameName": "BuyerTenno"},
                "message": "Hi! WTB Arcane Energize 45p"
            }
        });
        // Unauthenticated frames must be ignored.
        assert!(p.message(&v2_msg).is_none());

        p.view.authenticated = true;
        let first = p.message(&v2_msg).expect("should emit incoming message");
        assert_eq!(first.message_id, "msg-101");
        assert_eq!(first.sender_name.as_deref(), Some("BuyerTenno"));
        assert_eq!(first.body, "Hi! WTB Arcane Energize 45p");

        // Duplicate message ID is deduplicated.
        assert!(p.message(&v2_msg).is_none());

        // Self-authored echo is ignored.
        let own_echo = json!({
            "route": "@wfm|event/chat/newMessage",
            "payload": {
                "id": "msg-102",
                "sender": {"id": "a", "ingameName": "Me"},
                "message": "Sure, inviting now"
            }
        });
        assert!(p.message(&own_echo).is_none());

        // Legacy v1 @WS/chats/NEW_MESSAGE envelope with nested message and chat_with.
        let v1_msg = json!({
            "type": "@WS/chats/NEW_MESSAGE",
            "payload": {
                "chat": {
                    "chat_with": [
                        {"id": "a", "ingame_name": "Me"},
                        {"id": "buyer-2", "ingame_name": "PrimeTrader"}
                    ]
                },
                "message": {
                    "id": "v1-msg-99",
                    "message_from": "buyer-2",
                    "raw_message": "WTB Torid Riven"
                }
            }
        });
        let parsed_v1 = p.message(&v1_msg).expect("should parse v1 chat frame");
        assert_eq!(parsed_v1.message_id, "v1-msg-99");
        assert_eq!(parsed_v1.sender_name.as_deref(), Some("PrimeTrader"));
        assert_eq!(parsed_v1.body, "WTB Torid Riven");

        // Non-message chat events (typing, read, delete) must be ignored.
        for ignored in [
            json!({"route": "@wfm|event/chat/typing", "payload": {"id": "t1", "message": "x"}}),
            json!({"route": "@wfm|event/chat/read", "payload": {"id": "r1", "message": "x"}}),
            json!({"route": "@wfm|event/chat/message:delete", "payload": {"id": "d1", "message": "x"}}),
        ] {
            assert!(p.message(&ignored).is_none());
        }
    }

    #[test]
    fn auto_command_updates_auto_epoch_and_view_even_when_disconnected() {
        let output = Arc::new(Mutex::new(PresenceView {
            account_id: "a".into(),
            platform: "pc".into(),
            error: Some("状态连接已断开，正在等待重连".into()),
            ..Default::default()
        }));
        let mut active = None;
        let mut auto_epoch = None;
        let mut auto_checked = Some(Instant::now());
        let mut desired_manual_status = Some((7, "invisible".into()));

        apply_auto_command(
            7,
            true,
            true,
            &mut active,
            &mut auto_epoch,
            &mut auto_checked,
            &mut desired_manual_status,
            &output,
        );
        assert_eq!(auto_epoch, Some(7));
        assert!(auto_checked.is_none());
        assert!(desired_manual_status.is_none());
        assert!(output.lock().unwrap().auto_mode);

        // Stale epoch must be ignored.
        apply_auto_command(
            6,
            false,
            false,
            &mut active,
            &mut auto_epoch,
            &mut auto_checked,
            &mut desired_manual_status,
            &output,
        );
        assert_eq!(auto_epoch, Some(7));
        assert!(output.lock().unwrap().auto_mode);

        // Disabling on current epoch clears auto_epoch and updates view.
        apply_auto_command(
            7,
            false,
            true,
            &mut active,
            &mut auto_epoch,
            &mut auto_checked,
            &mut desired_manual_status,
            &output,
        );
        assert_eq!(auto_epoch, None);
        assert!(!output.lock().unwrap().auto_mode);
    }

    #[test]
    fn manual_set_queues_status_and_publishes_auto_mode_false() {
        let output = Arc::new(Mutex::new(PresenceView {
            account_id: "a".into(),
            platform: "pc".into(),
            auto_mode: true,
            ..Default::default()
        }));
        let mut active = None;
        let mut auto_epoch = Some(7);
        let mut desired_manual_status = None;

        assert!(queue_manual_set_command(
            7,
            "invisible".into(),
            true,
            &mut active,
            &mut auto_epoch,
            &mut desired_manual_status,
            &output,
        ));
        assert_eq!(auto_epoch, None);
        assert_eq!(desired_manual_status, Some((7, "invisible".into())));
        assert!(!output.lock().unwrap().auto_mode);
    }

    #[test]
    fn disconnect_after_epoch_invalidation_publishes_default_view() {
        let output = Arc::new(Mutex::new(PresenceView::default()));
        let stale_view = PresenceView {
            account_id: "old_acc".into(),
            platform: "pc".into(),
            error: Some("ERR::PRESENCE_DISCONNECTED".into()),
            auto_mode: true,
            ..Default::default()
        };
        publish_if_epoch_current(false, &output, stale_view);
        let guard = output.lock().unwrap();
        assert!(guard.account_id.is_empty());
        assert!(guard.error.is_none());
        assert!(!guard.auto_mode);
    }

    #[test]
    fn ack_without_payload_status_still_clears_pending() {
        let mut p = state();
        p.view.authenticated = true;
        p.view.ready = true;
        p.view.status = Some("ingame".into());
        p.view.pending = true;
        p.pending_id = Some("auto-1-1".into());
        assert!(p
            .message(&json!({"route":"@wfm|cmd/status/set:ok","id":"auto-1-1"}))
            .is_none());
        assert!(!p.view.pending);
        assert!(p.pending_id.is_none());
        assert_eq!(p.view.status.as_deref(), Some("ingame"));
    }

    #[test]
    fn auto_game_debouncer_sets_initial_immediately_and_holds_transitions() {
        let mut d = AutoGameDebouncer::new(Duration::from_secs(10));
        let t0 = Instant::now();
        assert_eq!(d.observe(Some(false), t0), Some(false));
        assert_eq!(d.observe(Some(true), t0 + Duration::from_secs(5)), Some(false));
        assert_eq!(d.observe(Some(true), t0 + Duration::from_secs(10)), Some(false));
        assert_eq!(d.observe(Some(true), t0 + Duration::from_secs(15)), Some(true));
        // Brief blip back to false does not flip if true resumes before hold elapses.
        assert_eq!(d.observe(Some(false), t0 + Duration::from_secs(20)), Some(true));
        assert_eq!(d.observe(Some(true), t0 + Duration::from_secs(25)), Some(true));
        assert_eq!(auto_retry_delay_secs(1), 10);
        assert_eq!(auto_retry_delay_secs(6), 300);
    }
}
