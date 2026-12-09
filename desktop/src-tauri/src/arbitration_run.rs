//! Independent, bounded EE.log event reducer. Only structured mission events are retained.
use chrono::{DateTime, NaiveDateTime, Utc};
use regex::Regex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::BTreeSet, sync::LazyLock};

fn re(s: &str) -> Regex {
    Regex::new(s).expect("constant log grammar")
}
static TIME: LazyLock<Regex> = LazyLock::new(|| re(r"^!?(\d+(?:\.\d+)?)\s+(?:.*?\]:\s*)?(.*)$"));
static NODE: LazyLock<Regex> =
    LazyLock::new(|| re(r"\b([A-Za-z][A-Za-z0-9]*Node\d+)(_EliteAlert)?\b"));
static NAME: LazyLock<Regex> = LazyLock::new(|| {
    re(r"Mission name:\s*(.+?)\s*[(\u{ff08}]([^)\u{ff09}]+)[)\u{ff09}](?:\s*-\s*(.+?))?\s*$")
});
static ARBY_SUFFIX: LazyLock<Regex> = LazyLock::new(|| {
    re(r"(?i)^(?:Arbitration|仲裁|アービトレーション|중재|Арбитраж|Арбітраж|Schiedsgericht|Arbitrage|Arbitramento|Arbitragem|Arbitrato|Arbitraż|Tahkim)$")
});
static TYPE: LazyLock<Regex> =
    LazyLock::new(|| re(r"(?:mission type=|missionType=|for mission )(MT_[A-Z_]+)"));
static WAVE: LazyLock<Regex> = LazyLock::new(|| {
    re(
        r"(?:WaveDefend\.lua: (?:Defense wave:|Starting wave)|LoopDefend\.lua: Loop Defense wave:)\s*(\d+)\b",
    )
});
static AGENT: LazyLock<Regex> = LazyLock::new(|| re(r"OnAgentCreated\s+(/Npc/[A-Za-z0-9_]+)"));
static POSITION: LazyLock<Regex> = LazyLock::new(|| re(r"Spawned a (/Npc/[A-Za-z0-9_]+) @ Vector\(([-+\d.eE]+),\s*([-+\d.eE]+),\s*([-+\d.eE]+)\)"));
static OBJECTIVE: LazyLock<Regex> = LazyLock::new(|| re(r"Defense avatar was spawned at position \(([-+\d.eE]+),\s*([-+\d.eE]+),\s*([-+\d.eE]+)\)"));

#[derive(Clone, Default, Serialize, Deserialize, Debug)]
pub struct Position { pub seconds:f64, pub x:f64, pub y:f64, pub z:f64, pub kind:String, pub name:String }
#[derive(Clone, Default, Serialize, Deserialize, Debug)]
pub struct AgentType { pub name:String, pub kind:String, pub count:u32 }
static COUNTER: LazyLock<Regex> = LazyLock::new(|| re(r"\bLive (\d+) Spawned (\d+)"));
static MIGRATION: LazyLock<Regex> = LazyLock::new(|| {
    re(r"(?i)(?:\bhost migration\b|\bHostMigration\b|\b(?:Start|Begin|Finalize)HostMigration\b)")
});

fn is_host_migration(msg: &str) -> bool {
    if msg.contains("Host migration init timer")
        || msg.contains("gHostMigration")
        || msg.contains("FinalizeHostMigration, have data for 0 agent(s)")
        || msg.contains("WaveDefend.lua:")
    {
        return false;
    }
    MIGRATION.is_match(msg)
}

fn has_elite_marker(line: &str) -> bool {
    line.contains("_EliteAlert")
        || line.contains("eliteAlert=1")
        || line.contains("\"eliteAlert\":true")
        || line.contains("\"eliteAlert\": true")
}

#[derive(Clone, Default, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Interval {
    pub index: u32,
    pub kind: String,
    pub start: f64,
    pub end: Option<f64>,
    pub complete: bool,
    pub drones: u32,
}
#[derive(Clone, Default, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub seconds: f64,
    pub kind: String,
    pub label: String,
}
#[derive(Clone, Default, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    pub seconds: f64,
    pub enemies: u32,
    pub drones: u32,
    pub live: u32,
}
#[derive(Clone, Default, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Metadata {
    pub notes: String,
    pub role: String,
    pub favorite: bool,
    pub manual_vitus: Option<u32>,
}
#[derive(Clone, Default, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub id: String,
    pub node_id: String,
    pub node: String,
    pub planet: String,
    pub mission_type: String,
    pub source: String,
    pub status: String,
    pub start_utc: Option<String>,
    pub end_utc: Option<String>,
    pub start_log_seconds: f64,
    pub last_log_seconds: f64,
    pub gameplay_start: Option<f64>,
    pub gameplay_end: Option<f64>,
    pub is_host: Option<bool>,
    pub start_observed: bool,
    pub has_gap: bool,
    pub drone_telemetry: bool,
    pub waves_completed: u32,
    pub reward_cycles: Option<u32>,
    pub enemy_spawns: Option<u32>,
    pub drone_spawns: u32,
    pub intervals: Vec<Interval>,
    pub timeline: Vec<Event>,
    pub samples: Vec<Sample>,
    pub drone_times: Vec<f64>,
    pub quality_notes: Vec<String>,
    #[serde(default)]
    pub positions: Vec<Position>,
    #[serde(default)]
    pub agent_types: Vec<AgentType>,
    #[serde(default)]
    pub retained_log: String,
    #[serde(default)]
    pub log_truncated: bool,
    #[serde(default)]
    pub metadata: Metadata,
    #[serde(default)]
    pub vitus_start: Option<u32>,
    #[serde(default)]
    pub vitus_end: Option<u32>,
    #[serde(default)]
    pub actual_vitus: Option<u32>,
}
pub const VITUS_ITEM_ID: &str = "/Lotus/Types/Items/MiscItems/Elitium";
pub fn vitus_from_snapshot(s: &crate::collection::Snapshot) -> Option<u32> {
    if let Some(&count) = s.counts.get(VITUS_ITEM_ID) {
        u32::try_from(count).ok()
    } else if s.complete {
        Some(0)
    } else {
        None
    }
}
impl Run {
    pub fn event(&mut self, t: f64, kind: &str, label: &str) {
        if self.timeline.len() < 4096 {
            self.timeline.push(Event {
                seconds: t,
                kind: kind.into(),
                label: label.into(),
            });
        }
    }
    pub fn gap(&mut self, reason: &str) {
        self.has_gap = true;
        if !self.quality_notes.iter().any(|s| s == reason) {
            if self.quality_notes.len() < 64 {
                self.quality_notes.push(reason.into());
            } else if let Some(last) = self.quality_notes.last_mut() {
                *last = reason.into();
            }
        }
        self.reward_cycles = None;
    }
    pub fn duration(&self) -> Option<f64> {
        self.gameplay_start
            .map(|t| (self.gameplay_end.unwrap_or(self.last_log_seconds) - t).max(0.0))
    }
    fn complete_wave(&mut self, t: f64) {
        if let Some(w) = self
            .intervals
            .last_mut()
            .filter(|w| w.kind == "wave" && !w.complete)
        {
            w.end = Some(t);
            w.complete = true;
            self.waves_completed += 1;
        }
    }
}

fn retain_line(run:&mut Run,line:&str){
    if run.log_truncated{return;}
    if run.retained_log.len()+line.len()+1<=8*1024*1024{run.retained_log.push_str(line);run.retained_log.push('\n');}else{run.log_truncated=true;}
}

pub struct Parser {
    pub active: Option<Run>,
    pub finished: Vec<Run>,
    source: String,
    session_key: String,
    session_header: String,
    pub account_boundary: bool,
    origin: Option<DateTime<Utc>>,
    previous: Option<f64>,
    node: String,
    mission_type: String,
    host: Option<bool>,
    drones: BTreeSet<String>,
    agents: BTreeSet<String>,
    positioned: BTreeSet<String>,
    spawn_counter: Option<u32>,
    candidate: Option<(String, f64)>,
    last_activity: f64,
    last_reward: Option<f64>,
    pending_loading_time: Option<f64>,
    pending_elite_node: Option<String>,
    state_started_at: Option<f64>,
    explicit_elite_at: Option<f64>,
    pending: Vec<u8>,
    discard: bool,
}
impl Parser {
    pub fn new(source: &str, key: &str) -> Self {
        Self {
            active: None,
            finished: vec![],
            account_boundary: false,
            source: source.into(),
            session_key: key.into(),
            session_header: String::new(),
            origin: None,
            previous: None,
            node: String::new(),
            mission_type: String::new(),
            host: None,
            drones: BTreeSet::new(),
            agents: BTreeSet::new(),
            positioned: BTreeSet::new(),
            spawn_counter: None,
            candidate: None,
            last_activity: 0.,
            last_reward: None,
            pending_loading_time: None,
            pending_elite_node: None,
            state_started_at: None,
            explicit_elite_at: None,
            pending: vec![],
            discard: false,
        }
    }
    pub fn feed(&mut self, bytes: &[u8]) {
        for &b in bytes {
            if b == b'\n' {
                if !self.discard {
                    let line = String::from_utf8_lossy(&self.pending).into_owned();
                    self.line(line.trim_end_matches('\r'));
                }
                self.pending.clear();
                self.discard = false;
            } else if !self.discard {
                if self.pending.len() < 1024 * 1024 {
                    self.pending.push(b);
                } else {
                    self.pending.clear();
                    self.discard = true;
                    if let Some(r) = &mut self.active {
                        r.gap("日志单行超限，已跳过");
                    }
                }
            }
        }
    }
    pub fn eof(&mut self) {
        if !self.pending.is_empty() && !self.discard {
            let line = String::from_utf8_lossy(&self.pending).into_owned();
            self.line(line.trim_end_matches('\r'));
        }
        self.pending.clear();
        self.interrupt("日志结束，未观察到任务结束");
    }
    pub fn interrupt(&mut self, reason: &str) {
        if let Some(mut r) = self.active.take() {
            if r.status == "recording" {
                r.status = "interrupted".into();
                r.gap(reason);
            }
            self.finished.push(r);
        }
        self.drones.clear();
        self.agents.clear();
        self.positioned.clear();
        self.spawn_counter = None;
        self.candidate = None;
        self.last_reward = None;
        self.state_started_at = None;
        self.explicit_elite_at = None;
    }
    fn clear_session(&mut self, reason: &str) {
        self.interrupt(reason);
        self.node.clear();
        self.mission_type.clear();
        self.host = None;
        self.pending_loading_time = None;
        self.pending_elite_node = None;
        self.state_started_at = None;
        self.explicit_elite_at = None;
        self.pending.clear();
        self.discard = false;
    }
    pub fn boundary(&mut self, reason: &str) {
        self.clear_session(reason);
        self.account_boundary = true;
    }
    pub fn reset(&mut self, reason: &str) {
        self.clear_session(reason);
        self.origin = None;
        self.session_header.clear();
        self.previous = None;
    }
    fn utc(&self, t: f64) -> Option<String> {
        self.origin
            .map(|v| (v + chrono::Duration::milliseconds((t * 1000.) as i64)).to_rfc3339())
    }
    fn start(&mut self, t: f64) {
        self.drones.clear();
        self.agents.clear();
        self.positioned.clear();
        self.spawn_counter = None;
        self.last_reward = None;
        self.candidate = None;
        self.pending_loading_time = None;
        self.pending_elite_node = None;
        self.state_started_at = None;
        self.explicit_elite_at = None;
        self.last_activity = t;
        let identity = format!(
            "{}:{}:{}:{:.3}",
            self.origin
                .map(|v| v.to_rfc3339())
                .unwrap_or_else(|| self.session_key.clone()),
            self.node,
            self.mission_type,
            t
        );
        let id = format!("arby-{:x}", Sha256::digest(identity.as_bytes()));
        self.active = Some(Run {
            id,
            node_id: self.node.clone(),
            mission_type: self.mission_type.clone(),
            source: self.source.clone(),
            status: "recording".into(),
            start_utc: self.utc(t),
            retained_log: self.session_header.clone(),
            start_log_seconds: t,
            last_log_seconds: t,
            is_host: self.host,
            ..Default::default()
        });
    }
    fn end(&mut self, t: f64, status: &str) {
        let end_t = self
            .active
            .as_ref()
            .map_or(t, |r| r.last_log_seconds.max(t));
        let utc = self.utc(end_t);
        if let Some(r) = &mut self.active {
            if r.status == "recording" || r.status == "ended" {
                r.status = status.into();
                r.gameplay_end = Some(end_t);
                r.end_utc = utc;
                r.last_log_seconds = end_t;
                r.event(end_t, "end", status);
            }
        }
    }
    pub fn line(&mut self, line: &str) {
        if self.source == "live-ee-log" && self.account_boundary {
            return;
        }
        let cap = TIME.captures(line);
        let (t, msg) = if let Some(c) = cap.as_ref() {
            let Ok(t) = c[1].parse::<f64>() else { return };
            if !t.is_finite() || t > 1e10 {
                return;
            }
            (t, c.get(2).unwrap().as_str())
        } else {
            if let Some(c) = TYPE.captures(line) {
                self.mission_type = mode(&c[1]).into();
                if let Some(r) = self.active.as_mut().filter(|r| r.status == "recording") {
                    r.mission_type = self.mission_type.clone();
                }
            }
            if line.trim_start().starts_with("location=") {
                if let Some(c) = NODE.captures(line) {
                    self.node = c[1].into();
                    if let Some(r) = self.active.as_mut().filter(|r| r.status == "recording") {
                        if r.node_id.is_empty() || has_elite_marker(line) {
                            r.node_id = self.node.clone();
                        }
                    }
                }
            } else if let Some(c) = NODE.captures(line) {
                if has_elite_marker(line) {
                    self.node = c[1].into();
                    if let Some(r) = &mut self.active {
                        if r.status == "recording" && r.node_id.is_empty() {
                            r.node_id = self.node.clone();
                        }
                    }
                }
            }
            if has_elite_marker(line) && self.active.is_none() {
                if let Some(start_t) = self.pending_loading_time {
                    self.start(start_t);
                    self.explicit_elite_at = Some(start_t);
                    if let Some(r) = &mut self.active {
                        if r.node_id.is_empty() && !self.node.is_empty() {
                            r.node_id = self.node.clone();
                        }
                        if r.mission_type.is_empty() && !self.mission_type.is_empty() {
                            r.mission_type = self.mission_type.clone();
                        }
                    }
                }
            }
            if let Some(r) = self.active.as_mut().filter(|r| r.status == "recording") {
                retain_line(r, line);
            }
            return;
        };
        if self
            .previous
            .is_some_and(|p| t < p - 300. || (t < 2. && p > 60.))
        {
            self.reset("游戏日志时钟重置");
        }
        self.previous = Some(t);
        if let Some((_, tail)) = msg.split_once("[UTC:") {
            if let Some((date, _)) = tail.split_once(']') {
                let date = date.split_whitespace().collect::<Vec<_>>().join(" ");
                if let Ok(time) = NaiveDateTime::parse_from_str(&date, "%a %b %e %H:%M:%S %Y") {
                    self.session_header=format!("{line}\n");
                    self.origin =
                        Some(time.and_utc() - chrono::Duration::milliseconds((t * 1000.) as i64));
                }
            }
        }
        if msg.contains("LoginDone result=true")
            || crate::account_signals::is_sys_info_event(line, "Logged in ")
            || crate::account_signals::is_sys_info_event(line, "Logged out")
        {
            self.boundary("登录账户发生变化");
            return;
        }
        let loading = msg.contains("Host loading")
            || msg.contains("Host_StartMatch")
            || msg.contains("Client loading")
            || msg.contains("Client_StartMatch")
            || msg.contains("Client joining mission in-progress");
        let client_loading = msg.contains("Client loading")
            || msg.contains("Client_StartMatch")
            || msg.contains("Client joining mission in-progress");
        let elite_marker = has_elite_marker(msg);
        if msg.contains("Starting session on HOST")
            || msg.contains("Host loading")
            || msg.contains("Host_StartMatch")
        {
            self.host = Some(true);
        } else if msg.contains("Starting session on CLIENT") || client_loading {
            self.host = Some(false);
        }
        if loading {
            self.pending_loading_time = Some(t);
        } else if self.pending_loading_time.is_some_and(|lt| t - lt > 5.0) {
            self.pending_loading_time = None;
        }
        if loading
            && !elite_marker
            && self
                .active
                .as_ref()
                .is_some_and(|r| r.status != "recording")
        {
            self.interrupt("进入非仲裁任务");
            self.node.clear();
            self.mission_type.clear();
        }
        if let Some(c) = NODE.captures(msg) {
            let is_pending_decl =
                msg.contains("Pending mission:") || msg.contains("Set squad mission:");
            if is_pending_decl {
                if c.get(2).is_some() || elite_marker {
                    self.pending_elite_node = Some(c[1].to_string());
                } else {
                    self.pending_elite_node = None;
                }
            }
            if loading || is_pending_decl || msg.contains("SyncAutoPopulatedConsumables") {
                let node = c[1].to_string();
                let loading_is_elite = loading
                    && (c.get(2).is_some()
                        || elite_marker
                        || (client_loading
                            && self.pending_elite_node.as_deref() == Some(node.as_str())));
                if loading
                    && self.active.as_ref().is_some_and(|r| {
                        r.status != "recording" || (!r.node_id.is_empty() && r.node_id != node)
                    })
                {
                    self.interrupt("进入另一任务");
                }
                self.node = node;
                if loading_is_elite && self.active.is_none() {
                    self.start(t);
                    self.explicit_elite_at = Some(t);
                }
                if let Some(r) = &mut self.active {
                    if r.status == "recording" && r.node_id.is_empty() {
                        r.node_id = self.node.clone();
                    }
                }
            }
        }
        if let Some((_, tail)) = msg.split_once("Mission name:") {
            if !tail.trim().is_empty() {
                if let Some(c) = NAME.captures(msg) {
                    let node_name = c[1].trim();
                    let planet_name = c[2].trim();
                    if c.get(3).is_some_and(|m| ARBY_SUFFIX.is_match(m.as_str())) {
                        if self.active.as_ref().is_some_and(|r| {
                            r.status != "recording" || (!r.node.is_empty() && r.node != node_name)
                        }) {
                            self.interrupt("进入另一任务");
                        }
                        if self.active.is_none() {
                            self.start(t);
                        }
                        if let Some(r) = &mut self.active {
                            r.node = node_name.into();
                            r.planet = planet_name.into();
                        }
                    } else if self
                        .active
                        .as_ref()
                        .is_some_and(|r| r.status == "recording")
                        && self.explicit_elite_at.is_some_and(|at| (t - at).abs() <= 5.0)
                    {
                        if let Some(r) = &mut self.active {
                            if r.node.is_empty() {
                                r.node = node_name.into();
                            }
                            if r.planet.is_empty() {
                                r.planet = planet_name.into();
                            }
                        }
                    } else {
                        self.interrupt("进入非仲裁任务");
                        self.node.clear();
                        self.mission_type.clear();
                        self.pending_elite_node = None;
                    }
                } else {
                    self.interrupt("进入非仲裁任务");
                    self.node.clear();
                    self.mission_type.clear();
                    self.pending_elite_node = None;
                }
            }
        }
        // A published arbitration schedule or vote does not constitute a started run.
        if let Some(c) = TYPE.captures(msg) {
            self.mission_type = mode(&c[1]).into();
            if let Some(r) = self.active.as_mut().filter(|r| r.status == "recording") {
                r.mission_type = self.mission_type.clone();
            }
        }
        let agent = AGENT.captures(msg).map(|c| c[1].to_string());
        let drone = agent
            .as_deref()
            .is_some_and(|a| a.starts_with("/Npc/CorpusEliteShieldDroneAgent"));
        if drone && self.active.is_none() {
            self.start(t);
            if let Some(r) = &mut self.active {
                r.gap("半途开始采集，缺少任务起点");
            }
        }
        if self.active.as_ref().is_some_and(|r| r.status == "recording")
            && (msg.contains("Level=/Lotus/Levels/Proc/PlayerShip/")
                || msg.contains("EIDOLONMP: Going back to hub"))
        {
            if self.active.as_ref().is_some_and(|r| {
                r.start_observed
                    || r.gameplay_start.is_some()
                    || r.drone_spawns > 0
                    || !r.intervals.is_empty()
            }) {
                self.interrupt("已返回飞船或中继站");
            } else {
                self.active = None;
                self.drones.clear();
                self.agents.clear();
                self.positioned.clear();
                self.spawn_counter = None;
                self.candidate = None;
                self.last_reward = None;
                self.state_started_at = None;
                self.explicit_elite_at = None;
            }
            self.pending_elite_node = None;
            self.pending_loading_time = None;
            return;
        }
        let Some(r) = &mut self.active else {
            return;
        };
        if r.status != "recording" {
            if msg.contains("EIDOLONMP: Going back to hub")
                || msg.contains("Level=/Lotus/Levels/Proc/PlayerShip/")
            {
                self.interrupt("");
            }
            return;
        }
        if t < r.last_log_seconds - 1. {
            return;
        }
        if t > r.last_log_seconds + 300. {
            r.gap("日志超过五分钟没有事件");
        }
        r.last_log_seconds = r.last_log_seconds.max(t);
        retain_line(r,line);
        if let Some(c)=POSITION.captures(msg) {
            let name=c[1].to_string();
            if r.positions.len()<50000 && !self.positioned.contains(&name) {
                if let (Ok(x),Ok(y),Ok(z))=(c[2].parse::<f64>(),c[3].parse::<f64>(),c[4].parse::<f64>()) {
                    if [x,y,z].iter().all(|v|v.is_finite()&&v.abs()<1e8) {
                        self.positioned.insert(name.clone());
                        r.positions.push(Position{seconds:t,x,y,z,kind:if name.starts_with("/Npc/CorpusEliteShieldDroneAgent"){"drone"}else{"enemy"}.into(),name});
                    }
                }
            }
        }
        if let Some(c)=OBJECTIVE.captures(msg) {
            if r.positions.len()<50000 {
                if let (Ok(x),Ok(y),Ok(z))=(c[1].parse::<f64>(),c[2].parse::<f64>(),c[3].parse::<f64>()) {
                    if [x,y,z].iter().all(|v|v.is_finite()&&v.abs()<1e8) && !r.positions.iter().any(|p|p.kind=="objective"&&p.x==x&&p.y==y&&p.z==z) {
                        r.positions.push(Position{seconds:t,x,y,z,kind:"objective".into(),name:"Defense objective".into()});
                    }
                }
            }
        }
        r.is_host = self.host;
        if msg.contains("LoopDefend.lua:")
            && (self.mission_type.is_empty() || self.mission_type == "Defense")
        {
            self.mission_type = "Mirror Defense".into();
            r.mission_type = self.mission_type.clone();
        }
        if msg.contains("OnStateStarted, mission type=") {
            r.start_observed = true;
            if self.state_started_at.is_none() {
                self.state_started_at = Some(t);
            }
        }
        if (r.start_observed || !r.intervals.is_empty() || r.drone_spawns > 0)
            && is_host_migration(msg)
        {
            r.gap("房主迁移，统计可能不完整");
            r.event(t, "migration", "房主迁移");
            self.spawn_counter = None;
        }
        let wave = WAVE.captures(msg).and_then(|c| c[1].parse::<u32>().ok());
        let lower_msg = msg.to_ascii_lowercase();
        let gameplay = wave == Some(1)
            || msg.contains("Survival: Starting survival")
            || msg.contains("PurifyMission.lua: ModeState = 2")
            || msg.contains("State Change: ENDLESS")
            || (msg.contains("Disruption: State change: ARTIFACT_ROUND")
                && !msg.contains("ARTIFACT_ROUND_DONE"))
            || (msg.contains("TerritoryMission.lua:")
                && (lower_msg.contains("control")
                    || lower_msg.contains("captured")
                    || lower_msg.contains("starting round")
                    || lower_msg.contains("round 1")))
            || (msg.contains("ExcavateMission.lua:")
                && (lower_msg.contains("start")
                    || lower_msg.contains("spawn")
                    || lower_msg.contains("artifact")
                    || lower_msg.contains("excavator")))
            || (msg.contains("EvacuationMission.lua:")
                && (lower_msg.contains("start") || lower_msg.contains("spawn")))
            || msg.contains("VoidCascade")
            || msg.contains("CascadeMission")
            || msg.contains("AlchemyMission");
        if gameplay && r.gameplay_start.is_none() {
            r.gameplay_start = Some(t);
            r.reward_cycles = if r.has_gap { None } else { Some(0) };
            r.event(t, "start", "任务计时开始");
        }
        if r.gameplay_start.is_none() {
            if let Some(st) = self.state_started_at {
                if r.is_host == Some(false)
                    || matches!(
                        r.mission_type.as_str(),
                        "Excavation"
                            | "Defection"
                            | "Void Cascade"
                            | "Void Flood"
                            | "Alchemy"
                            | "Void Armageddon"
                    )
                {
                    r.gameplay_start = Some(st);
                    r.reward_cycles = if r.has_gap { None } else { Some(0) };
                    r.event(st, "start", "任务计时开始");
                }
            }
        }
        if let Some(index) = wave {
            if !r
                .intervals
                .iter()
                .any(|w| w.kind == "wave" && w.index == index)
            {
                r.complete_wave(t);
                if r.intervals.len() < 10000 {
                    r.intervals.push(Interval {
                        index,
                        kind: "wave".into(),
                        start: t,
                        ..Default::default()
                    });
                } else {
                    r.gap("波次记录达到上限");
                }
                if r.gameplay_start.is_none() {
                    r.gap("缺少首波起点");
                }
                r.event(t, "wave", &format!("第 {index} 波"));
                self.last_activity = t;
            }
        }
        if msg.contains("WaveDefend.lua: _SleepBetweenWaves(")
            || msg.contains("LoopDefend.lua: _SleepBetweenRounds(")
            || msg.contains("LoopDefend.lua: Mission continue.")
            || msg.contains("Received request to open continue mission screen.")
        {
            r.complete_wave(t);
        }
        let reward = msg.contains("Gave reward tier")
            || msg.contains("Disruption: State change: ARTIFACT_ROUND_DONE")
            || msg.contains("Endless mission reward given")
            || (msg.contains("Created /Lotus/Interface/DefenseReward.swf")
                && ([
                    "Interception",
                    "Infested Salvage",
                    "Defection",
                    "Void Armageddon",
                ]
                .contains(&r.mission_type.as_str())
                    || (matches!(r.mission_type.as_str(), "Defense" | "Mirror Defense")
                        && r.waves_completed == 0)));
        if reward && r.gameplay_start.is_none() {
            let st = self.state_started_at.unwrap_or(r.start_log_seconds);
            r.gameplay_start = Some(st);
            r.reward_cycles = if r.has_gap { None } else { Some(0) };
            r.event(st, "start", "任务计时开始");
        }
        if reward && self.last_reward.is_none_or(|p| t - p > 30.) {
            let interval_start = self
                .last_reward
                .unwrap_or_else(|| r.gameplay_start.unwrap_or(r.start_log_seconds));
            self.last_reward = Some(t);
            let index = r.intervals.iter().filter(|w| w.kind == "rotation").count() as u32 + 1;
            let interval_drones = r
                .drone_times
                .iter()
                .filter(|&&dt| {
                    if index == 1 {
                        dt >= interval_start && dt <= t
                    } else {
                        dt > interval_start && dt <= t
                    }
                })
                .count() as u32;
            if r.intervals.len() < 10000 {
                r.intervals.push(Interval {
                    index,
                    kind: "rotation".into(),
                    start: interval_start,
                    end: Some(t),
                    complete: true,
                    drones: interval_drones,
                });
            }
            r.event(t, "reward", "完成奖励轮次");
            self.last_activity = t;
        }
        if !r.has_gap && r.gameplay_start.is_some() {
            r.reward_cycles = Some(if self.last_reward.is_some() {
                r.intervals.iter().filter(|w| w.kind == "rotation").count() as u32
            } else if r.mission_type == "Mirror Defense" {
                r.waves_completed / 2
            } else if r.mission_type == "Defense" {
                r.waves_completed / 3
            } else {
                0
            });
        }
        if let Some(agent) = agent {
            if self.agents.len()<200000 && self.agents.insert(agent.clone()) {
                let name=agent.trim_start_matches("/Npc/").trim_end_matches(|c:char|c.is_ascii_digit()).to_string();
                let kind=if drone{"drone"}else{"agent"};
                if let Some(a)=r.agent_types.iter_mut().find(|a|a.name==name&&a.kind==kind){a.count=a.count.saturating_add(1);}
                else if r.agent_types.len()<2048{r.agent_types.push(AgentType{name,kind:kind.into(),count:1});}
            }
            if drone && self.drones.len() < 200000 && self.drones.insert(agent) {
                if !r.start_observed && r.gameplay_start.is_none() {
                    r.gameplay_start = Some(t);
                    r.event(t, "start", "任务计时开始");
                }
                r.drone_spawns += 1;
                r.drone_times.push(t);
                r.drone_telemetry = true;
                if let Some(w) = r.intervals.last_mut().filter(|w| !w.complete) {
                    w.drones += 1;
                }
                self.last_activity = t;
            }
            if let Some(c) = COUNTER.captures(msg) {
                let live = c[1].parse::<u32>().unwrap_or(0);
                let count = c[2].parse::<u32>().unwrap_or(0);
                if let Some(prev) = self.spawn_counter {
                    if count >= prev {
                        r.enemy_spawns =
                            Some(r.enemy_spawns.unwrap_or(0).saturating_add(count - prev));
                    } else {
                        let note = "敌人生成计数器已分段重置";
                        if !r.quality_notes.iter().any(|s| s == note) {
                            r.quality_notes.push(note.into());
                        }
                    }
                } else {
                    r.enemy_spawns = Some(0);
                }
                self.spawn_counter = Some(count);
                let sample = Sample {
                    seconds: t,
                    enemies: r.enemy_spawns.unwrap_or(0),
                    drones: r.drone_spawns,
                    live,
                };
                if r.samples.last().is_some_and(|s| {
                    ((s.seconds - r.start_log_seconds) / 5.).floor()
                        == ((t - r.start_log_seconds) / 5.).floor()
                }) {
                    *r.samples.last_mut().unwrap() = sample;
                } else if r.samples.len() < 12000 {
                    r.samples.push(sample);
                } else {
                    r.gap("采样数量达到上限");
                }
            }
        }
        if msg.contains("EndOfMatch.lua: Mission Succeeded") {
            self.candidate = Some(("completed".into(), t));
        } else if msg.contains("EndOfMatch.lua: Mission Failed") {
            self.candidate = Some(("failed".into(), t));
        }
        if msg.contains("TopMenu.lua: Abort:") {
            self.end(t, "aborted");
        } else if msg.contains("ExtractionTimer.lua: EOM: All players extracting") {
            self.end(t, "completed");
        } else if msg.contains("EOM missionLocationUnlocked=") || msg.contains("MISSION_SCORE ") {
            let status = self
                .candidate
                .as_ref()
                .filter(|(_, s)| t - *s <= 10. && *s >= self.last_activity)
                .map(|(v, _)| v.as_str())
                .unwrap_or("ended")
                .to_owned();
            self.end(t, &status);
        }
    }
}
fn mode(s: &str) -> &str {
    match s {
        "MT_DEFENSE" => "Defense",
        "MT_SURVIVAL" => "Survival",
        "MT_TERRITORY" => "Interception",
        "MT_PURIFY" => "Infested Salvage",
        "MT_ARTIFACT" => "Disruption",
        "MT_EXCAVATE" => "Excavation",
        "MT_MIRROR_DEFENSE" => "Mirror Defense",
        "MT_VOID_CASCADE" => "Void Cascade",
        "MT_EVACUATION" => "Defection",
        "MT_CORRUPTION" => "Void Flood",
        "MT_ALCHEMY" => "Alchemy",
        "MT_ARMAGEDDON" => "Void Armageddon",
        _ => s,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires explicit local EE.log path"]
    fn local_log_spatial_replay() {
        let path=std::env::var("MYFRAME_ARBI_REPLAY_PATH").expect("set explicit input log");let bytes=std::fs::read(path).unwrap();let mut p=parser();p.feed(&bytes);p.eof();
        let positions:usize=p.finished.iter().map(|r|r.positions.len()).sum();let agents:usize=p.finished.iter().map(|r|r.agent_types.len()).sum();
        assert!(positions>0,"supplied log must contain observed positions");assert!(agents>0);
        for r in &p.finished {let encoded=serde_json::to_string(r).unwrap();let decoded:Run=serde_json::from_str(&encoded).unwrap();assert_eq!(decoded.positions.len(),r.positions.len());assert_eq!(decoded.retained_log,r.retained_log);}
        println!("runs={} positions={} named_types={}",p.finished.len(),positions,agents);
    }
    #[test]
    fn retains_real_spawn_grammar_and_deduplicates_named_creations() {
        let mut p=parser();p.feed(START.as_bytes());
        p.line("232 AI [Info]: OnAgentCreated /Npc/MacheteWomanNoCover6 Live 6 Spawned 0");
        p.line("232 AI [Info]: OnAgentCreated /Npc/MacheteWomanNoCover6 Live 6 Spawned 0");
        p.line("233 Script [Info]: WaveDefend.lua: Spawned a /Npc/MacheteWomanNoCover6 @ Vector(-19.9109, 55.1499, 78.4219), spawn point: /Layer1/NpcSpawnPoint110 @ Vector(10, 20, 30)");
        p.line("233 Script [Info]: WaveDefend.lua: Spawned a /Npc/MacheteWomanNoCover6 @ Vector(-19.9109, 55.1499, 78.4219)");
        p.line("234 Script [Info]: WaveDefend.lua: Defense avatar was spawned at position (58.300052, 55.424167, 47.160022)");
        let r=p.active.as_ref().unwrap();assert_eq!(r.positions.len(),2);assert_eq!(r.positions[0].x,-19.9109);assert_eq!(r.positions[0].kind,"enemy");assert_eq!(r.positions[1].kind,"objective");assert_eq!(r.agent_types[0].count,1);assert_eq!(r.agent_types[0].name,"MacheteWomanNoCover");
        let saved=serde_json::to_string(r).unwrap();let restored:Run=serde_json::from_str(&saved).unwrap();assert_eq!(restored.positions.len(),2);
        p.interrupt("end");p.feed(START.as_bytes());p.line("232 AI [Info]: OnAgentCreated /Npc/MacheteWomanNoCover6");assert_eq!(p.active.as_ref().unwrap().agent_types[0].count,1);
    }
    fn parser() -> Parser {
        Parser::new("import", "fixture")
    }
    #[test]fn exported_log_keeps_clock_origin_and_multiline_mission_data(){let mut p=Parser::new("import","raw");p.feed(START.as_bytes());p.line("    location=SolNode707_EliteAlert");let r=p.active.as_ref().unwrap();assert!(r.retained_log.starts_with("0.021 Sys [Diag]: Current time:"));assert!(r.retained_log.contains("Mission name:"));assert!(r.retained_log.ends_with("    location=SolNode707_EliteAlert\n"));}
    const START:&str="0.021 Sys [Diag]: Current time: [UTC: Sat Oct 24 15:09:14 2026]\n218.317 Script [Info]: ThemedSquadOverlay.lua: Mission name: Hyf (火卫二) - 仲裁\n218.317 Script [Info]: Host loading {\"name\":\"SolNode707_EliteAlert\"}\n221.862 Net [Info]: Starting session on HOST\n223.455 Game [Info]: OnStateStarted, mission type=MT_DEFENSE\n231.292 Script [Info]: WaveDefend.lua: Defense wave: 1\n";
    #[test]
    fn hyf_abort_and_fragmented_drone_dedup() {
        let mut p = parser();
        p.feed(START.as_bytes());
        p.feed(b"231.300 AI [Info]: OnAgentCreated /Npc/CorpusEliteShieldDroneAg");
        p.feed(b"ent3 Live 3 Spawned 1\n231.300 AI [Info]: OnAgentCreated /Npc/CorpusEliteShieldDroneAgent3 Live 3 Spawned 1\n");
        for i in 2..=4 {
            p.line(&format!(
                "{} Script [Info]: WaveDefend.lua: Starting wave {i}",
                231 + i * 12
            ));
        }
        p.line("280.400 Script [Info]: TopMenu.lua: Abort: host/no session");
        p.line("280.400 Sys [Info]: EOM missionLocationUnlocked=1");
        p.eof();
        let r = &p.finished[0];
        assert_eq!(r.node_id, "SolNode707");
        assert_eq!(r.status, "aborted");
        assert_eq!(r.waves_completed, 3);
        assert_eq!(r.drone_spawns, 1);
        assert_eq!(r.reward_cycles, Some(1));
        assert_eq!(r.is_host, Some(true));
        assert!((r.duration().unwrap() - 49.108).abs() < 0.001);
        assert!(r.start_utc.is_some());
    }
    #[test]
    fn schedule_does_not_create_run() {
        let mut p = parser();
        p.line("2 Script [Info]: EliteAlertMission at SolNode707 (火卫二 - Hyf)");
        p.line("3 Net [Info]: Set squad mission: SolNode707_EliteAlert");
        assert!(p.active.is_none());
    }
    #[test]
    fn sanitized_real_hyf_matches_screenshot_for_all_chunk_boundaries() {
        let bytes = include_bytes!("../../tests/fixtures/arbitration-hyf.txt");
        for size in [1, 7, 127, 65536] {
            let mut p = parser();
            for chunk in bytes.chunks(size) {
                p.feed(chunk);
            }
            p.eof();
            assert_eq!(p.finished.len(), 1);
            let r = &p.finished[0];
            assert_eq!(r.node_id, "SolNode707");
            assert_eq!(r.node, "Hyf");
            assert_eq!(r.status, "aborted");
            assert_eq!(r.waves_completed, 3);
            assert_eq!(r.drone_spawns, 4);
            assert_eq!(r.reward_cycles, Some(1));
            assert!(!r.has_gap);
            assert!((r.duration().unwrap() - 49.108).abs() < 0.00001);
        }
    }
    #[test]
    fn unknown_outcome_and_missing_telemetry() {
        let mut p = parser();
        p.feed(START.as_bytes());
        p.line("270 Sys [Info]: EOM missionLocationUnlocked=1");
        let r = p.active.unwrap();
        assert_eq!(r.status, "ended");
        assert!(!r.drone_telemetry);
    }
    #[test]
    fn outcome_requires_corroboration_and_no_recent_activity() {
        let mut p = parser();
        p.feed(START.as_bytes());
        p.line("270 Script [Info]: EndOfMatch.lua: Mission Succeeded");
        assert_eq!(p.active.as_ref().unwrap().status, "recording");
        p.line("271 Sys [Info]: MISSION_SCORE 100");
        assert_eq!(p.active.unwrap().status, "completed");
    }
    #[test]
    fn migration_and_partial_are_not_full_runs() {
        let mut p = parser();
        p.line("200 AI [Info]: OnAgentCreated /Npc/CorpusEliteShieldDroneAgent3");
        p.line("210 Net [Info]: HostMigration::Start");
        p.eof();
        let r = &p.finished[0];
        assert!(r.has_gap);
        assert_eq!(r.reward_cycles, None);
        assert_eq!(r.status, "interrupted");
    }
    #[test]
    fn live_login_boundary_discards_following_account_until_rebound() {
        let mut p = Parser::new("live-ee-log", "test");
        p.feed(START.as_bytes());
        p.feed(b"240 Script [Info]: MainMenu::LoginDone result=true\n250 Script [Info]: Mission name: Other (Deimos) - Arbitration\n251 AI [Info]: OnAgentCreated /Npc/CorpusEliteShieldDroneAgent5\n");
        assert!(p.active.is_none());
        assert!(p.account_boundary);
        assert_eq!(p.finished.len(), 1);
        assert_eq!(p.finished[0].status, "interrupted");
    }
    #[test]
    fn clock_reset_retains_checkpoint() {
        let mut p = parser();
        p.feed(START.as_bytes());
        p.line("0.021 Sys [Diag]: Current time: [UTC: Sat Oct 24 16:09:14 2026]");
        assert_eq!(p.finished[0].status, "interrupted");
        assert!(p.active.is_none());
    }
    #[test]
    fn normal_mission_after_arbitration_cannot_extend_it() {
        let mut p = parser();
        p.feed(START.as_bytes());
        p.line("250 Script [Info]: ThemedSquadOverlay.lua: Mission name: 道场");
        p.line("270 Script [Info]: WaveDefend.lua: Defense wave: 8");
        assert!(p.active.is_none());
        assert_eq!(p.finished.len(), 1);
    }
    #[test]
    fn normal_defense_migration_init_lines_do_not_create_gap() {
        let mut p = parser();
        p.feed(START.as_bytes());
        p.line("223.456 Script [Info]: WaveDefend.lua: WaveDefense: Host migration init timer restarted: 0 seconds elapsed.");
        p.line("224.000 Script [Info]: WaveDefend.lua: Spawning defense avatar after migration");
        p.line("224.100 Game [Info]: FinalizeHostMigration, have data for 0 agent(s)");
        p.line("224.200 AI [Info]: SetLockDown 1 cooldown 180 gHostMigration 1");
        p.line("245.000 Script [Info]: WaveDefend.lua: Defense wave: 2");
        p.line("260.000 Script [Info]: WaveDefend.lua: Defense wave: 3");
        p.line("275.000 Script [Info]: WaveDefend.lua: _SleepBetweenWaves(3)");
        p.line("280.000 Sys [Info]: EOM missionLocationUnlocked=1");
        p.eof();
        let r = &p.finished[0];
        assert!(!r.has_gap);
        assert_eq!(r.reward_cycles, Some(1));
        assert!(r.timeline.iter().all(|e| e.kind != "migration"));
    }
    #[test]
    fn survival_rotations_track_per_rotation_start_and_drones() {
        let mut p = parser();
        p.line("10 Script [Info]: ThemedSquadOverlay.lua: Mission name: Stickney (火卫一) - 仲裁");
        p.line("11 Script [Info]: Host loading SettlementNode3_EliteAlert");
        p.line("12 Game [Info]: OnStateStarted, mission type=MT_SURVIVAL");
        p.line("15 Script [Info]: Survival: Starting survival");
        p.line("100 AI [Info]: OnAgentCreated /Npc/CorpusEliteShieldDroneAgent1 Live 3 Spawned 1");
        p.line("200 AI [Info]: OnAgentCreated /Npc/CorpusEliteShieldDroneAgent2 Live 3 Spawned 2");
        p.line("315 Script [Info]: Survival: Gave reward tier A");
        p.line("450 AI [Info]: OnAgentCreated /Npc/CorpusEliteShieldDroneAgent3 Live 3 Spawned 3");
        p.line("615 Script [Info]: Survival: Gave reward tier B");
        p.line("700 AI [Info]: OnAgentCreated /Npc/CorpusEliteShieldDroneAgent4 Live 3 Spawned 4");
        let r = p.active.as_ref().unwrap();
        assert_eq!(r.intervals.len(), 2);
        assert_eq!(r.intervals[0].start, 15.0);
        assert_eq!(r.intervals[0].end, Some(315.0));
        assert_eq!(r.intervals[0].drones, 2);
        assert_eq!(r.intervals[1].start, 315.0);
        assert_eq!(r.intervals[1].end, Some(615.0));
        assert_eq!(r.intervals[1].drones, 1);
    }
    #[test]
    fn orbiter_return_stops_stuck_recording() {
        let mut p = parser();
        p.feed(START.as_bytes());
        assert!(p.active.is_some());
        p.line("260 Sys [Info]: Level=/Lotus/Levels/Proc/PlayerShip/PlayerShip");
        assert!(p.active.is_none());
        assert_eq!(p.finished.len(), 1);
        assert_eq!(p.finished[0].status, "interrupted");
    }
    #[test]
    fn client_defense_tracks_gameplay_start_and_defense_reward_rotations() {
        let mut p = parser();
        p.line("10.0 Net [Info]: **** Starting session on CLIENT");
        p.line("12.0 Script [Info]: ThemedSquadOverlay.lua: Mission name: Hyf (Deimos) - Arbitration");
        p.line("12.0 Script [Info]: ThemedSquadOverlay.lua: Client loading SolNode707_EliteAlert");
        p.line("15.0 Game [Info]: OnStateStarted, mission type=MT_DEFENSE");
        p.line("180.0 Sys [Info]: Created /Lotus/Interface/DefenseReward.swf");
        p.line("360.0 Sys [Info]: Created /Lotus/Interface/DefenseReward.swf");
        let r = p.active.as_ref().unwrap();
        assert_eq!(r.is_host, Some(false));
        assert_eq!(r.gameplay_start, Some(15.0));
        assert_eq!(r.reward_cycles, Some(2));
        assert_eq!(r.intervals.len(), 2);
        assert_eq!(r.intervals[0].kind, "rotation");
        assert!(!r.drone_telemetry);
        assert!(!r.has_gap);
    }
    #[test]
    fn client_multiline_mission_info_starts_arbitration_run() {
        let mut p = parser();
        p.feed(
            concat!(
                "10.0 Script [Info]: ThemedSquadOverlay.lua: Client loading with MissionInfo:\n",
                "    location=SolNode707_EliteAlert\n",
                "    missionType=MT_SURVIVAL\n",
                "15.0 Game [Info]: OnStateStarted, mission type=MT_SURVIVAL\n",
            )
            .as_bytes(),
        );
        let r = p.active.as_ref().unwrap();
        assert_eq!(r.status, "recording");
        assert_eq!(r.node_id, "SolNode707");
        assert_eq!(r.mission_type, "Survival");
        assert_eq!(r.is_host, Some(false));
        assert_eq!(r.gameplay_start, Some(15.0));
    }
    #[test]
    fn host_excavation_tracks_start_drones_and_reward_cycles() {
        let mut p = parser();
        p.line("10.0 Script [Info]: Host loading SolNode123_EliteAlert");
        p.line("12.0 Game [Info]: OnStateStarted, mission type=MT_EXCAVATE");
        p.line("40.0 AI [Info]: OnAgentCreated /Npc/CorpusEliteShieldDroneAgent1 Live 4 Spawned 1");
        p.line("140.0 Script [Info]: ExcavateMission.lua: Gave reward tier A");
        let r = p.active.as_ref().unwrap();
        assert_eq!(r.mission_type, "Excavation");
        assert_eq!(r.gameplay_start, Some(12.0));
        assert_eq!(r.reward_cycles, Some(1));
        assert_eq!(r.drone_spawns, 1);
        assert!(!r.has_gap);
    }
    #[test]
    fn multilingual_and_empty_mission_names_after_elite_load_do_not_abort() {
        let mut p = parser();
        p.line("10.0 Script [Info]: ThemedSquadOverlay.lua: Host loading SolNode707_EliteAlert");
        p.line("10.1 Script [Info]: ThemedSquadOverlay.lua: Mission name: ");
        p.line("10.2 Script [Info]: ThemedSquadOverlay.lua: Mission name: Hyf（ダイモス） - アービトレーション");
        let r = p.active.as_ref().unwrap();
        assert_eq!(r.status, "recording");
        assert_eq!(r.node, "Hyf");
        assert_eq!(r.planet, "ダイモス");

        let mut p2 = parser();
        p2.line("20.0 Script [Info]: Host loading SolNode450_EliteAlert");
        p2.line("20.1 Script [Info]: Mission name: Tyana Pass (Mars) - UnknownLocale");
        let r2 = p2.active.as_ref().unwrap();
        assert_eq!(r2.status, "recording");
        assert_eq!(r2.node, "Tyana Pass");
    }
    #[test]
    fn spawn_counter_reset_notes_segment_without_clearing_reward_cycles() {
        let mut p = parser();
        p.feed(START.as_bytes());
        p.line("232.0 AI [Info]: OnAgentCreated /Npc/Enemy1 Live 3 Spawned 10");
        p.line("240.0 AI [Info]: OnAgentCreated /Npc/Enemy2 Live 2 Spawned 2");
        p.line("250.0 Script [Info]: WaveDefend.lua: _SleepBetweenWaves(3)");
        let r = p.active.as_ref().unwrap();
        assert!(!r.has_gap);
        assert_eq!(r.reward_cycles, Some(0));
        assert!(r.quality_notes.iter().any(|n| n.contains("分段重置")));
    }
    #[test]
    fn import_preserves_utc_origin_and_id_dedup_across_login_done() {
        let log = concat!(
            "0.021 Sys [Diag]: Current time: [UTC: Sat Oct 24 15:09:14 2026]\n",
            "15.0 Script [Info]: MainMenu::LoginDone result=true\n",
            "20.0 Sys [Info]: Logged in TennoA (id)\n",
            "100.0 Script [Info]: ThemedSquadOverlay.lua: Mission name: Hyf (火卫二) - 仲裁\n",
            "100.0 Script [Info]: Host loading SolNode707_EliteAlert\n",
            "102.0 Game [Info]: OnStateStarted, mission type=MT_DEFENSE\n",
            "105.0 Script [Info]: WaveDefend.lua: Defense wave: 1\n",
            "140.0 Script [Info]: TopMenu.lua: Abort:\n",
        );
        let mut p1 = Parser::new("import-ee-log", "key-1");
        p1.feed(log.as_bytes());
        p1.eof();
        let mut p2 = Parser::new("import-ee-log", "key-2");
        p2.feed(log.as_bytes());
        p2.eof();
        let r1 = &p1.finished[0];
        let r2 = &p2.finished[0];
        assert!(r1.start_utc.is_some());
        assert!(r1.end_utc.is_some());
        assert!(r1.retained_log.starts_with("0.021 Sys [Diag]: Current time:"));
        assert_eq!(r1.id, r2.id);
    }
    #[test]
    fn sys_logged_out_and_logged_in_trigger_boundary_while_chat_does_not() {
        let mut p = Parser::new("live-ee-log", "test");
        p.feed(START.as_bytes());
        p.line("240 Chat [Info]: Sys [Info]: Logged out");
        assert!(!p.account_boundary);
        assert!(p.active.is_some());
        p.line("250.0 Sys [Info]: Logged out");
        assert!(p.account_boundary);
        assert!(p.active.is_none());

        let mut p2 = Parser::new("live-ee-log", "test2");
        p2.feed(START.as_bytes());
        p2.line("250.0 Sys [Info]: Logged in TennoB (id)");
        assert!(p2.account_boundary);
        assert!(p2.active.is_none());
    }
    #[test]
    fn orbiter_return_before_state_started_discards_phantom_run() {
        let mut p = parser();
        p.line("10.0 Script [Info]: ThemedSquadOverlay.lua: Mission name: Hyf (Deimos) - Arbitration");
        p.line("10.0 Script [Info]: Host loading SolNode707_EliteAlert");
        assert!(p.active.is_some());
        p.line("15.0 Sys [Info]: Level=/Lotus/Levels/Proc/PlayerShip/PlayerShip");
        assert!(p.active.is_none());
        assert!(p.finished.is_empty());
    }
    #[test]
    fn ended_run_metadata_is_not_mutated_by_subsequent_type_or_location_lines() {
        let mut p = parser();
        p.feed(START.as_bytes());
        p.line("250.0 Script [Info]: TopMenu.lua: Abort:");
        assert_eq!(p.active.as_ref().unwrap().status, "aborted");
        p.line("    missionType=MT_EXCAVATE");
        p.line("    location=SolNode123");
        p.line("255.0 Game [Info]: OnStateStarted, mission type=MT_SURVIVAL");
        let r = p.active.as_ref().unwrap();
        assert_eq!(r.mission_type, "Defense");
        assert_eq!(r.node_id, "SolNode707");
    }
    #[test]
    fn mirror_defense_reward_swf_tracks_client_without_mixing_host_waves() {
        let mut host = parser();
        host.line("10.0 Script [Info]: Host loading SolNode450_EliteAlert");
        host.line("12.0 Game [Info]: OnStateStarted, mission type=MT_MIRROR_DEFENSE");
        host.line("20.0 Script [Info]: LoopDefend.lua: Loop Defense wave: 1");
        host.line("150.0 Script [Info]: LoopDefend.lua: Loop Defense wave: 2");
        host.line("180.0 Script [Info]: LoopDefend.lua: Loop Defense wave: 3");
        host.line("181.0 Sys [Info]: Created /Lotus/Interface/DefenseReward.swf");
        let h = host.active.as_ref().unwrap();
        assert!(h.intervals.iter().all(|i| i.kind == "wave"));
        assert_eq!(h.reward_cycles, Some(1));

        let mut client = parser();
        client.line("10.0 Net [Info]: **** Starting session on CLIENT");
        client.line("11.0 Script [Info]: Client loading SolNode450_EliteAlert");
        client.line("12.0 Game [Info]: OnStateStarted, mission type=MT_MIRROR_DEFENSE");
        client.line("180.0 Sys [Info]: Created /Lotus/Interface/DefenseReward.swf");
        let c = client.active.as_ref().unwrap();
        assert_eq!(c.intervals.len(), 1);
        assert_eq!(c.intervals[0].kind, "rotation");
        assert_eq!(c.reward_cycles, Some(1));
    }
    #[test]
    fn parser_end_preserves_monotonic_last_log_seconds_and_caps_quality_notes() {
        let mut p = parser();
        p.feed(START.as_bytes());
        p.line("260.500 AI [Info]: OnAgentCreated /Npc/CorpusEliteShieldDroneAgent3 Live 3 Spawned 1");
        p.line("260.200 Sys [Info]: EOM missionLocationUnlocked=1");
        let mut r = p.active.expect("ended run");
        assert_eq!(r.status, "ended");
        assert!(r.last_log_seconds >= 260.5);
        assert!(r.last_log_seconds >= r.start_log_seconds);
        for i in 0..70 {
            r.gap(&format!("note-{i}"));
        }
        assert_eq!(r.quality_notes.len(), 64);
        assert_eq!(r.quality_notes.last().map(String::as_str), Some("note-69"));
    }
}
