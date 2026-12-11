//! Incremental, account-bound EE.log events. OCR is never evidence of a completed trade/relic opening.
#[path = "dbwin_log.rs"]
pub mod dbwin_log;

use crate::{
    collection,
    domain::{Exchange, ExchangeItem},
    AppState,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    io::{Read, Seek, SeekFrom},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant, SystemTime},
};
use tauri::{Emitter, Manager};
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Part {
    pub item_id: Option<String>,
    pub quantity: u64,
    pub raw_display_name: String,
    pub rank: Option<u32>,
    pub rank_known: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Finished {
    pub id: String,
    pub account_scope: String,
    pub captured_at: String,
    pub partner: String,
    pub sent: Vec<Part>,
    pub received: Vec<Part>,
    pub kind: String,
    pub complete: bool,
    pub platinum: Option<u64>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum RivenMode {
    Chat,
    Reroll,
}
impl RivenMode {
    fn as_str(self) -> &'static str {
        match self {
            Self::Chat => "chat",
            Self::Reroll => "reroll",
        }
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PlayerDefeatKind {
    Killed,
    Downed,
    MissionFailed,
}
impl PlayerDefeatKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Killed => "killed",
            Self::Downed => "downed",
            Self::MissionFailed => "mission_failed",
        }
    }
}
#[derive(Debug)]
enum Event {
    Relic { offset: u64 },
    RelicClosed,
    MissionEra { era: Option<String>, requiem: bool },
    Recommendation { offset: u64, after_reward: bool },
    RecommendationClosed,
    Trade { offset: u64, lines: Vec<String> },
    Conversation {
        offset: u64,
        player: String,
        raw_text: Option<String>,
        notify_world: bool,
    },
    RivenOpened { mode: RivenMode },
    RivenClosed,
    ActivityCompleted { kind: String, stage: Option<u8>, tag: Option<String> },
    PlayerDefeat {
        kind: PlayerDefeatKind,
        killer: Option<String>,
        weapon: Option<String>,
        failure_reason: Option<String>,
    },
    MissionState {
        phase: String,
        mission_tag: Option<String>,
        era: Option<String>,
    },
    CombatTelemetry {
        kind: String,
        subject: Option<String>,
        detail: Option<String>,
    },
}
struct PendingTrade {
    offset: u64,
    started_at: chrono::DateTime<chrono::Utc>,
    lines: Vec<String>,
    dialog_closed: bool,
}
#[derive(Default)]
struct Parser {
    requiem: bool,
    era: Option<String>,
    trade: Option<PendingTrade>,
    riven_hud: i32,
    riven_reroll: bool,
    last_console: Option<(chrono::DateTime<chrono::Utc>, Option<i64>)>,
    last_relic: Option<(chrono::DateTime<chrono::Utc>, Option<i64>)>,
    recommendation: Option<(chrono::DateTime<chrono::Utc>, Option<i64>, bool)>,
    pending_sortie_stage: Option<u8>,
    pending_archon_stage: Option<u8>,
    pending_is_lite_sortie: bool,
    pending_hard_daily: Option<String>,
    local_player_name: Option<String>,
    last_defeat_at: Option<chrono::DateTime<chrono::Utc>>,
    last_mission_failed_at: Option<chrono::DateTime<chrono::Utc>>,
    last_hunter_spawn_at: Option<chrono::DateTime<chrono::Utc>>,
    last_host_migration_at: Option<chrono::DateTime<chrono::Utc>>,
    pending_failure_reason: Option<String>,
    mission_tag: Option<String>,
    last_mission_phase: Option<(String, chrono::DateTime<chrono::Utc>)>,
}
fn is_lite_sortie_tag(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("litesortie") || lower.contains("narmersortie") || lower.contains("archonhunt")
}
fn parse_sortie_stage_token(raw: &str) -> Option<u8> {
    let trimmed = raw
        .trim()
        .trim_matches(|c: char| matches!(c, '"' | '\'' | ',' | '}'));
    match trimmed {
        "Mission1" | "Stage1" | "1" => Some(1),
        "Mission2" | "Stage2" | "2" => Some(2),
        "Mission3" | "Stage3" | "3" => Some(3),
        _ => None,
    }
}
fn parse_ee_log_timestamp_ms(line: &str) -> Option<i64> {
    let token = line.split_ascii_whitespace().next()?;
    if token.is_empty() || !token.chars().all(|c| c.is_ascii_digit() || c == '.') {
        return None;
    }
    let secs = token.parse::<f64>().ok()?;
    if !secs.is_finite() || secs < 0.0 || secs > 1e9 {
        return None;
    }
    Some((secs * 1000.0).round() as i64)
}
fn elapsed_event_ms(
    start_wall: chrono::DateTime<chrono::Utc>,
    start_log_ms: Option<i64>,
    now_wall: chrono::DateTime<chrono::Utc>,
    now_log_ms: Option<i64>,
) -> i64 {
    if let (Some(start), Some(current)) = (start_log_ms, now_log_ms) {
        if current >= start {
            return current - start;
        }
    }
    now_wall.signed_duration_since(start_wall).num_milliseconds()
}
fn is_relic_selection_exit_line(line: &str) -> bool {
    if line.contains("Chat [") {
        return false;
    }
    line.contains("MapRedux.lua: Confirm sector ")
        || line.contains("ThemedSquadOverlay.lua: Host loading")
        || line.contains("ThemedSquadOverlay.lua: Client loading")
        || line.contains("ThemedSquadOverlay.lua: Lobby::Host_StartMatch")
        || line.contains("Game [Info]: OnStateStarted, mission type=")
        || line.contains("EndOfMatch.lua: Mission Succeeded")
        || line.contains("EndOfMatch.lua: Mission Failed")
        || line.contains("GiveMissionRewards.")
}
fn parse_logged_in_name(line: &str) -> Option<Option<String>> {
    let (prefix, message) = line.split_once(" Sys [Info]: ")?;
    let timestamp = prefix.trim();
    if timestamp.is_empty()
        || !timestamp.chars().all(|c| c.is_ascii_digit() || c == '.')
        || !timestamp.parse::<f64>().is_ok_and(|n| n.is_finite() && n >= 0.0)
    {
        return None;
    }
    if let Some(rest) = message.strip_prefix("Logged in ") {
        let name = rest.split('(').next()?.trim();
        if !name.is_empty()
            && name.len() <= 64
            && name
                .chars()
                .all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.'))
        {
            return Some(Some(name.to_owned()));
        }
        return Some(None);
    }
    if message.starts_with("Logged out") {
        return Some(None);
    }
    None
}
fn clean_combat_label(raw: &str) -> Option<String> {
    let trimmed = raw
        .trim()
        .trim_end_matches(|c: char| matches!(c, '.' | ',' | '!' | '?' | ';' | ':' | ')' | ']'));
    let cleaned: String = trimmed
        .chars()
        .filter(|c| !c.is_control())
        .take(64)
        .collect();
    let final_str = cleaned.trim();
    if final_str.is_empty() {
        None
    } else {
        Some(final_str.to_owned())
    }
}
fn parse_player_combat_defeat(
    line: &str,
    local_player_name: &str,
) -> Option<(PlayerDefeatKind, Option<String>, Option<String>)> {
    let (prefix, message) = line.split_once(" Game [Info]: ")?;
    let timestamp = prefix.trim();
    if timestamp.is_empty()
        || !timestamp.chars().all(|c| c.is_ascii_digit() || c == '.')
        || !timestamp.parse::<f64>().is_ok_and(|n| n.is_finite() && n >= 0.0)
    {
        return None;
    }
    let (subject, kind, tail) = if let Some((subj, rest)) = message.split_once(" was killed by ") {
        (subj.trim(), PlayerDefeatKind::Killed, rest)
    } else if let Some((subj, rest)) = message.split_once(" was downed ") {
        (subj.trim(), PlayerDefeatKind::Downed, rest)
    } else if let Some(subj) = message.trim_end().strip_suffix(" was downed") {
        (subj.trim(), PlayerDefeatKind::Downed, "")
    } else {
        return None;
    };
    if !subject.eq_ignore_ascii_case(local_player_name) {
        return None;
    }
    let after_from = tail
        .split_once(" from an ")
        .or_else(|| tail.split_once(" from a "))
        .map(|(_, r)| r);
    let (killer_raw, weapon_raw) = if let Some(rest) = after_from {
        if let Some((k, w)) = rest
            .split_once(" using an ")
            .or_else(|| rest.split_once(" using a "))
        {
            (Some(k), Some(w))
        } else {
            (Some(rest), None)
        }
    } else if let Some((_, w)) = tail
        .split_once(" using an ")
        .or_else(|| tail.split_once(" using a "))
    {
        (None, Some(w))
    } else {
        (None, None)
    };
    Some((
        kind,
        killer_raw.and_then(clean_combat_label),
        weapon_raw.and_then(clean_combat_label),
    ))
}
fn sanitize_whisper_player(raw: &str) -> Option<String> {
    let cleaned: String = raw
        .trim()
        .chars()
        .filter(|c| !c.is_control() && (c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')))
        .take(64)
        .collect();
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned)
    }
}

fn is_valid_whisper_player(player: &str) -> bool {
    !player.is_empty()
        && player.len() <= 64
        && player
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
}

fn sanitize_whisper_raw_text(raw: &str) -> Option<String> {
    let mut collapsed = String::new();
    let mut prev_space = false;
    for ch in raw.chars() {
        if ch.is_control()
            || matches!(ch, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
            || ('\u{e000}'..='\u{f8ff}').contains(&ch)
        {
            if !collapsed.is_empty() && !prev_space {
                collapsed.push(' ');
                prev_space = true;
            }
            continue;
        }
        if ch.is_whitespace() {
            if !collapsed.is_empty() && !prev_space {
                collapsed.push(' ');
                prev_space = true;
            }
        } else {
            collapsed.push(ch);
            prev_space = false;
        }
    }
    let trimmed = collapsed.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.chars().take(240).collect())
    }
}

fn parse_whisper_log_line(
    line: &str,
    local_player_name: Option<&str>,
) -> Option<(String, Option<String>, bool)> {
    if let Some(after_tab) = line
        .split("ChatRedux::AddTab: Adding tab with channel name: F")
        .nth(1)
    {
        let (player_part, index_part) = after_tab.split_once(" to index")?;
        let player = player_part.trim();
        if !is_valid_whisper_player(player) {
            return None;
        }
        let after_digits = index_part
            .trim_start()
            .trim_start_matches(|c: char| c.is_ascii_digit())
            .trim_start();
        let raw_text = after_digits
            .strip_prefix(':')
            .or_else(|| after_digits.strip_prefix(", message="))
            .or_else(|| after_digits.strip_prefix("message="))
            .or_else(|| after_digits.strip_prefix(", text="))
            .or_else(|| after_digits.strip_prefix("text="))
            .and_then(sanitize_whisper_raw_text);
        return Some((player.to_owned(), raw_text, true));
    }

    if line.contains("ChatRedux::") {
        let after_f = line
            .split("channel name: F")
            .nth(1)
            .or_else(|| line.split("channel=F").nth(1))
            .or_else(|| line.split("[F").nth(1));
        if let Some(rest) = after_f {
            let end_idx = rest
                .find(|c: char| matches!(c, ':' | ']' | ',' | ' '))
                .unwrap_or(rest.len());
            let player = rest[..end_idx].trim();
            if is_valid_whisper_player(player)
                && !local_player_name.is_some_and(|me| me.eq_ignore_ascii_case(player))
            {
                let tail = rest[end_idx..].trim_start_matches(']').trim_start();
                let msg_candidate = tail
                    .strip_prefix("message=")
                    .or_else(|| tail.strip_prefix(", message="))
                    .or_else(|| tail.strip_prefix("text="))
                    .or_else(|| tail.strip_prefix(", text="))
                    .or_else(|| tail.strip_prefix(':'));
                if let Some(clean_msg) = msg_candidate.and_then(sanitize_whisper_raw_text) {
                    return Some((player.to_owned(), Some(clean_msg), false));
                }
            }
        }
    }

    if let Some((_, chat_body)) = line.split_once(" Chat [Info]: ") {
        let trimmed = chat_body.trim_start();
        if let Some(rest) = trimmed.strip_prefix("Whisper from ") {
            if let Some((player_part, msg_part)) = rest.split_once(':') {
                let player = player_part.trim();
                if is_valid_whisper_player(player)
                    && !local_player_name.is_some_and(|me| me.eq_ignore_ascii_case(player))
                {
                    if let Some(clean_msg) = sanitize_whisper_raw_text(msg_part) {
                        return Some((player.to_owned(), Some(clean_msg), false));
                    }
                }
            }
        } else if let Some(rest) = trimmed.strip_prefix("[F") {
            if let Some((channel_player, after_bracket)) = rest.split_once(']') {
                let player = channel_player.trim();
                if is_valid_whisper_player(player)
                    && !local_player_name.is_some_and(|me| me.eq_ignore_ascii_case(player))
                {
                    let after_trim = after_bracket.trim_start();
                    let msg_raw = if let Some((speaker, msg)) = after_trim.split_once(':') {
                        let spk = speaker.trim();
                        if !spk.is_empty()
                            && local_player_name.is_some_and(|me| me.eq_ignore_ascii_case(spk))
                        {
                            return None;
                        }
                        msg
                    } else {
                        after_trim
                    };
                    if let Some(clean_msg) = sanitize_whisper_raw_text(msg_raw) {
                        return Some((player.to_owned(), Some(clean_msg), false));
                    }
                }
            }
        }
    }

    None
}
fn parse_mission_tag(line: &str) -> Option<String> {
    let raw = if let Some((_, rest)) = line.split_once("activeMissionTag=") {
        rest.split(|c: char| c.is_whitespace() || matches!(c, ',' | '"' | '\'' | ')' | '}' | ']'))
            .next()
    } else if let Some((_, rest)) = line.split_once("\"activeMissionTag\" : \"") {
        rest.split('"').next()
    } else if line.contains("ThemedSquadOverlay.lua:") {
        line.split_once("\"name\":\"")
            .or_else(|| line.split_once("\"name\" : \""))
            .and_then(|(_, rest)| rest.split('"').next())
    } else {
        None
    }?;
    let cleaned: String = raw
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.' | '/'))
        .take(64)
        .collect();
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned)
    }
}
fn parse_mission_failure_reason(line: &str) -> Option<&'static str> {
    let lower = line.to_ascii_lowercase();
    if lower.contains("chat [") {
        return None;
    }
    if lower.contains("defense target destroyed")
        || lower.contains("defenseagent") && lower.contains("died")
        || lower.contains("artifact destroyed")
        || lower.contains("cryopod") && lower.contains("destroyed")
    {
        return Some("defense_object_destroyed");
    }
    if lower.contains("lifesupport") && (lower.contains("depleted") || lower.contains("expired"))
        || lower.contains("out of life support")
    {
        return Some("life_support_depleted");
    }
    if lower.contains("rescuetarget") && (lower.contains("died") || lower.contains("bleedout"))
        || lower.contains("hostage died")
    {
        return Some("rescue_bleedout");
    }
    if lower.contains("spydestroyed")
        || lower.contains("vault data purged")
        || lower.contains("data destruction complete")
    {
        return Some("spy_data_purged");
    }
    if lower.contains("mission timer expired") || lower.contains("failtimerexpired") {
        return Some("time_expired");
    }
    None
}

fn parse_hunter_or_boss_spawn(line: &str) -> Option<&'static str> {
    if line.contains("Chat [") {
        return None;
    }
    if !(line.contains("Script [Info]:")
        || line.contains("Game [Info]:")
        || line.contains("AI [Info]:"))
    {
        return None;
    }
    let lower = line.to_ascii_lowercase();
    if lower.contains("sigil")
        || lower.contains("skin")
        || lower.contains("noggle")
        || lower.contains("glyph")
        || lower.contains("emblem")
        || lower.contains("killed")
        || lower.contains("died")
        || lower.contains("defeated")
    {
        return None;
    }
    let has_spawn_signal = lower.contains("spawn")
        || lower.contains("transmission")
        || lower.contains("incoming")
        || lower.contains("appeared")
        || lower.contains("created") && lower.contains("agent");
    if !has_spawn_signal {
        return None;
    }
    if lower.contains("shadowstalker") || lower.contains("shadow stalker") {
        Some("Shadow Stalker")
    } else if lower.contains("stalker") {
        Some("Stalker")
    } else if lower.contains("torment") && lower.contains("acolyte") {
        Some("Acolyte (Torment)")
    } else if lower.contains("violence") && lower.contains("acolyte") {
        Some("Acolyte (Violence)")
    } else if lower.contains("malice") && lower.contains("acolyte") {
        Some("Acolyte (Malice)")
    } else if lower.contains("mania") && lower.contains("acolyte") {
        Some("Acolyte (Mania)")
    } else if lower.contains("angst") && lower.contains("acolyte") {
        Some("Acolyte (Angst)")
    } else if lower.contains("misery") && lower.contains("acolyte") {
        Some("Acolyte (Misery)")
    } else if lower.contains("acolyte") || lower.contains("heavyacolyte") {
        Some("Steel Path Acolyte")
    } else if lower.contains("kuvalich") || lower.contains("kuva lich") {
        Some("Kuva Lich")
    } else if lower.contains("parvossister") || lower.contains("sister of parvos") {
        Some("Sister of Parvos")
    } else if lower.contains("zanukahunter") {
        Some("Zanuka Hunter")
    } else if lower.contains("grustrag") {
        Some("The Grustrag Three")
    } else {
        None
    }
}

fn parse_squad_or_host_event(
    line: &str,
    local_player_name: Option<&str>,
) -> Option<(String, Option<String>, Option<String>)> {
    if line.contains("Chat [") {
        return None;
    }
    if line.contains("HostMigration::")
        || line.contains("Net [Info]: Migrating host")
        || line.contains("Starting host migration")
    {
        let phase = if line.contains("Complete") || line.contains("Finished") {
            "completed"
        } else {
            "started"
        };
        return Some(("host_migration".into(), None, Some(phase.into())));
    }
    if let Some((_, rest)) = line
        .split_once("AddSquadMember: ")
        .or_else(|| line.split_once("Squad: Adding member "))
    {
        let raw_name = rest
            .split(|c: char| matches!(c, ',' | '(' | ' ' | '\t' | '['))
            .next()
            .unwrap_or("");
        if let Some(clean_p) = sanitize_whisper_player(raw_name) {
            if !local_player_name.is_some_and(|me| me.eq_ignore_ascii_case(&clean_p)) {
                return Some(("squad_join".into(), Some(clean_p), None));
            }
        }
    }
    if let Some((_, rest)) = line
        .split_once("RemoveSquadMember: ")
        .or_else(|| line.split_once("Squad: Removing member "))
    {
        let raw_name = rest
            .split(|c: char| matches!(c, ',' | '(' | ' ' | '\t' | '['))
            .next()
            .unwrap_or("");
        if let Some(clean_p) = sanitize_whisper_player(raw_name) {
            if !local_player_name.is_some_and(|me| me.eq_ignore_ascii_case(&clean_p)) {
                return Some(("squad_leave".into(), Some(clean_p), None));
            }
        }
    }
    None
}

fn is_orbiter_return_line(line: &str) -> bool {
    if line.contains("Chat [") {
        return false;
    }
    if line.contains("Level=/Lotus/Levels/Proc/PlayerShip/")
        || line.contains("EIDOLONMP: Going back to hub")
        || line.contains("MainMenu::LoginDone")
        || line.contains("/Lotus/Interface/Liset")
        || line.contains("LisetMain.lua")
        || line.contains("Returning to Liset")
        || line.contains("Returning to Orbiter")
    {
        return true;
    }
    if line.contains("Net [Info]: SetSquadMission") && !line.contains("SolNode") {
        return true;
    }
    (line.contains("Sys [Info]:")
        || line.contains("Game [Info]:")
        || line.contains("Script [Info]:"))
        && (line.contains("Orbiter") || line.contains("Loadout"))
}
fn is_trade_confirm_start(line: &str) -> bool {
    line.contains("Are you sure you want to accept this trade? You are offering")
        || line.contains("确定接受这项交易")
        || line.contains("確定接受這項交易")
        || line.contains("你确定要接受这次交易")
        || line.contains("你确定要接受该交易")
        || line.contains("你确定要接受此交易")
        || line.contains("你确定要接受这项交易")
        || line.contains("您确定要接受这次交易")
        || line.contains("您确定要接受这项交易")
        || line.contains("你確定要接受這次交易")
        || line.contains("你確定要接受該交易")
        || line.contains("你確定要接受此交易")
        || line.contains("你確定要接受這項交易")
        || line.contains("您確定要接受這次交易")
        || line.contains("您確定要接受這項交易")
        || line.contains("是否接受此次交易")
        || line.contains("是否接受这项交易")
        || line.contains("是否接受這項交易")
}
fn is_trade_dialog_cancelled(line: &str) -> bool {
    if line.contains("Dialog.lua: SendResult_MENU_CANCEL") {
        return true;
    }
    if let Some((_, rest)) = line.split_once("Dialog.lua: Dialog::SendResult(") {
        if let Some((code, _)) = rest.split_once(')') {
            if code.trim() != "4" {
                return true;
            }
        }
    }
    if line.contains("Trade.lua: DBG: HudVis 0") {
        return true;
    }
    let ok_dialog = line.contains("Dialog::CreateOk(description=")
        || line.contains("Dialog::CreateOkCancel(description=");
    ok_dialog
        && (line.contains("The trade failed")
            || line.contains("trade was cancelled")
            || line.contains("trade was canceled")
            || line.contains("交易失败")
            || line.contains("交易失敗")
            || line.contains("交易已取消")
            || line.contains("交易被取消")
            || line.contains("/Lotus/Language/Menu/TradeFailed")
            || line.contains("/Lotus/Language/Menu/TradeCancelled"))
}
fn is_riven_cycle_dialog(line: &str) -> bool {
    line.contains("Dialog::CreateOkCancel(description=")
        && (line.contains("Cycle Riven")
            || line.contains("Are you sure you want to cycle")
            || line.contains("循环裂罅")
            || line.contains("循環裂罅")
            || line.contains("洗练裂罅")
            || line.contains("洗練裂罅")
            || line.contains("重洗裂罅")
            || line.contains("你确定要循环")
            || line.contains("你確定要循環")
            || line.contains("/Lotus/Language/Mods/CycleRiven")
            || line.contains("/Lotus/Language/Menu/CycleRiven"))
}
impl Parser {
    fn push_mission_state(
        &mut self,
        out: &mut Vec<Event>,
        phase: &'static str,
        now: chrono::DateTime<chrono::Utc>,
    ) {
        let debounced = self.last_mission_phase.as_ref().is_some_and(|(prev, at)| {
            prev == phase && now.signed_duration_since(*at).num_milliseconds() < 3000
        });
        if debounced {
            return;
        }
        self.last_mission_phase = Some((phase.to_owned(), now));
        let (mission_tag, era) = if phase == "orbiter" {
            self.mission_tag = None;
            (None, None)
        } else {
            (self.mission_tag.clone(), self.era.clone())
        };
        out.push(Event::MissionState {
            phase: phase.to_owned(),
            mission_tag,
            era,
        });
    }
    fn line(&mut self, line: &str, offset: u64, now: chrono::DateTime<chrono::Utc>) -> Vec<Event> {
        let mut out = vec![];
        if let Some(updated_login) = parse_logged_in_name(line) {
            self.local_player_name = updated_login;
        }
        if let Some(local_name) = self.local_player_name.as_deref() {
            if let Some((kind, killer, weapon)) = parse_player_combat_defeat(line, local_name) {
                let debounced = self
                    .last_defeat_at
                    .is_some_and(|at| now.signed_duration_since(at).num_seconds() < 4);
                if !debounced {
                    self.last_defeat_at = Some(now);
                    out.push(Event::PlayerDefeat {
                        kind,
                        killer,
                        weapon,
                        failure_reason: None,
                    });
                }
            }
        }
        if let Some(reason) = parse_mission_failure_reason(line) {
            self.pending_failure_reason = Some(reason.to_owned());
        }
        if let Some(hunter) = parse_hunter_or_boss_spawn(line) {
            let debounced = self
                .last_hunter_spawn_at
                .is_some_and(|at| now.signed_duration_since(at).num_seconds() < 20);
            if !debounced {
                self.last_hunter_spawn_at = Some(now);
                out.push(Event::CombatTelemetry {
                    kind: "hunter_spawn".into(),
                    subject: Some(hunter.to_owned()),
                    detail: self.mission_tag.clone(),
                });
            }
        }
        if let Some((sq_kind, sq_subj, sq_detail)) =
            parse_squad_or_host_event(line, self.local_player_name.as_deref())
        {
            if sq_kind == "host_migration" {
                let debounced = self
                    .last_host_migration_at
                    .is_some_and(|at| now.signed_duration_since(at).num_seconds() < 8);
                if !debounced {
                    self.last_host_migration_at = Some(now);
                    out.push(Event::CombatTelemetry {
                        kind: sq_kind,
                        subject: sq_subj,
                        detail: sq_detail,
                    });
                }
            } else {
                out.push(Event::CombatTelemetry {
                    kind: sq_kind,
                    subject: sq_subj,
                    detail: sq_detail,
                });
            }
        }
        if line.contains("EndOfMatch.lua: Mission Failed")
            || line.contains("GiveMissionRewards. success=false")
        {
            let debounced = self
                .last_mission_failed_at
                .is_some_and(|at| now.signed_duration_since(at).num_seconds() < 15);
            if !debounced {
                self.last_mission_failed_at = Some(now);
                let reason = self
                    .pending_failure_reason
                    .take()
                    .or_else(|| parse_mission_failure_reason(line).map(str::to_owned));
                if let Some(ref r) = reason {
                    out.push(Event::CombatTelemetry {
                        kind: "mission_failure_reason".into(),
                        subject: Some(r.clone()),
                        detail: self.mission_tag.clone(),
                    });
                }
                out.push(Event::PlayerDefeat {
                    kind: PlayerDefeatKind::MissionFailed,
                    killer: None,
                    weapon: None,
                    failure_reason: reason,
                });
            }
        }
        if self
            .trade
            .as_ref()
            .is_some_and(|trade| now.signed_duration_since(trade.started_at).num_minutes() > 15)
        {
            self.trade = None;
        }
        if line.contains("activeMissionTag=") || line.contains("\"activeMissionTag\" : \"") {
            if let Some(tag) = parse_mission_tag(line) {
                self.mission_tag = Some(tag);
            }
            if is_lite_sortie_tag(line) {
                self.pending_is_lite_sortie = true;
                if let Some(stage) = self.pending_sortie_stage.take() {
                    self.pending_archon_stage = Some(stage);
                }
            }
            self.requiem = line
                .split("activeMissionTag=")
                .nth(1)
                .unwrap_or(line)
                .contains("VoidT5");
            self.era = [
                ("VoidT1", "Lith"),
                ("VoidT2", "Meso"),
                ("VoidT3", "Neo"),
                ("VoidT4", "Axi"),
                ("VoidT5", "Requiem"),
            ]
            .iter()
            .find(|(tag, _)| line.contains(tag))
            .map(|(_, era)| era.to_string());
            out.push(Event::MissionEra {
                era: self.era.clone(),
                requiem: self.requiem,
            });
        }
        if !line.contains("Chat [") {
            if line.contains("ThemedSquadOverlay.lua: Host loading")
                || line.contains("ThemedSquadOverlay.lua: Client loading")
            {
                if let Some(tag) = parse_mission_tag(line) {
                    self.mission_tag = Some(tag);
                }
                self.pending_sortie_stage = None;
                self.pending_archon_stage = None;
                self.pending_is_lite_sortie = is_lite_sortie_tag(line);
                self.pending_hard_daily = None;
                if line.contains("_HardDaily") {
                    let token = line
                        .split(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | ',' | '{' | '}' | '(' | ')'))
                        .find(|part| part.contains("_HardDaily"))
                        .map(|part| part.trim_matches(|c: char| !c.is_alphanumeric() && c != '_'))
                        .filter(|part| !part.is_empty() && part.len() <= 64);
                    self.pending_hard_daily = Some(token.unwrap_or("HardDaily").to_owned());
                }
                self.push_mission_state(&mut out, "loading", now);
            } else if line.contains("ThemedSquadOverlay.lua: Client loaded")
                || line.contains("Game [Info]: OnStateStarted, mission type=")
            {
                if line.contains("ThemedSquadOverlay.lua: Client loaded") {
                    if let Some(tag) = parse_mission_tag(line) {
                        self.mission_tag = Some(tag);
                    }
                    if is_lite_sortie_tag(line) {
                        self.pending_is_lite_sortie = true;
                        if let Some(stage) = self.pending_sortie_stage.take() {
                            self.pending_archon_stage = Some(stage);
                        }
                    }
                    if line.contains("_HardDaily") && self.pending_hard_daily.is_none() {
                        let token = line
                            .split(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | ',' | '{' | '}' | '(' | ')'))
                            .find(|part| part.contains("_HardDaily"))
                            .map(|part| part.trim_matches(|c: char| !c.is_alphanumeric() && c != '_'))
                            .filter(|part| !part.is_empty() && part.len() <= 64);
                        self.pending_hard_daily = Some(token.unwrap_or("HardDaily").to_owned());
                    }
                }
                self.push_mission_state(&mut out, "in_mission", now);
            } else if line.contains("EndOfMatch.lua: Mission Succeeded")
                || line.contains("EndOfMatch.lua: Mission Failed")
                || line.contains("GiveMissionRewards.")
                || line.contains("ExtractionTimer.lua: EOM: All players extracting")
            {
                if line.contains("EndOfMatch.lua: Mission Failed") {
                    self.pending_sortie_stage = None;
                    self.pending_archon_stage = None;
                    self.pending_is_lite_sortie = false;
                    self.pending_hard_daily = None;
                }
                self.push_mission_state(&mut out, "extraction", now);
            } else if is_orbiter_return_line(line) {
                self.pending_sortie_stage = None;
                self.pending_archon_stage = None;
                self.pending_is_lite_sortie = false;
                self.pending_hard_daily = None;
                self.last_relic = None;
                if self.era.take().is_some() || std::mem::take(&mut self.requiem) {
                    out.push(Event::MissionEra {
                        era: None,
                        requiem: false,
                    });
                }
                self.push_mission_state(&mut out, "orbiter", now);
            }
        }
        if !line.contains("Chat [") {
            if let Some(tag) = line.split("liteSortieTag=").nth(1) {
                self.pending_is_lite_sortie = true;
                self.pending_archon_stage = parse_sortie_stage_token(tag);
                self.pending_sortie_stage = None;
            } else if let Some(tag) = line.split("sortieTag=").nth(1) {
                let stage = parse_sortie_stage_token(tag);
                if self.pending_is_lite_sortie
                    || self.mission_tag.as_deref().is_some_and(is_lite_sortie_tag)
                {
                    self.pending_is_lite_sortie = true;
                    self.pending_archon_stage = stage;
                    self.pending_sortie_stage = None;
                } else {
                    self.pending_sortie_stage = stage;
                }
            }
            if let Some(tag) = line.split("periodicMissionTag=").nth(1) {
                let trimmed = tag.trim();
                if trimmed.starts_with("HardDaily") && trimmed.len() <= 32 {
                    self.pending_hard_daily = Some(trimmed.to_owned());
                } else if is_lite_sortie_tag(trimmed) && trimmed.len() <= 64 {
                    self.pending_is_lite_sortie = true;
                    if self.pending_archon_stage.is_none() {
                        self.pending_archon_stage = match trimmed.chars().last() {
                            Some('1') => Some(1),
                            Some('2') => Some(2),
                            Some('3') => Some(3),
                            _ => None,
                        };
                    }
                }
            }
            if line.contains("EndOfMatch.lua: Mission Succeeded")
                || line.contains("GiveMissionRewards. success=true")
            {
                if let Some(stage) = self.pending_archon_stage.take() {
                    self.pending_sortie_stage = None;
                    out.push(Event::ActivityCompleted {
                        kind: "archon".into(),
                        stage: Some(stage),
                        tag: None,
                    });
                } else if let Some(stage) = self.pending_sortie_stage.take() {
                    let kind = if self.pending_is_lite_sortie
                        || self.mission_tag.as_deref().is_some_and(is_lite_sortie_tag)
                    {
                        "archon"
                    } else {
                        "sortie"
                    };
                    out.push(Event::ActivityCompleted {
                        kind: kind.into(),
                        stage: Some(stage),
                        tag: None,
                    });
                }
                if let Some(tag) = self.pending_hard_daily.take() {
                    out.push(Event::ActivityCompleted {
                        kind: "hardDaily".into(),
                        stage: None,
                        tag: Some(tag),
                    });
                }
            }
        }
        let line_ts_ms = parse_ee_log_timestamp_ms(line);
        if line.contains("Got rewards") && !self.requiem {
            self.last_relic = Some((now, line_ts_ms));
            out.push(Event::Relic { offset });
        }
        if line.contains("ProjectionRewardChoice.lua: Reward choice force closed")
            || line.contains("ProjectionRewardChoice.lua: Relic reward screen shut down")
        {
            out.push(Event::RelicClosed);
        }
        if line.contains("UIConsoleTrigger::Open()") {
            self.last_console = Some((now, line_ts_ms));
        }
        if line.contains("ThemedProjectionManager.lua: LoadingCompleteEnd")
            && self.last_console.is_none_or(|(at, ts_ms)| {
                elapsed_event_ms(at, ts_ms, now, line_ts_ms) > 1000
            })
        {
            let after_reward = self.last_relic.is_some_and(|(at, ts_ms)| {
                elapsed_event_ms(at, ts_ms, now, line_ts_ms) < 23_000
            });
            self.recommendation = Some((now, line_ts_ms, after_reward));
            out.push(Event::Recommendation {
                offset,
                after_reward,
            });
        }
        if self.recommendation.is_some() && is_relic_selection_exit_line(line) {
            self.recommendation = None;
            out.push(Event::RecommendationClosed);
        } else if line.contains("InitMapping for all devices with bindings")
            && self
                .recommendation
                .is_some_and(|(started, started_ts_ms, after_reward)| {
                    elapsed_event_ms(started, started_ts_ms, now, line_ts_ms)
                        > if after_reward { 3500 } else { 500 }
                })
        {
            self.recommendation = None;
            out.push(Event::RecommendationClosed);
        }
        if let Some((player, raw_text, notify_world)) =
            parse_whisper_log_line(line, self.local_player_name.as_deref())
        {
            out.push(Event::Conversation {
                offset,
                player,
                raw_text,
                notify_world,
            });
        }
        let ok_cancel = line.contains("Dialog::CreateOkCancel(description=");
        let ok_dialog = ok_cancel || line.contains("Dialog::CreateOk(description=");
        let begins = ok_cancel && is_trade_confirm_start(line);
        if begins {
            let dialog_closed = strip_dialog_tail(line) != line;
            self.trade = Some(PendingTrade {
                offset,
                started_at: now,
                lines: vec![line.into()],
                dialog_closed,
            });
        } else if line.contains("The trade was successful!, ")
            || (ok_dialog
                && (line.contains("交易成功") || line.contains("/Lotus/Language/Menu/TradeSuccess")))
        {
            if let Some(trade) = self.trade.take() {
                out.push(Event::Trade {
                    offset: trade.offset,
                    lines: trade.lines,
                });
            }
        } else if is_trade_dialog_cancelled(line) {
            self.trade = None;
        } else if line.contains("Dialog.lua: Dialog::SendResult(4)") {
            if let Some(trade) = &mut self.trade {
                trade.dialog_closed = true;
            }
        } else if let Some(trade) = &mut self.trade {
            if !trade.dialog_closed {
                if trade.lines.len() < 100
                    && trade.lines.iter().map(String::len).sum::<usize>() + line.len() < 65536
                {
                    let closed_here = strip_dialog_tail(line) != line;
                    trade.lines.push(line.into());
                    if closed_here {
                        trade.dialog_closed = true;
                    }
                } else {
                    self.trade = None;
                }
            }
        }
        if line.contains(
            "ThemedDetailedPurchaseDialog.lua: PopulateInfo->/Lotus/StoreItems/Upgrades/Mods/Randomized/",
        ) {
            out.push(Event::RivenOpened {
                mode: RivenMode::Chat,
            });
        }
        if line.contains("OmegaRerollSelection.lua: Diorama setup") || is_riven_cycle_dialog(line) {
            self.riven_reroll = true;
            out.push(Event::RivenOpened {
                mode: RivenMode::Reroll,
            });
        } else if self.riven_reroll
            && (line.contains("ytes of recycled effects")
                || line.contains("NpcManager::ClearAgents() ReadyToCreateAgents = false"))
        {
            self.riven_reroll = false;
            out.push(Event::RivenClosed);
        }
        if let Some(value) = line
            .split("ThemedDetailedPurchaseDialog.lua: DBG: HudVis ")
            .nth(1)
            .and_then(|s| s.trim().parse::<i32>().ok())
        {
            if value < self.riven_hud {
                out.push(Event::RivenClosed);
            }
            self.riven_hud = value;
        }
        out
    }
}
fn clean(text: &str) -> String {
    let mut tags = false;
    text.chars()
        .filter(|c| {
            if *c == '<' {
                tags = true;
                return false;
            }
            if *c == '>' {
                tags = false;
                return false;
            }
            !tags && !('\u{e000}'..='\u{f8ff}').contains(c)
        })
        .collect::<String>()
        .trim()
        .to_owned()
}
fn lookup(catalog: &collection::Catalog) -> BTreeMap<String, BTreeSet<String>> {
    let tradables: BTreeMap<String, String> =
        serde_json::from_str(include_str!("../../public/inventory-tradables.json"))
            .unwrap_or_default();
    let mut names: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    let mut insert_name = |raw: &str, id: &str| {
        if raw.is_empty() || raw.contains('\u{fffd}') {
            return;
        }
        let cleaned = clean(raw).to_lowercase();
        if !cleaned.is_empty() {
            names.entry(cleaned).or_default().insert(id.to_owned());
        }
    };
    let mut parents_by_part: BTreeMap<&str, Vec<(&str, &str)>> = BTreeMap::new();
    for item in &catalog.items {
        if let Some(recipe) = &item.recipe {
            for part in &recipe.parts {
                parents_by_part
                    .entry(part.item_id.as_str())
                    .or_default()
                    .push((item.name.as_str(), item.zh.as_str()));
            }
        }
    }
    for i in &catalog.items {
        if !tradables.contains_key(&i.id) {
            continue;
        }
        insert_name(&i.name, &i.id);
        insert_name(&i.zh, &i.id);
        if let Some(parents) = parents_by_part.get(i.id.as_str()) {
            if parents.len() == 1 {
                let (parent_en, parent_zh) = parents[0];
                let part_en = i.name.trim();
                let part_zh = if !i.zh.trim().is_empty() {
                    i.zh.trim()
                } else if part_en.eq_ignore_ascii_case("blueprint") {
                    "蓝图"
                } else {
                    ""
                };
                if !parent_en.is_empty()
                    && !part_en.is_empty()
                    && !part_en.to_lowercase().contains(&parent_en.to_lowercase())
                {
                    insert_name(&format!("{parent_en} {part_en}"), &i.id);
                }
                let zh_parent = if !parent_zh.trim().is_empty() {
                    parent_zh.trim()
                } else {
                    parent_en.trim()
                };
                if !zh_parent.is_empty()
                    && !part_zh.is_empty()
                    && !part_zh.to_lowercase().contains(&zh_parent.to_lowercase())
                {
                    insert_name(&format!("{zh_parent} {part_zh}"), &i.id);
                }
                if !parent_en.is_empty()
                    && !part_zh.is_empty()
                    && !part_zh.to_lowercase().contains(&parent_en.to_lowercase())
                {
                    insert_name(&format!("{parent_en} {part_zh}"), &i.id);
                }
            }
        }
    }
    names
}
fn trim_header_sep(text: &str) -> &str {
    text.trim().trim_start_matches([':', '：']).trim()
}
fn strip_dialog_tail(line: &str) -> &str {
    if let Some((head, _)) = line.split_once(", title= leftItem=/") {
        return head;
    }
    if let Some((head, tail)) = line.split_once(", title=") {
        if tail.contains("leftItem=") || tail.contains("rightItem=") {
            return head;
        }
    }
    line
}
fn clean_partner(raw: &str) -> String {
    clean(raw)
        .trim_matches(|c: char| matches!(c, ':' | '：' | ',' | '，' | '。'))
        .trim()
        .to_owned()
}
fn strip_trade_offer_header(line: &str) -> Option<&str> {
    if let Some((_, rest)) =
        line.split_once("Are you sure you want to accept this trade? You are offering")
    {
        return Some(trim_header_sep(rest));
    }
    const ZH_STARTS: &[&str] = &[
        "确定接受这项交易",
        "確定接受這項交易",
        "你确定要接受",
        "你確定要接受",
        "您确定要接受",
        "您確定要接受",
        "是否接受此次交易",
        "是否接受这项交易",
        "是否接受這項交易",
    ];
    let marker = ZH_STARTS.iter().copied().find(|m| line.contains(m))?;
    const OFFER_PHRASES: &[&str] = &[
        "你提供的道具是",
        "你提供的物品是",
        "您提供的道具是",
        "您提供的物品是",
        "你将提供以下物品",
        "你將提供以下物品",
        "你将提供如下物品",
        "你將提供如下物品",
        "你将提供",
        "你將提供",
        "将提供以下物品",
        "將提供以下物品",
        "将提供",
        "將提供",
        "你提供的道具",
        "你提供的物品",
    ];
    for phrase in OFFER_PHRASES {
        if let Some((_, rest)) = line.split_once(phrase) {
            return Some(trim_header_sep(rest));
        }
    }
    if let Some((_, rest)) = line.split_once('？').or_else(|| line.split_once('?')) {
        return Some(trim_header_sep(rest));
    }
    line.split_once(marker).map(|(_, rest)| trim_header_sep(rest))
}
enum ReceiveHeader<'a> {
    Matched { partner: String, rest: &'a str },
    Malformed,
    None,
}
fn parse_trade_receive_header(line: &str) -> ReceiveHeader<'_> {
    if let Some((_, rest)) = line.split_once("and will receive from ") {
        if let Some((name, tail)) = rest
            .split_once(" the following:")
            .or_else(|| rest.split_once(" the following"))
        {
            return ReceiveHeader::Matched {
                partner: clean_partner(name),
                rest: trim_header_sep(tail),
            };
        }
        return ReceiveHeader::Malformed;
    }
    const ZH_PREFIXES: &[&str] = &[
        "而你将会从",
        "而你將會從",
        "而你将从",
        "而你將從",
        "你将会从",
        "你將會從",
        "你将从",
        "你將從",
        "并且将从",
        "並且將從",
        "并将从",
        "並將從",
        "并且从",
        "並且從",
        "并从",
        "並從",
    ];
    const ZH_SUFFIXES: &[&str] = &[
        "处收到以下物品",
        "處收到以下物品",
        "处获得以下物品",
        "處獲得以下物品",
        "处收到如下物品",
        "處收到如下物品",
        "收到以下物品",
        "獲得以下物品",
        "获得以下物品",
        "收到如下物品",
        "处收到",
        "處收到",
        "处获得",
        "處獲得",
        "收到",
        "获得",
        "獲得",
    ];
    for prefix in ZH_PREFIXES {
        if let Some((_, after_prefix)) = line.split_once(prefix) {
            for suffix in ZH_SUFFIXES {
                if let Some((raw_partner, tail)) = after_prefix.split_once(suffix) {
                    return ReceiveHeader::Matched {
                        partner: clean_partner(raw_partner),
                        rest: trim_header_sep(tail),
                    };
                }
            }
            return ReceiveHeader::Malformed;
        }
    }
    ReceiveHeader::None
}
fn split_quantity(value: &str) -> Option<(&str, &str)> {
    value
        .rsplit_once(" x ")
        .or_else(|| value.rsplit_once(" × "))
}
fn parse_trade(
    id: String,
    scope: String,
    lines: &[String],
    catalog: &collection::Catalog,
    at: String,
) -> Finished {
    let names = lookup(catalog);
    let mut tx = vec![];
    let mut rx = vec![];
    let mut receive = false;
    let mut partner = String::new();
    let mut complete = true;
    let mut opened = false;
    for text in lines
        .iter()
        .flat_map(|s| s.split("\\n").flat_map(|s| s.split('\n')))
    {
        let trimmed = text.trim();
        let stripped = strip_dialog_tail(trimmed);
        let reached_dialog_tail = stripped != trimmed;
        let mut line = stripped;
        'line: {
            if let Some((_, rest)) = line.split_once("description=") {
                line = rest.trim();
            }
            if let Some(rest) = strip_trade_offer_header(line) {
                opened = true;
                line = rest;
            }
            if !opened {
                break 'line;
            }
            match parse_trade_receive_header(line) {
                ReceiveHeader::Matched {
                    partner: parsed_partner,
                    rest,
                } => {
                    partner = parsed_partner;
                    receive = true;
                    line = rest;
                }
                ReceiveHeader::Malformed => {
                    complete = false;
                    break 'line;
                }
                ReceiveHeader::None => {}
            }
            let value = clean(line);
            if value.is_empty()
                || matches!(
                    value.as_str(),
                    ":" | "：" | "以下物品" | "以下物品：" | "以下物品:"
                )
            {
                break 'line;
            }
            if value.contains("Dialog.lua:")
                || value.contains("Sys [")
                || value.contains(" [Info]: ")
                || value.contains(" [Warning]: ")
            {
                break 'line;
            }
            let (name, quantity) = if let Some((name, count)) = split_quantity(&value) {
                match count.trim().parse::<u64>() {
                    Ok(n) if (1..=1_000_000_000).contains(&n) => (name.trim().to_owned(), n),
                    _ => {
                        complete = false;
                        break 'line;
                    }
                }
            } else {
                (value, 1)
            };
            let item = if matches!(name.to_lowercase().as_str(), "platinum" | "白金") {
                Some("/AF_Special/Platinum".into())
            } else {
                names
                    .get(&name.to_lowercase())
                    .filter(|ids| ids.len() == 1)
                    .and_then(|ids| ids.first().cloned())
            };
            if item.is_none() {
                complete = false;
            }
            let rank_known = item.as_ref().is_some_and(|id| {
                !catalog
                    .items
                    .iter()
                    .any(|i| i.id == *id && matches!(i.category.as_str(), "mod" | "arcane"))
            });
            let part = Part {
                item_id: item,
                quantity,
                raw_display_name: name,
                rank: None,
                rank_known,
            };
            if receive {
                rx.push(part);
            } else {
                tx.push(part);
            }
        }
        if opened && reached_dialog_tail {
            break;
        }
    }
    if partner.is_empty()
        || partner.chars().count() > 64
        || !receive
        || tx.is_empty()
        || rx.is_empty()
    {
        complete = false;
    }
    // Multiple identical slots are one ledger item; preserve uncertain ranks separately in the event.
    for parts in [&mut tx, &mut rx] {
        let mut merged: Vec<Part> = vec![];
        for part in std::mem::take(parts) {
            if let Some(existing) = merged.iter_mut().find(|p| {
                p.item_id.is_some()
                    && p.item_id == part.item_id
                    && p.rank == part.rank
                    && p.rank_known == part.rank_known
            }) {
                if let Some(total) = existing
                    .quantity
                    .checked_add(part.quantity)
                    .filter(|n| *n <= 1_000_000_000)
                {
                    existing.quantity = total;
                } else {
                    complete = false;
                }
            } else {
                merged.push(part);
            }
        }
        *parts = merged;
    }
    let platinum = |parts: &[Part]| {
        parts
            .iter()
            .filter(|p| p.item_id.as_deref() == Some("/AF_Special/Platinum"))
            .try_fold(0u64, |n, p| n.checked_add(p.quantity))
    };
    let (sent_plat, received_plat) = (platinum(&tx), platinum(&rx));
    let noncash = |p: &Part| p.item_id.as_deref() != Some("/AF_Special/Platinum");
    let kind = if tx.iter().any(noncash)
        && rx.iter().all(|p| !noncash(p))
        && sent_plat == Some(0)
        && received_plat.is_some_and(|n| n > 0)
    {
        "sale"
    } else if rx.iter().any(noncash)
        && tx.iter().all(|p| !noncash(p))
        && received_plat == Some(0)
        && sent_plat.is_some_and(|n| n > 0)
    {
        "purchase"
    } else {
        "exchange"
    };
    let value = if complete {
        match kind {
            "sale" => received_plat,
            "purchase" => sent_plat,
            _ => None,
        }
    } else {
        None
    };
    Finished {
        id,
        account_scope: scope,
        captured_at: at,
        partner,
        sent: tx,
        received: rx,
        kind: kind.into(),
        complete,
        platinum: value,
    }
}
pub fn matches_manual(exchange: &Exchange, trade: &crate::domain::Trade) -> bool {
    if trade.category != "chat-confirmed"
        || trade.partner.is_empty()
        || !exchange.partner.eq_ignore_ascii_case(&trade.partner)
        || exchange.kind != trade.side
    {
        return false;
    }
    let (Ok(event_at), Ok(quote_at)) = (
        chrono::DateTime::parse_from_rfc3339(&exchange.ts),
        chrono::DateTime::parse_from_rfc3339(&trade.ts),
    ) else {
        return false;
    };
    let elapsed = event_at.signed_duration_since(quote_at).num_seconds();
    if !(0..=900).contains(&elapsed) {
        return false;
    }
    let (items, cash) = if exchange.kind == "sale" {
        (&exchange.sent, &exchange.received)
    } else if exchange.kind == "purchase" {
        (&exchange.received, &exchange.sent)
    } else {
        return false;
    };
    items.len() == 1
        && items[0].item_id == trade.item_id
        && items[0].quantity == trade.quantity as u64
        && cash.len() == 1
        && cash[0].item_id == "/AF_Special/Platinum"
        && cash[0].quantity == trade.platinum
}
pub(crate) fn initialize(db: &rusqlite::Connection) -> Result<(), String> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS confirmed_game_events(scope TEXT NOT NULL,id TEXT NOT NULL,kind TEXT NOT NULL,payload TEXT NOT NULL,captured_at TEXT NOT NULL,PRIMARY KEY(scope,id));").map_err(|e|e.to_string())
}
fn record(
    db: &crate::store::Store,
    scope: &str,
    id: &str,
    kind: &str,
    payload: &Value,
    at: &str,
) -> Result<bool, String> {
    db.require_expected_scope(Some(scope))?;
    initialize(&db.db)?;
    let tx = db.db.unchecked_transaction().map_err(|e| e.to_string())?;
    let added = tx
        .execute(
            "INSERT OR IGNORE INTO confirmed_game_events VALUES(?1,?2,?3,?4,?5)",
            rusqlite::params![scope, id, kind, payload.to_string(), at],
        )
        .map_err(|e| e.to_string())?;
    if added == 0 {
        return Ok(false);
    }
    if crate::app_preferences::read(&tx)?.record_stats {
        let mut data = db.load()?;
        let ts = chrono::DateTime::parse_from_rfc3339(at)
            .map_err(|_| crate::i18n_error::code("GAME_EVENT_TIME_INVALID"))?
            .with_timezone(&chrono::Utc)
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let field = if kind == "relic" {
            "relicOpened"
        } else {
            "trades"
        };
        if let Some(row) = data
            .general_data_points
            .iter_mut()
            .find(|row| row.get("ts").and_then(Value::as_str) == Some(ts.as_str()))
        {
            let count = row
                .get(field)
                .and_then(Value::as_u64)
                .unwrap_or(0)
                .checked_add(1)
                .ok_or_else(|| crate::i18n_error::code("GAME_EVENT_COUNT_OVERFLOW"))?;
            row.insert(field.into(), json!(count));
        } else {
            let row = BTreeMap::from([("ts".into(), json!(ts)), (field.into(), json!(1))]);
            data.general_data_points.push(row);
        }
        if kind == "trade" {
            let finished: Finished =
                serde_json::from_value(payload.clone()).map_err(|e| e.to_string())?;
            if finished.complete
                && !data.exchanges.iter().any(|e| e.id == finished.id)
                && !data.trades.iter().any(|e| e.id == finished.id)
            {
                let part = |p: Part| ExchangeItem {
                    item_id: p.item_id.unwrap_or_default(),
                    quantity: p.quantity,
                };
                let sent_items: Vec<ExchangeItem> = finished.sent.into_iter().map(part).collect();
                let received_items: Vec<ExchangeItem> =
                    finished.received.into_iter().map(part).collect();
                let is_currency = |id: &str| {
                    id == "/AF_Special/Platinum" || id.starts_with("/AF_Special/Credits")
                };
                let reference_item = match finished.kind.as_str() {
                    "sale" => {
                        let non_currency_sent: Vec<_> =
                            sent_items.iter().filter(|i| !is_currency(&i.item_id)).collect();
                        let non_currency_rx = received_items
                            .iter()
                            .filter(|i| !is_currency(&i.item_id))
                            .count();
                        if non_currency_sent.len() == 1 && non_currency_rx == 0 {
                            Some(non_currency_sent[0].clone())
                        } else {
                            None
                        }
                    }
                    "purchase" => {
                        let non_currency_rx: Vec<_> = received_items
                            .iter()
                            .filter(|i| !is_currency(&i.item_id))
                            .collect();
                        let non_currency_sent =
                            sent_items.iter().filter(|i| !is_currency(&i.item_id)).count();
                        if non_currency_rx.len() == 1 && non_currency_sent == 0 {
                            Some(non_currency_rx[0].clone())
                        } else {
                            None
                        }
                    }
                    _ => None,
                };
                let exchange = Exchange {
                    id: finished.id,
                    ts: finished.captured_at,
                    partner: finished.partner,
                    kind: finished.kind,
                    sent: sent_items,
                    received: received_items,
                    reference_item,
                };
                let matches: Vec<_> = data
                    .trades
                    .iter()
                    .enumerate()
                    .filter(|(_, t)| matches_manual(&exchange, t))
                    .map(|(i, _)| i)
                    .collect();
                if matches.len() == 1 {
                    data.trades.remove(matches[0]);
                }
                data.exchanges.push(exchange);
            }
        }
        // Persist through the same open transaction, keeping relational indexes in sync.
        let data = crate::domain::parse(&serde_json::to_string(&data).map_err(|e| e.to_string())?)?;
        crate::store::write_data(&tx, scope, &data)?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(true)
}
fn recommendation_payload(
    scope: &str,
    stamp: u128,
    offset: u64,
    era: Option<&str>,
    at: chrono::DateTime<chrono::Utc>,
) -> Value {
    json!({
        "accountScope": scope,
        "capturedAt": at.to_rfc3339(),
        "era": era,
        "selectionSession": format!("log-{stamp}-{offset}"),
        "eraEvidence": "game-log",
    })
}

fn mission_state_payload(
    scope: &str,
    phase: &str,
    mission_tag: Option<&str>,
    era: Option<&str>,
    at: chrono::DateTime<chrono::Utc>,
) -> Value {
    json!({
        "accountScope": scope,
        "phase": phase,
        "missionTag": mission_tag,
        "era": era,
        "capturedAt": at.to_rfc3339(),
    })
}

fn whisper_payload(
    id: &str,
    scope: &str,
    player: &str,
    raw_text: Option<&str>,
    at: chrono::DateTime<chrono::Utc>,
) -> Value {
    let mut payload = json!({
        "id": id,
        "accountScope": scope,
        "player": player,
        "capturedAt": at.to_rfc3339(),
    });
    if let Some(clean_text) = raw_text.and_then(sanitize_whisper_raw_text) {
        if let Some(obj) = payload.as_object_mut() {
            obj.insert("rawText".into(), Value::String(clean_text));
        }
    }
    payload
}

fn should_show_recommendation_overlay(era: Option<&str>, after_reward: bool) -> bool {
    after_reward && matches!(era, Some("Lith" | "Meso" | "Neo" | "Axi"))
}

fn dispatch_events(
    app: &tauri::AppHandle,
    scope: &str,
    stamp: u128,
    era: Option<&str>,
    catalog: &collection::Catalog,
    events: Vec<Event>,
    at: chrono::DateTime<chrono::Utc>,
) {
    let state = app.state::<AppState>();
    let collector = app.try_state::<crate::collector::Collector>();
    for event in events {
        match event {
            Event::Relic { offset: position } => {
                if let Some(collector) = &collector {
                    collector.send_control(json!({"type": "reward-open", "era": era}));
                }
                let id = format!(
                    "game-{:x}",
                    Sha256::digest(format!("{scope}:{stamp}:{position}:relic").as_bytes())
                );
                if let Ok(db) = state.0.lock() {
                    if record(
                        &db,
                        scope,
                        &id,
                        "relic",
                        &json!({"id": id, "accountScope": scope}),
                        &at.to_rfc3339(),
                    )
                    .unwrap_or(false)
                    {
                        let _ = app.emit("ledger-updated", ());
                    }
                }
            }
            Event::RelicClosed => {
                if let Some(collector) = &collector {
                    collector.send_control(json!({"type": "reward-close"}));
                }
                if let Some(overlays) = app.try_state::<Arc<crate::overlays::Service>>() {
                    overlays.dismiss(app, "relic-rewards");
                }
            }
            Event::MissionEra {
                era: mission_era,
                requiem,
            } => {
                if let Some(collector) = &collector {
                    collector.send_control(json!({
                        "type": "mission-era",
                        "era": mission_era,
                        "requiem": requiem,
                    }));
                }
            }
            Event::Trade {
                offset: position,
                lines,
            } => {
                let id = format!(
                    "game-{:x}",
                    Sha256::digest(format!("{scope}:{stamp}:{position}:trade").as_bytes())
                );
                let finished = parse_trade(
                    id.clone(),
                    scope.to_owned(),
                    &lines,
                    catalog,
                    at.to_rfc3339(),
                );
                let payload = serde_json::to_value(&finished).unwrap_or(Value::Null);
                let accepted = state
                    .0
                    .lock()
                    .ok()
                    .and_then(|db| {
                        record(&db, scope, &id, "trade", &payload, &at.to_rfc3339()).ok()
                    })
                    .unwrap_or(false);
                if accepted {
                    let _ = app.emit("ledger-updated", ());
                    let _ = app.emit("game-trade-finished", &finished);
                    if let Some(overlays) = app.try_state::<Arc<crate::overlays::Service>>() {
                        let _ = overlays.show(app, "trade-finished", payload.clone(), false);
                    }
                }
            }
            Event::Recommendation {
                offset,
                after_reward,
            } => {
                let effective_era = if after_reward { era } else { None };
                if let Some(collector) = &collector {
                    collector.send_control(json!({
                        "type": "selection-open",
                        "era": effective_era,
                        "afterReward": after_reward,
                    }));
                }
                let payload = recommendation_payload(scope, stamp, offset, effective_era, at);
                let _ = app.emit("game-relic-selection", &payload);
                if should_show_recommendation_overlay(effective_era, after_reward) {
                    if let Some(overlays) = app.try_state::<Arc<crate::overlays::Service>>() {
                        let _ = overlays.show(app, "relic-recommendations", payload, false);
                    }
                }
            }
            Event::RecommendationClosed => {
                if let Some(collector) = &collector {
                    collector.send_control(json!({"type": "selection-close"}));
                }
                if let Some(overlays) = app.try_state::<Arc<crate::overlays::Service>>() {
                    overlays.close_relic_selection(app);
                }
            }
            Event::Conversation {
                offset: position,
                player,
                raw_text,
                notify_world,
            } => {
                let id = format!(
                    "conversation-{:x}",
                    Sha256::digest(format!("{scope}:{stamp}:{position}:conversation").as_bytes())
                );
                if let Some(safe_player) = sanitize_whisper_player(&player) {
                    remember_recent_whisper_partner(scope, &safe_player);
                    let _ = app.emit(
                        "game-whisper-received",
                        whisper_payload(&id, scope, &safe_player, raw_text.as_deref(), at),
                    );
                    if let Some(text) = raw_text.as_deref() {
                        if let Some((intent, item_name, platinum, quantity)) =
                            parse_wm_trade_inquiry(text)
                        {
                            notify_trade_whisper(
                                app,
                                scope,
                                &id,
                                Some(&safe_player),
                                &intent,
                                &item_name,
                                platinum,
                                quantity,
                                "game-log",
                                Some(&at.to_rfc3339()),
                            );
                        }
                    }
                }
                if notify_world {
                    if let Some(world) = app.try_state::<Arc<crate::world::WorldService>>() {
                        let _ = world.publish_conversation(app, id, scope, &player);
                    }
                }
            }
            Event::RivenOpened { mode } => {
                if let Some(collector) = &collector {
                    collector.send_control(json!({
                        "type": "riven-open",
                        "mode": mode.as_str(),
                    }));
                }
                let _ = app.emit(
                    "game-riven-opened",
                    json!({
                        "accountScope": scope,
                        "capturedAt": at.to_rfc3339(),
                        "mode": mode.as_str(),
                    }),
                );
            }
            Event::RivenClosed => {
                if let Some(collector) = &collector {
                    collector.send_control(json!({"type": "riven-close"}));
                }
                let _ = app.emit("game-riven-closed", ());
                if let Some(overlays) = app.try_state::<Arc<crate::overlays::Service>>() {
                    overlays.dismiss(app, "riven-chat");
                    overlays.dismiss(app, "riven-reroll");
                }
            }
            Event::ActivityCompleted { kind, stage, tag } => {
                let _ = app.emit(
                    "game-activity-completed",
                    json!({
                        "accountScope": scope,
                        "capturedAt": at.to_rfc3339(),
                        "kind": kind,
                        "stage": stage,
                        "tag": tag,
                    }),
                );
            }
            Event::PlayerDefeat {
                kind,
                killer,
                weapon,
                failure_reason,
            } => {
                let _ = app.emit(
                    "game-player-defeat",
                    json!({
                        "accountScope": scope,
                        "capturedAt": at.to_rfc3339(),
                        "kind": kind.as_str(),
                        "killer": killer,
                        "weapon": weapon,
                        "failureReason": failure_reason,
                    }),
                );
            }
            Event::MissionState {
                phase,
                mission_tag,
                era,
            } => {
                crate::ordis_subtitle_observer::update_mission_phase(app, &phase);
                let _ = app.emit(
                    "game-mission-state",
                    mission_state_payload(
                        scope,
                        &phase,
                        mission_tag.as_deref(),
                        era.as_deref(),
                        at,
                    ),
                );
            }
            Event::CombatTelemetry {
                kind,
                subject,
                detail,
            } => {
                let _ = app.emit(
                    "game-combat-telemetry",
                    json!({
                        "accountScope": scope,
                        "capturedAt": at.to_rfc3339(),
                        "kind": kind,
                        "subject": subject,
                        "detail": detail,
                    }),
                );
            }
        }
    }
}

fn feed_live_lines(
    parser: &mut Parser,
    dedup: &mut dbwin_log::LineDeduplicator,
    lines: &[dbwin_log::LiveLine],
    at: chrono::DateTime<chrono::Utc>,
) -> Vec<Event> {
    let mut out = Vec::new();
    for entry in lines {
        if dedup.consume_live_echo(&entry.text) {
            continue;
        }
        dedup.record_live(&entry.text);
        out.extend(parser.line(&entry.text, dbwin_log::live_event_offset(entry.seq), at));
    }
    out
}

fn feed_disk_line(
    parser: &mut Parser,
    dedup: &mut dbwin_log::LineDeduplicator,
    line: &str,
    line_offset: u64,
    at: chrono::DateTime<chrono::Utc>,
) -> Vec<Event> {
    if dedup.consume_disk_echo(line) {
        return Vec::new();
    }
    dedup.record_disk_fed(line);
    parser.line(line, line_offset, at)
}

#[derive(Clone)]
pub struct Watcher(Arc<AtomicBool>);
impl Watcher {
    pub fn new() -> Self {
        Self(Arc::new(AtomicBool::new(false)))
    }
    pub fn stop(&self) {
        self.0.store(true, Ordering::SeqCst);
    }
    pub fn start(&self, app: tauri::AppHandle) {
        let stopped = self.0.clone();
        std::thread::spawn(move || {
            let Some(path) = std::env::var_os("LOCALAPPDATA")
                .map(|p| std::path::PathBuf::from(p).join("Warframe/EE.log"))
            else {
                return;
            };
            let Ok(catalog) = collection::catalog() else {
                return;
            };
            let mut live = dbwin_log::subscribe();
            let mut dedup = dbwin_log::LineDeduplicator::new(4096);
            let mut binding = None;
            let mut creation = None;
            let mut offset = 0u64;
            let mut pending = vec![];
            let mut discard = false;
            let mut line_offset = 0;
            let mut parser = Parser::default();
            let mut initialized = false;
            let mut last_pid = None;
            let mut last_disk_poll: Option<Instant> = None;
            let mut disk_has_more = false;
            while !stopped.load(Ordering::SeqCst) {
                let wait = if disk_has_more {
                    Duration::from_millis(10)
                } else if live.is_active() {
                    Duration::from_millis(250)
                } else {
                    Duration::from_millis(500)
                };
                live.wait_timeout(wait);
                if stopped.load(Ordering::SeqCst) {
                    break;
                }
                let current = app
                    .state::<crate::collector::Collector>()
                    .arbitration_binding();
                let batch = live.poll();
                let pid_changed = batch.warframe_pid != last_pid;
                last_pid = batch.warframe_pid;
                let check_disk = !initialized
                    || current != binding
                    || !batch.active
                    || batch.dropped > 0
                    || disk_has_more
                    || pid_changed
                    || last_disk_poll.is_none_or(|t| t.elapsed() >= Duration::from_millis(500));
                if check_disk {
                    let Ok(mut file) = std::fs::File::open(&path) else {
                        last_disk_poll = Some(Instant::now());
                        continue;
                    };
                    let Ok(meta) = file.metadata() else {
                        last_disk_poll = Some(Instant::now());
                        continue;
                    };
                    let changed = !initialized
                        || current != binding
                        || creation != meta.created().ok()
                        || meta.len() < offset;
                    if changed {
                        initialized = true;
                        binding = current;
                        creation = meta.created().ok();
                        offset = meta.len();
                        line_offset = offset;
                        pending.clear();
                        discard = false;
                        disk_has_more = false;
                        parser = Parser::default();
                        parser.local_player_name =
                            crate::player_identity::read(&path).map(|id| id.name);
                        dedup.clear();
                        live.skip_to_latest();
                        last_disk_poll = Some(Instant::now());
                        continue;
                    }
                    let Some((scope, _)) = &binding else {
                        offset = meta.len();
                        pending.clear();
                        dedup.clear();
                        disk_has_more = false;
                        live.skip_to_latest();
                        last_disk_poll = Some(Instant::now());
                        continue;
                    };
                    let stamp = creation
                        .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
                        .map_or(0, |d| d.as_nanos());
                    dedup.clear_disk_fed();
                    const CHUNK_BYTES: u64 = 262_144;
                    const MAX_TICK_CATCHUP_BYTES: u64 = 16 * 1024 * 1024;
                    let mut total_read = 0u64;
                    let file_len = meta.len();
                    if file.seek(SeekFrom::Start(offset)).is_ok() {
                        while offset < file_len && total_read < MAX_TICK_CATCHUP_BYTES {
                            let to_read = CHUNK_BYTES.min(MAX_TICK_CATCHUP_BYTES - total_read);
                            let mut bytes = Vec::new();
                            if (&file).take(to_read).read_to_end(&mut bytes).is_err()
                                || bytes.is_empty()
                            {
                                break;
                            }
                            total_read += bytes.len() as u64;
                            for byte in bytes {
                                offset += 1;
                                if byte != b'\n' {
                                    if !discard {
                                        if pending.len() < 65536 {
                                            pending.push(byte);
                                        } else {
                                            pending.clear();
                                            parser.trade = None;
                                            discard = true;
                                        }
                                    }
                                    continue;
                                }
                                if discard {
                                    discard = false;
                                    pending.clear();
                                    line_offset = offset;
                                    continue;
                                }
                                let line = String::from_utf8_lossy(&pending).into_owned();
                                pending.clear();
                                crate::ordis_subtitle_observer::notify_transmission_hint(&app, &line);
                                let at = chrono::Utc::now();
                                let events =
                                    feed_disk_line(&mut parser, &mut dedup, &line, line_offset, at);
                                if !events.is_empty() {
                                    dispatch_events(
                                        &app,
                                        scope,
                                        stamp,
                                        parser.era.as_deref(),
                                        &catalog,
                                        events,
                                        at,
                                    );
                                }
                                line_offset = offset;
                            }
                        }
                    }
                    let caught_up = offset >= file_len;
                    disk_has_more = !caught_up;
                    if caught_up && !batch.lines.is_empty() {
                        for entry in &batch.lines {
                            crate::ordis_subtitle_observer::notify_transmission_hint(&app, &entry.text);
                        }
                        let at = chrono::Utc::now();
                        let events = feed_live_lines(&mut parser, &mut dedup, &batch.lines, at);
                        if !events.is_empty() {
                            dispatch_events(
                                &app,
                                scope,
                                stamp,
                                parser.era.as_deref(),
                                &catalog,
                                events,
                                at,
                            );
                        }
                    }
                    dedup.clear_disk_fed();
                    last_disk_poll = Some(Instant::now());
                } else if let Some((scope, _)) = &binding {
                    if !batch.lines.is_empty() {
                        for entry in &batch.lines {
                            crate::ordis_subtitle_observer::notify_transmission_hint(&app, &entry.text);
                        }
                        let stamp = creation
                            .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
                            .map_or(0, |d| d.as_nanos());
                        let at = chrono::Utc::now();
                        let events = feed_live_lines(&mut parser, &mut dedup, &batch.lines, at);
                        if !events.is_empty() {
                            dispatch_events(
                                &app,
                                scope,
                                stamp,
                                parser.era.as_deref(),
                                &catalog,
                                events,
                                at,
                            );
                        }
                    }
                }
            }
        });
    }
}
fn whisper_partner_cache() -> &'static Mutex<BTreeMap<String, (String, Instant)>> {
    static CACHE: OnceLock<Mutex<BTreeMap<String, (String, Instant)>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(BTreeMap::new()))
}

fn trade_whisper_dedupe_cache() -> &'static Mutex<BTreeMap<String, Vec<(Option<String>, Instant)>>> {
    static CACHE: OnceLock<Mutex<BTreeMap<String, Vec<(Option<String>, Instant)>>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(BTreeMap::new()))
}

fn should_dedupe_trade_whisper(
    cache: &mut BTreeMap<String, Vec<(Option<String>, Instant)>>,
    dedupe_key: String,
    partner: Option<&str>,
    now: Instant,
) -> bool {
    for entries in cache.values_mut() {
        entries.retain(|(_, ts)| now.saturating_duration_since(*ts) <= Duration::from_secs(45));
    }
    cache.retain(|_, entries| !entries.is_empty());
    let clean = partner
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_lowercase);
    let entries = cache.entry(dedupe_key).or_default();
    match clean {
        None => {
            if !entries.is_empty() {
                return true;
            }
            entries.push((None, now));
            false
        }
        Some(player) => {
            if entries
                .iter()
                .any(|(existing, _)| existing.as_deref() == Some(player.as_str()))
            {
                return true;
            }
            if let Some(slot) = entries.iter_mut().find(|(existing, _)| existing.is_none()) {
                slot.0 = Some(player);
                return true;
            }
            entries.push((Some(player), now));
            false
        }
    }
}

fn remember_recent_whisper_partner(scope: &str, player: &str) {
    if scope.is_empty() || player.is_empty() {
        return;
    }
    if let Ok(mut cache) = whisper_partner_cache().lock() {
        cache.insert(scope.to_owned(), (player.to_owned(), Instant::now()));
        if cache.len() > 16 {
            cache.retain(|_, (_, ts)| ts.elapsed() <= Duration::from_secs(60));
        }
    }
}

fn recent_whisper_partner(scope: &str) -> Option<String> {
    let cache = whisper_partner_cache().lock().ok()?;
    let (player, ts) = cache.get(scope)?;
    (ts.elapsed() <= Duration::from_secs(45)).then(|| player.clone())
}

fn extract_delimited_item(text: &str) -> Option<(&str, &str, &str)> {
    for (open, close) in [('"', '"'), ('“', '”'), ('[', ']'), ('【', '】')] {
        if let Some(start) = text.find(open) {
            let before = &text[..start];
            let rest = &text[start + open.len_utf8()..];
            if let Some(end) = rest.find(close) {
                let item = rest[..end].trim();
                if !item.is_empty() && item.chars().count() <= 120 {
                    return Some((before, item, &rest[end + close.len_utf8()..]));
                }
            }
        }
    }
    None
}

fn parse_first_u64_before_unit(text: &str, units: &[&str]) -> Option<u64> {
    let lower = text.to_ascii_lowercase();
    for unit in units {
        let ascii_word = unit.bytes().all(|b| b.is_ascii_alphabetic());
        for (pos, _) in lower.match_indices(unit) {
            if ascii_word {
                if let Some(next_ch) = lower[pos + unit.len()..].chars().next() {
                    if next_ch.is_ascii_alphabetic() {
                        continue;
                    }
                }
            }
            let before = lower[..pos].trim_end();
            let digits: String = before
                .chars()
                .rev()
                .take_while(|c| c.is_ascii_digit())
                .collect::<String>()
                .chars()
                .rev()
                .collect();
            if digits.is_empty() {
                continue;
            }
            let prefix_before_digits = &before[..before.len() - digits.len()];
            if let Some(prev_ch) = prefix_before_digits.chars().next_back() {
                if prev_ch.is_ascii_alphabetic() {
                    continue;
                }
            }
            if let Ok(val) = digits.parse::<u64>() {
                if val > 0 && val <= 1_000_000_000 {
                    return Some(val);
                }
            }
        }
    }
    None
}

fn parse_explicit_quantity(text: &str) -> Option<u32> {
    let lower = text.to_ascii_lowercase();
    for marker in ["quantity:", "quantity ", "×", "x"] {
        let starts_ascii = marker.bytes().next().is_some_and(|b| b.is_ascii_alphabetic());
        for (pos, _) in lower.match_indices(marker) {
            if starts_ascii {
                if let Some(prev_ch) = lower[..pos].chars().next_back() {
                    if prev_ch.is_ascii_alphabetic() {
                        continue;
                    }
                }
            }
            let after = lower[pos + marker.len()..].trim_start();
            let digits: String = after.chars().take_while(|c| c.is_ascii_digit()).collect();
            if digits.is_empty() {
                continue;
            }
            if let Some(next_ch) = after[digits.len()..].chars().next() {
                if next_ch.is_ascii_alphabetic() {
                    continue;
                }
            }
            if let Ok(qty) = digits.parse::<u32>() {
                if (1..=999).contains(&qty) {
                    return Some(qty);
                }
            }
        }
    }
    None
}

pub(crate) fn parse_wm_trade_inquiry(text: &str) -> Option<(String, String, u64, u32)> {
    let lower = text.to_ascii_lowercase();
    let (intent, after_intent) = if let Some(pos) = lower.find("want to buy") {
        ("buy", &text[pos + "want to buy".len()..])
    } else if let Some(pos) = lower.find("would like to buy") {
        ("buy", &text[pos + "would like to buy".len()..])
    } else if let Some(pos) = lower.find("want to sell") {
        ("sell", &text[pos + "want to sell".len()..])
    } else if let Some(pos) = lower.find("would like to sell") {
        ("sell", &text[pos + "would like to sell".len()..])
    } else if let Some(pos) = text.find("购买") {
        ("buy", &text[pos + "购买".len()..])
    } else if let Some(pos) = text.find("收购") {
        ("buy", &text[pos + "收购".len()..])
    } else if let Some(pos) = text.find("出售") {
        ("sell", &text[pos + "出售".len()..])
    } else {
        return None;
    };
    let (before_item, item_name, tail) = extract_delimited_item(after_intent)?;
    let platinum = parse_first_u64_before_unit(tail, &["platinum", "plat", "白金", "p"])?;
    let quantity = parse_explicit_quantity(tail)
        .or_else(|| parse_explicit_quantity(before_item))
        .unwrap_or(1);
    Some((intent.to_owned(), item_name.to_owned(), platinum, quantity))
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn notify_trade_whisper(
    app: &tauri::AppHandle,
    scope: &str,
    raw_id: &str,
    partner: Option<&str>,
    intent: &str,
    item_name: &str,
    platinum: u64,
    quantity: u32,
    source: &str,
    captured_at: Option<&str>,
) {
    let clean_item = item_name.trim();
    if clean_item.is_empty() || platinum == 0 {
        return;
    }
    let normalized_intent = match intent.to_lowercase().as_str() {
        "sell" | "出售" => "sell",
        _ => "buy",
    };
    let clean_partner = partner
        .and_then(sanitize_whisper_player)
        .or_else(|| recent_whisper_partner(scope));
    let dedupe_key = format!(
        "{scope}:{normalized_intent}:{}:{platinum}:{quantity}",
        clean_item.to_lowercase()
    );
    let now = Instant::now();
    if let Ok(mut cache) = trade_whisper_dedupe_cache().lock() {
        if should_dedupe_trade_whisper(&mut cache, dedupe_key, clean_partner.as_deref(), now) {
            return;
        }
    }
    let event_id = if raw_id.trim().is_empty() {
        format!(
            "whisper-{:x}",
            Sha256::digest(
                format!("{scope}:{normalized_intent}:{clean_item}:{platinum}:{quantity}").as_bytes()
            )
        )
    } else {
        raw_id.trim().to_owned()
    };
    let timestamp = captured_at
        .filter(|s| !s.trim().is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| chrono::Utc::now().to_rfc3339());
    let payload = json!({
        "id": event_id,
        "accountScope": scope,
        "partner": clean_partner,
        "intent": normalized_intent,
        "itemName": clean_item,
        "platinum": platinum,
        "quantity": quantity.max(1),
        "source": source,
        "capturedAt": timestamp,
    });
    let _ = app.emit("trade-whisper-detected", &payload);
    if let Some(overlays) = app.try_state::<Arc<crate::overlays::Service>>() {
        let _ = overlays.show(app, "trade-whisper", payload, false);
    }
}

#[tauri::command]
pub async fn game_recent_trade_finishes(
    expected_scope: String,
    app: tauri::AppHandle,
) -> Result<Vec<Finished>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let db = state
            .0
            .lock()
            .map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
        db.require_expected_scope(Some(&expected_scope))?;
        initialize(&db.db)?;
        let since = (chrono::Utc::now() - chrono::Duration::minutes(15)).to_rfc3339();
        let mut q = db
            .db
            .prepare("SELECT payload FROM confirmed_game_events WHERE scope=?1 AND kind='trade' AND captured_at>=?2 ORDER BY captured_at DESC LIMIT 100")
            .map_err(|e| e.to_string())?;
        let rows = q
            .query_map(rusqlite::params![expected_scope, since], |r| {
                r.get::<_, String>(0)
            })
            .map_err(|e| e.to_string())?;
        rows.map(|r| {
            serde_json::from_str(&r.map_err(|e| e.to_string())?).map_err(|e| e.to_string())
        })
        .collect()
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rewards_are_log_events_and_requiem_is_not_invented_from_ocr() {
        let mut p = Parser::default();
        let now = chrono::Utc::now();
        assert!(p.line("OCR reward card", 1, now).is_empty());
        assert!(matches!(
            p.line("Got rewards", 2, now)[0],
            Event::Relic { .. }
        ));
        p.line("activeMissionTag=VoidT5", 3, now);
        assert!(p.line("Got rewards", 4, now).is_empty());
        p.line("activeMissionTag=VoidT3", 5, now);
        assert_eq!(p.line("Got rewards", 6, now).len(), 1);
    }
    #[test]
    fn private_conversation_uses_exact_log_channel_not_chat_text() {
        let mut p = Parser::default();
        let now = chrono::Utc::now();
        assert!(
            matches!(
                &p.line("ChatRedux::AddTab: Adding tab with channel name: FFixture-1 to index 3", 9, now)[0],
                Event::Conversation {
                    offset: 9,
                    player,
                    raw_text: None,
                    notify_world: true,
                } if player == "Fixture-1"
            )
        );
        for line in [
            "ChatRedux::AddTab: Adding tab with channel name: CRecruiting to index 2",
            "ChatRedux::AddTab: Adding tab with channel name: Fhttps://bad to index 2",
            "Fixture says hello",
        ] {
            assert!(p.line(line, 10, now).is_empty());
        }
    }
    #[test]
    fn recommendation_respects_console_and_selection_lifetime() {
        let mut p = Parser::default();
        let now = chrono::Utc::now();
        p.line("UIConsoleTrigger::Open()", 0, now);
        assert!(p
            .line("ThemedProjectionManager.lua: LoadingCompleteEnd", 1, now)
            .is_empty());
        assert!(matches!(
            p.line(
                "ThemedProjectionManager.lua: LoadingCompleteEnd",
                2,
                now + chrono::Duration::seconds(2)
            )[0],
            Event::Recommendation {
                offset: 2,
                after_reward: false
            }
        ));
        assert!(p
            .line(
                "InitMapping for all devices with bindings",
                3,
                now + chrono::Duration::milliseconds(2200)
            )
            .is_empty());
        assert!(matches!(
            p.line(
                "InitMapping for all devices with bindings",
                4,
                now + chrono::Duration::seconds(3)
            )[0],
            Event::RecommendationClosed
        ));
    }
    #[test]
    fn success_requires_a_current_trade_confirmation_and_is_consumed_once() {
        let now = chrono::Utc::now();
        let mut p = Parser::default();
        assert!(p.line("The trade was successful!, ", 1, now).is_empty());
        p.line("Dialog.lua: Dialog::CreateOkCancel(description=Are you sure you want to accept this trade? You are offering",2,now);
        p.line("Platinum x 10", 3, now);
        p.line("and will receive from Fixture the following:", 4, now);
        assert!(matches!(
            p.line("The trade was successful!, ", 5, now)[0],
            Event::Trade { offset: 2, .. }
        ));
        assert!(p.line("The trade was successful!, ", 6, now).is_empty());
        p.line("Dialog.lua: Dialog::CreateOkCancel(description=Are you sure you want to accept this trade? You are offering",7,now);
        assert!(p
            .line(
                "The trade was successful!, ",
                8,
                now + chrono::Duration::minutes(16)
            )
            .is_empty());
    }
    #[test]
    fn exact_trade_items_total_platinum_and_unknown_ranks_are_preserved() {
        let catalog = collection::catalog().unwrap();
        let lines=vec!["Dialog.lua: Dialog::CreateOkCancel(description=Are you sure you want to accept this trade? You are offering".into(),"Serration x 2".into(),"and will receive from Fixture the following:".into(),"Platinum x 20, title= leftItem=/Menu/Confirm_Item_Ok".into()];
        let r = parse_trade(
            "test".into(),
            "scope".into(),
            &lines,
            &catalog,
            chrono::Utc::now().to_rfc3339(),
        );
        assert!(r.complete);
        assert_eq!(r.kind, "sale");
        assert_eq!(r.platinum, Some(20));
        assert_eq!(r.sent[0].quantity, 2);
        let mut repeated = lines.clone();
        repeated.insert(2, "Serration x 3".into());
        let merged = parse_trade(
            "repeat".into(),
            "scope".into(),
            &repeated,
            &catalog,
            chrono::Utc::now().to_rfc3339(),
        );
        assert!(merged.complete);
        assert_eq!(merged.sent.len(), 1);
        assert_eq!(merged.sent[0].quantity, 5);
        assert!(!r.sent[0].rank_known);
        assert!(r.sent[0].rank.is_none());
        let mut bad = lines;
        bad[1] = "Unrecognised future item x 2".into();
        assert!(
            !parse_trade(
                "t".into(),
                "s".into(),
                &bad,
                &catalog,
                chrono::Utc::now().to_rfc3339()
            )
            .complete
        );
    }
    #[test]
    fn game_event_is_idempotent_and_counter_is_atomic_with_ledger() {
        let store = crate::store::Store::open(std::path::Path::new(":memory:")).unwrap();
        let scope = crate::account_scope::LEGACY;
        let now = chrono::Utc::now().to_rfc3339();
        assert!(record(&store, scope, "event", "relic", &json!({}), &now).unwrap());
        assert!(!record(&store, scope, "event", "relic", &json!({}), &now).unwrap());
        assert_eq!(store.load().unwrap().general_data_points.len(), 1);
        assert_eq!(
            store.load().unwrap().general_data_points[0]["relicOpened"],
            1
        );
        assert!(record(
            &store,
            "acct-v1-invalid",
            "other",
            "relic",
            &json!({}),
            &now
        )
        .is_err());
    }

    fn tradable_pair(catalog: &collection::Catalog) -> (collection::Item, collection::Item) {
        let tradables: BTreeMap<String, String> =
            serde_json::from_str(include_str!("../../public/inventory-tradables.json"))
                .unwrap_or_default();
        let names = lookup(catalog);
        let unique_zh = |item: &collection::Item| {
            tradables.contains_key(&item.id)
                && !item.zh.is_empty()
                && !item.zh.contains('\u{fffd}')
                && names
                    .get(&clean(&item.zh).to_lowercase())
                    .is_some_and(|ids| ids.len() == 1)
                && names
                    .get(&clean(&item.name).to_lowercase())
                    .is_some_and(|ids| ids.len() == 1)
        };
        let first = catalog
            .items
            .iter()
            .find(|i| i.name == "Serration" && unique_zh(i))
            .or_else(|| catalog.items.iter().find(|i| unique_zh(i)))
            .cloned()
            .expect("at least one tradable item with unique zh name");
        let second = catalog
            .items
            .iter()
            .find(|i| i.id != first.id && unique_zh(i))
            .cloned()
            .expect("second tradable item with unique zh name");
        (first, second)
    }

    #[test]
    fn dialog_cancel_clears_stale_pending_trade_while_send_result_4_accepts() {
        let now = chrono::Utc::now();
        let mut p = Parser::default();
        p.line(
            "Dialog.lua: Dialog::CreateOkCancel(description=你确定要接受这次交易吗？你将提供",
            10,
            now,
        );
        p.line("白金 x 25", 11, now);
        p.line("并从 PartnerA 处收到以下物品：", 12, now);
        p.line("Dialog.lua: Dialog::SendResult(5)", 13, now);
        assert!(p
            .line("Dialog.lua: Dialog::CreateOk(description=交易成功！, ", 14, now)
            .is_empty());

        p.line(
            "Dialog.lua: Dialog::CreateOkCancel(description=你確定要接受這次交易嗎？你將提供",
            20,
            now,
        );
        p.line("白金 x 30", 21, now);
        p.line("並從 PartnerB 收到以下物品：", 22, now);
        p.line("Dialog.lua: Dialog::SendResult(4)", 23, now);
        let events = p.line("Dialog.lua: Dialog::CreateOk(description=交易成功！, ", 24, now);
        assert!(matches!(events.as_slice(), [Event::Trade { offset: 20, .. }]));
    }

    #[test]
    fn parse_trade_supports_simplified_chinese_variants_and_multi_item_trades() {
        let catalog = collection::catalog().unwrap();
        let (item_a, item_b) = tradable_pair(&catalog);

        // Variant 1: 你确定要接受这次交易吗？你将提供 + 并从 <partner> 处收到以下物品： (sale)
        let lines_sc1 = vec![
            "Dialog.lua: Dialog::CreateOkCancel(description=你确定要接受这次交易吗？你将提供".into(),
            format!("{} x 2", item_a.zh),
            "并从 <FFAA00>交易伙伴A</> 处收到以下物品：".into(),
            "白金 x 45, title= leftItem=/Menu/Confirm_Item_Ok".into(),
        ];
        let sale = parse_trade(
            "sc-sale".into(),
            "scope".into(),
            &lines_sc1,
            &catalog,
            chrono::Utc::now().to_rfc3339(),
        );
        assert!(sale.complete);
        assert_eq!(sale.partner, "交易伙伴A");
        assert_eq!(sale.kind, "sale");
        assert_eq!(sale.platinum, Some(45));
        assert_eq!(sale.sent.len(), 1);
        assert_eq!(sale.sent[0].item_id.as_deref(), Some(item_a.id.as_str()));
        assert_eq!(sale.sent[0].quantity, 2);

        // Variant 2: 你确定要接受该交易吗？你将提供 + 并将从 <partner> 收到以下物品： (purchase with ×)
        let lines_sc2 = vec![
            "Dialog.lua: Dialog::CreateOkCancel(description=你确定要接受该交易吗？你将提供：".into(),
            "<PLATINUM>白金 × 80".into(),
            "并将从 Tenno_CN 收到以下物品：".into(),
            format!("{} x 1", item_a.zh),
            format!("{} x 3, title=交易, leftItem=/Menu/Confirm_Item_Ok", item_b.zh),
        ];
        let purchase = parse_trade(
            "sc-buy".into(),
            "scope".into(),
            &lines_sc2,
            &catalog,
            chrono::Utc::now().to_rfc3339(),
        );
        assert!(purchase.complete);
        assert_eq!(purchase.partner, "Tenno_CN");
        assert_eq!(purchase.kind, "purchase");
        assert_eq!(purchase.platinum, Some(80));
        assert_eq!(purchase.received.len(), 2);
        assert_eq!(purchase.received[0].quantity, 1);
        assert_eq!(purchase.received[1].quantity, 3);

        // Variant 3: 是否接受此次交易 + 并且将从 <partner> 获得以下物品： (multi-item exchange)
        let lines_sc3 = vec![
            "Dialog.lua: Dialog::CreateOkCancel(description=是否接受此次交易？你将提供：".into(),
            format!("{} x 1", item_a.zh),
            "并且将从 Buyer_SC： 获得以下物品：".into(),
            format!("{} x 2", item_b.zh),
            "白金 x 10, title= leftItem=/Menu/Confirm_Item_Ok".into(),
        ];
        let exchange = parse_trade(
            "sc-exchange".into(),
            "scope".into(),
            &lines_sc3,
            &catalog,
            chrono::Utc::now().to_rfc3339(),
        );
        assert!(exchange.complete);
        assert_eq!(exchange.partner, "Buyer_SC");
        assert_eq!(exchange.kind, "exchange");
        assert_eq!(exchange.platinum, None);
        assert_eq!(exchange.sent.len(), 1);
        assert_eq!(exchange.received.len(), 2);
    }

    #[test]
    fn parse_trade_supports_traditional_chinese_variants() {
        let base_catalog = collection::catalog().unwrap();
        let (mut item_a, mut item_b) = tradable_pair(&base_catalog);
        item_a.zh = "膛線測試甲".into();
        item_b.zh = "生命力測試乙".into();
        let tc_catalog = collection::Catalog {
            items: vec![item_a.clone(), item_b.clone()],
        };

        let lines_tc1 = vec![
            "Dialog.lua: Dialog::CreateOkCancel(description=你確定要接受這次交易嗎？你將提供".into(),
            "膛線測試甲 x 2".into(),
            "並從 <COLOR>玩家甲</> 收到以下物品：".into(),
            "白金 x 60, title= leftItem=/Menu/Confirm_Item_Ok".into(),
        ];
        let sale = parse_trade(
            "tc-sale".into(),
            "scope".into(),
            &lines_tc1,
            &tc_catalog,
            chrono::Utc::now().to_rfc3339(),
        );
        assert!(sale.complete);
        assert_eq!(sale.partner, "玩家甲");
        assert_eq!(sale.kind, "sale");
        assert_eq!(sale.platinum, Some(60));
        assert_eq!(sale.sent[0].item_id.as_deref(), Some(item_a.id.as_str()));

        let lines_tc2 = vec![
            "Dialog.lua: Dialog::CreateOkCancel(description=你確定要接受該交易嗎？你將提供：白金 x 120".into(),
            "並且將從 Tenno_TW 處獲得以下物品：生命力測試乙 x 1, title= leftItem=/Menu/Confirm_Item_Ok".into(),
        ];
        let purchase = parse_trade(
            "tc-buy".into(),
            "scope".into(),
            &lines_tc2,
            &tc_catalog,
            chrono::Utc::now().to_rfc3339(),
        );
        assert!(purchase.complete);
        assert_eq!(purchase.partner, "Tenno_TW");
        assert_eq!(purchase.kind, "purchase");
        assert_eq!(purchase.platinum, Some(120));
        assert_eq!(purchase.received[0].item_id.as_deref(), Some(item_b.id.as_str()));
    }

    #[test]
    fn parse_trade_handles_english_multi_item_purchase_and_inline_escapes() {
        let catalog = collection::catalog().unwrap();
        let (item_a, item_b) = tradable_pair(&catalog);

        let lines = vec![format!(
            "Dialog.lua: Dialog::CreateOkCancel(description=Are you sure you want to accept this trade? You are offering\\nPlatinum x 35\\nand will receive from <ICON>Trader_EN\u{e001}</> the following:\\n{} x 1\\n{} x 2, title= leftItem=/Menu/Confirm_Item_Ok",
            item_a.name, item_b.name
        )];
        let purchase = parse_trade(
            "en-buy".into(),
            "scope".into(),
            &lines,
            &catalog,
            chrono::Utc::now().to_rfc3339(),
        );
        assert!(purchase.complete);
        assert_eq!(purchase.partner, "Trader_EN");
        assert_eq!(purchase.kind, "purchase");
        assert_eq!(purchase.platinum, Some(35));
        assert_eq!(purchase.received.len(), 2);
        assert_eq!(purchase.received[0].item_id.as_deref(), Some(item_a.id.as_str()));
        assert_eq!(purchase.received[1].item_id.as_deref(), Some(item_b.id.as_str()));
    }

    #[test]
    fn riven_reroll_and_chat_triggers_emit_expected_modes_and_close_cleanly() {
        let now = chrono::Utc::now();
        let mut p = Parser::default();

        let chat = p.line(
            "ThemedDetailedPurchaseDialog.lua: PopulateInfo->/Lotus/StoreItems/Upgrades/Mods/Randomized/LotusRifleRandomModRare",
            1,
            now,
        );
        assert!(matches!(
            chat.as_slice(),
            [Event::RivenOpened {
                mode: RivenMode::Chat
            }]
        ));

        let diorama = p.line("Script [Info]: OmegaRerollSelection.lua: Diorama setup", 2, now);
        assert!(matches!(
            diorama.as_slice(),
            [Event::RivenOpened {
                mode: RivenMode::Reroll
            }]
        ));

        let closed = p.line("Sys [Info]: 12345 bytes of recycled effects", 3, now);
        assert!(matches!(closed.as_slice(), [Event::RivenClosed]));
        // Duplicate recycled effects after already closed does not re-emit.
        assert!(p
            .line("Sys [Info]: 12345 bytes of recycled effects", 4, now)
            .is_empty());

        let cycle_en = p.line(
            "Dialog.lua: Dialog::CreateOkCancel(description=Cycle Riven into current selection?, title=",
            5,
            now,
        );
        assert!(matches!(
            cycle_en.as_slice(),
            [Event::RivenOpened {
                mode: RivenMode::Reroll
            }]
        ));

        let cycle_zh = p.line(
            "Dialog.lua: Dialog::CreateOkCancel(description=确定要循环裂罅振幅晶体吗？, title=",
            6,
            now,
        );
        assert!(matches!(
            cycle_zh.as_slice(),
            [Event::RivenOpened {
                mode: RivenMode::Reroll
            }]
        ));

        let closed_agents = p.line(
            "AI [Info]: NpcManager::ClearAgents() ReadyToCreateAgents = false",
            7,
            now,
        );
        assert!(matches!(closed_agents.as_slice(), [Event::RivenClosed]));
    }

    #[test]
    fn live_dbwin_and_disk_handoff_does_not_double_count_events() {
        let now = chrono::Utc::now();
        let mut parser = Parser::default();
        let mut dedup = dbwin_log::LineDeduplicator::new(64);

        let live = vec![dbwin_log::LiveLine {
            seq: 1,
            pid: 1234,
            text: "10.5 Script [Info]: Got rewards".into(),
        }];
        let first = feed_live_lines(&mut parser, &mut dedup, &live, now);
        assert_eq!(first.len(), 1);
        assert!(matches!(first[0], Event::Relic { .. }));

        // Delayed EE.log flush of the same line must be suppressed.
        let echo = feed_disk_line(
            &mut parser,
            &mut dedup,
            "10.5 Script [Info]: Got rewards\r",
            100,
            now,
        );
        assert!(echo.is_empty());

        // Subsequent line missed by live stream must still be processed from disk.
        let fallback = feed_disk_line(
            &mut parser,
            &mut dedup,
            "25.0 Script [Info]: Got rewards",
            200,
            now,
        );
        assert_eq!(fallback.len(), 1);
        assert!(matches!(fallback[0], Event::Relic { offset: 200 }));
    }

    #[test]
    fn recommendation_payload_has_valid_selection_session_and_era_gate() {
        let now = chrono::Utc::now();
        let mut p = Parser::default();
        assert!(matches!(
            p.line("Got rewards", 10, now).as_slice(),
            [Event::Relic { offset: 10 }]
        ));
        let rec = p.line(
            "ThemedProjectionManager.lua: LoadingCompleteEnd",
            42,
            now + chrono::Duration::seconds(5),
        );
        assert!(matches!(
            rec.as_slice(),
            [Event::Recommendation {
                offset: 42,
                after_reward: true
            }]
        ));

        let payload = recommendation_payload("acct-v1-a", 123456789, 42, Some("Neo"), now);
        let session = payload["selectionSession"].as_str().unwrap();
        assert_eq!(session, "log-123456789-42");
        assert!(!session.is_empty() && session.len() <= 100);
        assert!(session
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-'));
        assert_eq!(payload["eraEvidence"], "game-log");
        assert_eq!(payload["accountScope"], "acct-v1-a");
        assert_eq!(payload["era"], "Neo");

        for era in ["Lith", "Meso", "Neo", "Axi"] {
            assert!(should_show_recommendation_overlay(Some(era), true));
            assert!(!should_show_recommendation_overlay(Some(era), false));
        }
        assert!(!should_show_recommendation_overlay(None, true));
        assert!(!should_show_recommendation_overlay(Some("Requiem"), true));
        assert!(!should_show_recommendation_overlay(Some("Unknown"), true));
    }

    #[test]
    fn orbiter_return_clears_stale_era_without_breaking_mid_mission_tab() {
        let now = chrono::Utc::now();
        let mut p = Parser::default();

        let _ = p.line("    activeMissionTag=VoidT1", 1, now);
        assert_eq!(p.era.as_deref(), Some("Lith"));

        // Mid-mission Tab (Mission Progress) logs EndOfMatch but must NOT clear active mission era.
        let _ = p.line(
            "11190.682 Script [Info]: EndOfMatch.lua: Mission Succeeded",
            2,
            now + chrono::Duration::seconds(10),
        );
        assert_eq!(p.era.as_deref(), Some("Lith"));

        let _ = p.line("Got rewards", 3, now + chrono::Duration::seconds(15));
        assert!(p.last_relic.is_some());

        // Returning to Orbiter clears stale era, requiem, and last_relic.
        let orb = p.line(
            "11800.000 Sys [Info]: Level=/Lotus/Levels/Proc/PlayerShip/PlayerShip",
            4,
            now + chrono::Duration::seconds(20),
        );
        assert!(p.era.is_none());
        assert!(p.last_relic.is_none());
        assert!(orb.iter().any(|ev| matches!(
            ev,
            Event::MissionEra {
                era: None,
                requiem: false
            }
        )));

        let rec = p.line(
            "11912.400 Script [Info]: ThemedProjectionManager.lua: LoadingCompleteEnd",
            5,
            now + chrono::Duration::seconds(25),
        );
        assert!(matches!(
            rec.as_slice(),
            [Event::Recommendation {
                offset: 5,
                after_reward: false
            }]
        ));
        assert!(p.era.is_none());
    }

    #[test]
    fn relic_closed_and_mission_era_events_match_log_markers() {
        let now = chrono::Utc::now();
        let mut p = Parser::default();

        let m1 = p.line("activeMissionTag=VoidT5", 1, now);
        assert!(matches!(
            m1.as_slice(),
            [Event::MissionEra {
                era: Some(era),
                requiem: true
            }] if era == "Requiem"
        ));
        let m2 = p.line(r#""activeMissionTag" : "VoidT2""#, 2, now);
        assert!(matches!(
            m2.as_slice(),
            [Event::MissionEra {
                era: Some(era),
                requiem: false
            }] if era == "Meso"
        ));
        let m3 = p.line("activeMissionTag=NormalExterminate", 3, now);
        assert!(matches!(
            m3.as_slice(),
            [Event::MissionEra {
                era: None,
                requiem: false
            }]
        ));

        let c1 = p.line(
            "Script [Info]: ProjectionRewardChoice.lua: Reward choice force closed",
            4,
            now,
        );
        assert!(matches!(c1.as_slice(), [Event::RelicClosed]));
        let c2 = p.line(
            "Script [Info]: ProjectionRewardChoice.lua: Relic reward screen shut down",
            5,
            now,
        );
        assert!(matches!(c2.as_slice(), [Event::RelicClosed]));
    }

    #[test]
    fn emits_activity_completed_for_sortie_and_hard_daily() {
        let mut p = Parser::default();
        let now = chrono::Utc::now();
        p.line(r#"4832.047 Script [Info]: ThemedSquadOverlay.lua: Host loading {"name":"SolNode64_Sortie"} with MissionInfo:"#, 1, now);
        p.line("    sortieTag=Mission2", 2, now);
        let ev1 = p.line("4864.515 Script [Info]: EndOfMatch.lua: Mission Succeeded", 3, now);
        assert!(ev1.iter().any(|ev| matches!(
            ev,
            Event::ActivityCompleted { kind, stage: Some(2), tag: None } if kind == "sortie"
        )));
        assert!(ev1.iter().any(|ev| matches!(
            ev,
            Event::MissionState { phase, .. } if phase == "extraction"
        )));
        // Second reward line in same EndOfMatch should not double-emit
        let ev1_dup = p.line("4864.515 Script [Info]: EndOfMatch.lua: EndOfMatch.lua: GiveMissionRewards. success=true", 4, now);
        assert!(ev1_dup.is_empty());

        p.line(r#"2201.294 Script [Info]: ThemedSquadOverlay.lua: Host loading {"name":"SolNode748_HardDaily"} with MissionInfo:"#, 5, now);
        p.line("    periodicMissionTag=HardDaily7", 6, now);
        let ev2 = p.line("2300.000 Script [Info]: EndOfMatch.lua: Mission Succeeded", 7, now);
        assert!(ev2.iter().any(|ev| matches!(
            ev,
            Event::ActivityCompleted { kind, stage: None, tag: Some(tag) } if kind == "hardDaily" && tag == "HardDaily7"
        )));

        p.line(r#"3100.100 Script [Info]: ThemedSquadOverlay.lua: Host loading {"name":"SolNode64_LiteSortie"} with MissionInfo:"#, 8, now);
        p.line("    sortieTag=Mission2", 9, now);
        let ev3 = p.line("3200.000 Script [Info]: EndOfMatch.lua: Mission Succeeded", 10, now);
        assert!(ev3.iter().any(|ev| matches!(
            ev,
            Event::ActivityCompleted { kind, stage: Some(2), tag: None } if kind == "archon"
        )));

        p.line(r#"3300.100 Script [Info]: ThemedSquadOverlay.lua: Client loading {"name":"SolNode53_Sortie"} with MissionInfo:"#, 11, now);
        p.line("    sortieTag=Mission3", 12, now);
        p.line(r#"3305.500 Script [Info]: ThemedSquadOverlay.lua: Client loaded {"name":"SolNode53_Sortie"}"#, 13, now);
        let ev4 = p.line("3400.000 Script [Info]: EndOfMatch.lua: Mission Succeeded", 14, now);
        assert!(ev4.iter().any(|ev| matches!(
            ev,
            Event::ActivityCompleted { kind, stage: Some(3), tag: None } if kind == "sortie"
        )));

        p.line(r#"3500.100 Script [Info]: ThemedSquadOverlay.lua: Host loading {"name":"SolNode1_LiteSortie"} with MissionInfo:"#, 15, now);
        p.line("    liteSortieTag=Mission1", 16, now);
        let _ = p.line("3550.000 Script [Info]: EndOfMatch.lua: Mission Failed", 17, now);
        let ev5 = p.line("3600.000 Script [Info]: EndOfMatch.lua: Mission Succeeded", 18, now);
        assert!(!ev5.iter().any(|ev| matches!(ev, Event::ActivityCompleted { .. })));
    }

    #[test]
    fn emits_player_defeat_only_for_local_player_and_mission_failed() {
        let mut p = Parser::default();
        let t0 = chrono::Utc::now();
        p.line("10.100 Sys [Info]: Logged in TennoPrime (acc123)", 1, t0);

        // Squadmate death and chat spoofing must be ignored.
        assert!(p
            .line(
                "20.200 Game [Info]: SquadMate was killed by 480/1200 damage from a LEVEL 145 BOMBARD using a Ogris",
                2,
                t0
            )
            .is_empty());
        assert!(p
            .line(
                "21.000 Chat [Info]: TennoPrime was killed by 999 damage from a Stalker",
                3,
                t0
            )
            .is_empty());

        // Real local player killed line.
        let ev_kill = p.line(
            "30.500 Game [Info]: TennoPrime was killed by 480/1200 damage from a LEVEL 145 CORRUPTED BOMBARD using a Ogris",
            4,
            t0,
        );
        assert!(matches!(
            ev_kill.as_slice(),
            [Event::PlayerDefeat {
                kind: PlayerDefeatKind::Killed,
                killer: Some(k),
                weapon: Some(w),
                failure_reason: None,
            }] if k == "LEVEL 145 CORRUPTED BOMBARD" && w == "Ogris"
        ));

        // Debounced within 4s.
        assert!(p
            .line(
                "31.000 Game [Info]: TennoPrime was downed at 400 health from a Butcher",
                5,
                t0 + chrono::Duration::seconds(1)
            )
            .is_empty());

        // Downed after debounce window.
        let ev_down = p.line(
            "40.000 Game [Info]: tennoprime was downed at 400 health from an Arson Eximus",
            6,
            t0 + chrono::Duration::seconds(6),
        );
        assert!(matches!(
            ev_down.as_slice(),
            [Event::PlayerDefeat {
                kind: PlayerDefeatKind::Downed,
                killer: Some(k),
                weapon: None,
                failure_reason: None,
            }] if k == "Arson Eximus"
        ));

        // Mission Failed + GiveMissionRewards. success=false deduplicates to one event.
        let ev_fail = p.line(
            "55.000 Script [Info]: EndOfMatch.lua: Mission Failed",
            7,
            t0 + chrono::Duration::seconds(20),
        );
        assert!(ev_fail.iter().any(|ev| matches!(
            ev,
            Event::PlayerDefeat {
                kind: PlayerDefeatKind::MissionFailed,
                killer: None,
                weapon: None,
                failure_reason: None,
            }
        )));
        assert!(ev_fail.iter().any(|ev| matches!(
            ev,
            Event::MissionState { phase, .. } if phase == "extraction"
        )));
        assert!(p
            .line(
                "55.200 Script [Info]: EndOfMatch.lua: GiveMissionRewards. success=false",
                8,
                t0 + chrono::Duration::seconds(21),
            )
            .is_empty());
    }

    #[test]
    fn trade_stops_appending_after_dialog_tail_and_survives_noisy_logs() {
        let catalog = collection::catalog().unwrap();
        let now = chrono::Utc::now();
        let mut p = Parser::default();

        p.line(
            "Dialog.lua: Dialog::CreateOkCancel(description=Are you sure you want to accept this trade? You are offering",
            10,
            now,
        );
        p.line("Serration x 2", 11, now);
        p.line("and will receive from Fixture the following:", 12, now);
        p.line(
            "Platinum x 20, title= leftItem=/Menu/Confirm_Item_Ok",
            13,
            now,
        );

        // Emit >100 noisy lines (including [Error]: and [Diag]: lines that would otherwise
        // trigger the 100-line drop cap or corrupt parse_trade as unknown items).
        for i in 0..150u64 {
            assert!(p
                .line(
                    &format!("{i}.100 Net [Error]: Background noise packet {i}"),
                    100 + i,
                    now + chrono::Duration::seconds(1),
                )
                .is_empty());
            assert!(p
                .line(
                    &format!("{i}.200 Sys [Diag]: Diagnostic trace {i}"),
                    300 + i,
                    now + chrono::Duration::seconds(1),
                )
                .is_empty());
        }

        let events = p.line(
            "The trade was successful!, ",
            999,
            now + chrono::Duration::seconds(5),
        );
        let lines = match events.as_slice() {
            [Event::Trade { offset: 10, lines }] => lines.clone(),
            other => panic!("expected Trade event, got {other:?}"),
        };
        assert_eq!(lines.len(), 4);

        let parsed = parse_trade(
            "noisy".into(),
            "scope".into(),
            &lines,
            &catalog,
            now.to_rfc3339(),
        );
        assert!(parsed.complete);
        assert_eq!(parsed.partner, "Fixture");
        assert_eq!(parsed.kind, "sale");
        assert_eq!(parsed.platinum, Some(20));
        assert_eq!(parsed.sent.len(), 1);
        assert_eq!(parsed.sent[0].quantity, 2);
        assert_eq!(parsed.received.len(), 1);
        assert_eq!(parsed.received[0].quantity, 20);

        // Verify SendResult(4) (OK/Confirm) keeps the pending trade alive for TradeSuccess,
        // while cancel results (SendResult(5) / SendResult_MENU_CANCEL / HudVis 0) and 15-min timeout clear it.
        p.line(
            "Dialog.lua: Dialog::CreateOkCancel(description=Are you sure you want to accept this trade? You are offering\\nSerration\\nand will receive from Bob the following:\\nPlatinum x 5, title= leftItem=/Menu/Confirm_Item_Ok",
            1000,
            now,
        );
        assert!(p.line("Dialog.lua: SendResult_MENU_SELECT()", 1001, now).is_empty());
        assert!(p.line("Dialog.lua: Dialog::SendResult(4)", 1002, now).is_empty());
        let accepted = p.line("The trade was successful!, ", 1003, now);
        assert!(matches!(accepted.as_slice(), [Event::Trade { offset: 1000, .. }]));

        p.line(
            "Dialog.lua: Dialog::CreateOkCancel(description=Are you sure you want to accept this trade? You are offering\\nSerration\\nand will receive from Bob the following:\\nPlatinum x 5, title= leftItem=/Menu/Confirm_Item_Ok",
            1004,
            now,
        );
        assert!(p.line("Dialog.lua: Dialog::SendResult(5)", 1005, now).is_empty());
        assert!(p.line("The trade was successful!, ", 1006, now).is_empty());

        p.line(
            "Dialog.lua: Dialog::CreateOkCancel(description=Are you sure you want to accept this trade? You are offering\\nSerration\\nand will receive from Bob the following:\\nPlatinum x 5, title= leftItem=/Menu/Confirm_Item_Ok",
            1007,
            now,
        );
        assert!(p.line("2500.394 Script [Info]: Trade.lua: DBG: HudVis 0", 1008, now).is_empty());
        assert!(p.line("The trade was successful!, ", 1009, now).is_empty());

        p.line(
            "Dialog.lua: Dialog::CreateOkCancel(description=Are you sure you want to accept this trade? You are offering\\nSerration\\nand will receive from Bob the following:\\nPlatinum x 5, title= leftItem=/Menu/Confirm_Item_Ok",
            1010,
            now,
        );
        assert!(p
            .line(
                "The trade was successful!, ",
                1011,
                now + chrono::Duration::minutes(16),
            )
            .is_empty());
    }

    #[test]
    fn real_chinese_dojo_trade_survives_send_result_4_and_resolves_item_and_partner() {
        let catalog = collection::catalog().unwrap();
        let now = chrono::Utc::now();
        let mut p = Parser::default();

        let log_lines = [
            "2494.021 Script [Info]: Dialog.lua: Dialog::CreateOkCancel(description=确定接受这项交易？你提供的道具是：",
            "",
            "Citrine Prime 机体 蓝图",
            "",
            "",
            "",
            "而你将会从 MengLuoMuXue\u{e000} 处收到：",
            "",
            "白金 × 4, title= leftItem=/Menu/Confirm_Item_Ok, rightItem=/Menu/Confirm_Item_Cancel)",
            "2495.113 Sys [Info]: WM_ACTIVATEAPP 0",
            "2498.632 Script [Info]: Dialog.lua: SendResult_MENU_SELECT()",
            "2498.632 Script [Info]: Dialog.lua: Dialog::SendResult(4)",
        ];
        for (idx, line) in log_lines.iter().enumerate() {
            assert!(
                p.line(line, 34121 + idx as u64, now).is_empty(),
                "unexpected early event on line {idx}: {line}"
            );
        }
        let emitted = p.line(
            "2499.769 Script [Info]: Dialog.lua: Dialog::CreateOk(description=交易成功！, title= leftItem=/Menu/Confirm_Item_Ok)",
            34141,
            now + chrono::Duration::seconds(5),
        );
        let lines = match emitted.as_slice() {
            [Event::Trade { offset: 34121, lines }] => lines.clone(),
            other => panic!("expected real Chinese Trade event, got {other:?}"),
        };
        let parsed = parse_trade(
            "real-zh-dojo".into(),
            "scope".into(),
            &lines,
            &catalog,
            now.to_rfc3339(),
        );
        assert!(parsed.complete, "expected complete trade, got {parsed:?}");
        assert_eq!(parsed.partner, "MengLuoMuXue");
        assert_eq!(parsed.kind, "sale");
        assert_eq!(parsed.platinum, Some(4));
        assert_eq!(parsed.sent.len(), 1);
        assert_eq!(
            parsed.sent[0].item_id.as_deref(),
            Some("/Lotus/Types/Recipes/WarframeRecipes/CitrinePrimeChassisBlueprint")
        );
        assert_eq!(parsed.sent[0].quantity, 1);
        assert_eq!(parsed.received.len(), 1);
        assert_eq!(parsed.received[0].item_id.as_deref(), Some("/AF_Special/Platinum"));
        assert_eq!(parsed.received[0].quantity, 4);

        // Also verify bare/empty-zh tradable Prime blueprints resolve via unique parent recipe
        // (both localized parent name and English parent + Chinese part suffix).
        for bp_label in ["鹦鹉螺 Prime 蓝图", "Nautilus Prime 蓝图"] {
            let bare_lines = vec![
                "Dialog.lua: Dialog::CreateOkCancel(description=确定接受这项交易？你提供的道具是：".into(),
                bp_label.into(),
                "而你将会从 TennoBuyer\u{e000} 处收到：".into(),
                "白金 × 12, title= leftItem=/Menu/Confirm_Item_Ok, rightItem=/Menu/Confirm_Item_Cancel)".into(),
            ];
            let parsed_bare = parse_trade(
                "bare-zh-prime".into(),
                "scope".into(),
                &bare_lines,
                &catalog,
                now.to_rfc3339(),
            );
            assert!(parsed_bare.complete, "expected {bp_label} resolved, got {parsed_bare:?}");
            assert_eq!(parsed_bare.partner, "TennoBuyer");
            assert_eq!(parsed_bare.platinum, Some(12));
            assert_eq!(
                parsed_bare.sent[0].item_id.as_deref(),
                Some("/Lotus/Types/Recipes/SentinelRecipes/NautilusPrimeSentinelBlueprint")
            );
        }
    }

    #[test]
    fn parse_trade_breaks_after_dialog_tail_line() {
        let catalog = collection::catalog().unwrap();
        let lines = vec![
            "Dialog.lua: Dialog::CreateOkCancel(description=Are you sure you want to accept this trade? You are offering".into(),
            "Serration".into(),
            "and will receive from Fixture the following:".into(),
            "Platinum x 15, title= leftItem=/Menu/Confirm_Item_Ok".into(),
            "123.456 Net [Error]: Stray error line after dialog".into(),
            "123.789 Sys [Diag]: Stray diag line after dialog".into(),
            "Platinum x 999".into(),
        ];
        let parsed = parse_trade(
            "tail-break".into(),
            "scope".into(),
            &lines,
            &catalog,
            chrono::Utc::now().to_rfc3339(),
        );
        assert!(parsed.complete);
        assert_eq!(parsed.kind, "sale");
        assert_eq!(parsed.platinum, Some(15));
        assert_eq!(parsed.received.len(), 1);
        assert_eq!(parsed.received[0].quantity, 15);

        // Also break when the dialog tail sits on an empty/punctuation-only line.
        let lines_empty_tail = vec![
            "Dialog.lua: Dialog::CreateOkCancel(description=Are you sure you want to accept this trade? You are offering".into(),
            "Serration".into(),
            "and will receive from Fixture the following:".into(),
            "Platinum x 15".into(),
            ", title= leftItem=/Menu/Confirm_Item_Ok".into(),
            "123.456 Net [Error]: Must be ignored".into(),
        ];
        let parsed_empty = parse_trade(
            "empty-tail-break".into(),
            "scope".into(),
            &lines_empty_tail,
            &catalog,
            chrono::Utc::now().to_rfc3339(),
        );
        assert!(parsed_empty.complete);
        assert_eq!(parsed_empty.platinum, Some(15));
    }

    #[test]
    fn emits_mission_state_lifecycle_with_debounce_and_sanitized_whisper_payload() {
        let mut p = Parser::default();
        let t0 = chrono::Utc::now();

        p.line("activeMissionTag=VoidT3", 1, t0);
        let ev_load = p.line(
            r#"10.0 Script [Info]: ThemedSquadOverlay.lua: Host loading {"name":"SolNode64"} with MissionInfo:"#,
            2,
            t0,
        );
        assert!(matches!(
            ev_load.as_slice(),
            [Event::MissionState {
                phase,
                mission_tag: Some(tag),
                era: Some(era),
            }] if phase == "loading" && tag == "SolNode64" && era == "Neo"
        ));

        assert!(p
            .line(
                "11.0 Script [Info]: ThemedSquadOverlay.lua: Host loading {\"name\":\"SolNode64\"}",
                3,
                t0 + chrono::Duration::seconds(2),
            )
            .is_empty());

        let ev_in = p.line(
            "15.0 Script [Info]: ThemedSquadOverlay.lua: Client loaded",
            4,
            t0 + chrono::Duration::seconds(3),
        );
        assert!(matches!(
            ev_in.as_slice(),
            [Event::MissionState {
                phase,
                mission_tag: Some(tag),
                era: Some(era),
            }] if phase == "in_mission" && tag == "SolNode64" && era == "Neo"
        ));

        let ev_ext = p.line(
            "200.0 Script [Info]: GiveMissionRewards. success=true",
            5,
            t0 + chrono::Duration::seconds(20),
        );
        assert!(matches!(
            ev_ext.as_slice(),
            [Event::MissionState {
                phase,
                mission_tag: Some(tag),
                era: Some(era),
            }] if phase == "extraction" && tag == "SolNode64" && era == "Neo"
        ));

        let ev_orb = p.line(
            "220.0 Sys [Info]: Level=/Lotus/Levels/Proc/PlayerShip/PlayerShip",
            6,
            t0 + chrono::Duration::seconds(25),
        );
        assert!(matches!(
            ev_orb.as_slice(),
            [
                Event::MissionEra {
                    era: None,
                    requiem: false,
                },
                Event::MissionState {
                    phase,
                    mission_tag: None,
                    era: None,
                },
            ] if phase == "orbiter"
        ));

        // Same orbiter phase within 3s is debounced; after 3s emits again.
        assert!(p
            .line(
                "221.0 Net [Info]: SetSquadMission",
                7,
                t0 + chrono::Duration::seconds(27),
            )
            .is_empty());
        let ev_orb2 = p.line(
            "225.0 Sys [Info]: Returning to Liset",
            8,
            t0 + chrono::Duration::seconds(29),
        );
        assert!(matches!(
            ev_orb2.as_slice(),
            [Event::MissionState { phase, .. }] if phase == "orbiter"
        ));

        // Chat spoof lines must not trigger mission transitions.
        assert!(p
            .line(
                "230.0 Chat [Info]: Returning to Orbiter",
                9,
                t0 + chrono::Duration::seconds(35),
            )
            .is_empty());

        let m_payload = mission_state_payload("acct-1", "in_mission", Some("SolNode64"), Some("Neo"), t0);
        assert_eq!(m_payload["accountScope"], "acct-1");
        assert_eq!(m_payload["phase"], "in_mission");
        assert_eq!(m_payload["missionTag"], "SolNode64");
        assert_eq!(m_payload["era"], "Neo");
        assert!(m_payload["capturedAt"].as_str().is_some());

        assert_eq!(sanitize_whisper_player(" Tenno_Prime-1\n\r "), Some("Tenno_Prime-1".into()));
        assert_eq!(sanitize_whisper_player("   \x07\n "), None);
        let w_payload = whisper_payload("conv-1", "acct-1", "Tenno_Prime-1", None, t0);
        assert_eq!(w_payload["id"], "conv-1");
        assert_eq!(w_payload["accountScope"], "acct-1");
        assert_eq!(w_payload["player"], "Tenno_Prime-1");
        assert!(w_payload["capturedAt"].as_str().is_some());
        assert!(w_payload.get("rawText").is_none());
    }

    #[test]
    fn whisper_payload_and_parser_extract_sanitized_capped_raw_text() {
        let t0 = chrono::Utc::now();
        let noisy = format!(
            "  Hi!\x07\r\nI want to buy: \"Torid\"\u{202e} for 120 platinum {}  ",
            "x".repeat(260)
        );
        let payload = whisper_payload("conv-wfm", "acct-1", "Buyer_Prime", Some(&noisy), t0);
        let raw_text = payload["rawText"].as_str().expect("expected rawText field");
        assert!(raw_text.starts_with("Hi! I want to buy: \"Torid\" for 120 platinum "));
        assert_eq!(raw_text.chars().count(), 240);
        assert!(!raw_text.chars().any(char::is_control));

        let empty_payload = whisper_payload("conv-empty", "acct-1", "Buyer_Prime", Some(" \r\n\x07 "), t0);
        assert!(empty_payload.get("rawText").is_none());

        let mut p = Parser::default();
        p.line("1.000 Sys [Info]: Logged in LocalCommander (acc1)", 1, t0);

        let ev_tab_msg = p.line(
            "12.340 Script [Info]: ChatRedux::AddTab: Adding tab with channel name: FTrader_One to index 4: Hi! I want to buy: \"Glaive Prime Set\" for 320 platinum.",
            2,
            t0,
        );
        assert!(matches!(
            ev_tab_msg.as_slice(),
            [Event::Conversation {
                offset: 2,
                player,
                raw_text: Some(text),
                notify_world: true,
            }] if player == "Trader_One" && text == "Hi! I want to buy: \"Glaive Prime Set\" for 320 platinum."
        ));

        let ev_chat_msg = p.line(
            "15.500 Chat [Info]: [FTrader_One] Trader_One: Can you do 300p?",
            3,
            t0,
        );
        assert!(matches!(
            ev_chat_msg.as_slice(),
            [Event::Conversation {
                offset: 3,
                player,
                raw_text: Some(text),
                notify_world: false,
            }] if player == "Trader_One" && text == "Can you do 300p?"
        ));

        // Self outgoing message inside [FTrader_One] tab must be ignored
        assert!(p
            .line(
                "16.100 Chat [Info]: [FTrader_One] LocalCommander: Sure inv",
                4,
                t0,
            )
            .is_empty());
    }

    #[test]
    fn emits_combat_telemetry_for_hunters_squad_host_migration_and_failure_reasons() {
        let mut p = Parser::default();
        let t0 = chrono::Utc::now();
        p.line("1.000 Sys [Info]: Logged in TennoHost (acc1)", 1, t0);
        p.line("activeMissionTag=SolNode748_HardDaily", 2, t0);

        let ev_join = p.line("5.000 Game [Info]: AddSquadMember: SquadAlly_99, slot=1", 3, t0);
        assert!(matches!(
            ev_join.as_slice(),
            [Event::CombatTelemetry { kind, subject: Some(subj), .. }]
                if kind == "squad_join" && subj == "SquadAlly_99"
        ));

        // Self join ignored
        assert!(p
            .line("5.100 Game [Info]: AddSquadMember: TennoHost, slot=0", 4, t0)
            .is_empty());

        let ev_hunter = p.line(
            "18.000 Script [Info]: NemesisTransmission: Spawning Acolyte Violence",
            5,
            t0 + chrono::Duration::seconds(10),
        );
        assert!(matches!(
            ev_hunter.as_slice(),
            [Event::CombatTelemetry { kind, subject: Some(subj), .. }]
                if kind == "hunter_spawn" && subj == "Acolyte (Violence)"
        ));
        // Cosmetic or death lines mentioning hunter names without a spawn signal must NOT fire
        assert!(p
            .line(
                "19.000 Script [Info]: Equipped Stalker Sigil on Warframe",
                55,
                t0 + chrono::Duration::seconds(15),
            )
            .is_empty());

        let ev_hm = p.line(
            "25.000 Net [Info]: Starting host migration",
            6,
            t0 + chrono::Duration::seconds(20),
        );
        assert!(matches!(
            ev_hm.as_slice(),
            [Event::CombatTelemetry { kind, detail: Some(det), .. }]
                if kind == "host_migration" && det == "started"
        ));

        p.line(
            "40.000 Game [Info]: Defense target destroyed",
            7,
            t0 + chrono::Duration::seconds(35),
        );
        let ev_fail = p.line(
            "40.500 Script [Info]: EndOfMatch.lua: Mission Failed",
            8,
            t0 + chrono::Duration::seconds(36),
        );
        assert!(ev_fail.iter().any(|e| matches!(
            e,
            Event::PlayerDefeat {
                kind: PlayerDefeatKind::MissionFailed,
                failure_reason: Some(r),
                ..
            } if r == "defense_object_destroyed"
        )));
        assert!(ev_fail.iter().any(|e| matches!(
            e,
            Event::CombatTelemetry {
                kind,
                subject: Some(r),
                ..
            } if kind == "mission_failure_reason" && r == "defense_object_destroyed"
        )));
    }

    #[test]
    fn recommendation_closes_on_buffered_init_mapping_and_mission_confirm() {
        let mut p = Parser::default();
        let same_wall = chrono::Utc::now();

        let opened = p.line(
            "60074.734 Script [Info]: ThemedProjectionManager.lua: LoadingCompleteEnd",
            1,
            same_wall,
        );
        assert!(matches!(opened.as_slice(), [Event::Recommendation { .. }]));

        let closed_same_wall = p.line(
            "60077.117 Input [Info]: InitMapping for all devices with bindings /Configs/EE.cfg/LotusWindows_KeyBindings and filter /Lotus/Types/Player/TennoShipInputFilter",
            2,
            same_wall,
        );
        assert!(matches!(
            closed_same_wall.as_slice(),
            [Event::RecommendationClosed]
        ));

        let opened2 = p.line(
            "60100.000 Script [Info]: ThemedProjectionManager.lua: LoadingCompleteEnd",
            3,
            same_wall,
        );
        assert!(matches!(opened2.as_slice(), [Event::Recommendation { .. }]));

        let confirmed = p.line(
            "60100.200 Script [Info]: MapRedux.lua: Confirm sector SolNode128_ActiveMission",
            4,
            same_wall,
        );
        assert!(confirmed
            .iter()
            .any(|e| matches!(e, Event::RecommendationClosed)));
    }

    #[test]
    fn parses_en_and_zh_warframe_market_trade_inquiries() {
        let got = parse_wm_trade_inquiry(
            r#"Hi! I want to buy: "Sarofang Prime Handle" for 2 platinum. (warframe.market)"#,
        );
        assert_eq!(
            got,
            Some(("buy".into(), "Sarofang Prime Handle".into(), 2, 1))
        );

        let zh = parse_wm_trade_inquiry(r#"你好，我想购买："沙罗之牙 Prime 握柄" 2 白金 x2"#);
        assert_eq!(
            zh,
            Some(("buy".into(), "沙罗之牙 Prime 握柄".into(), 2, 2))
        );

        let sell = parse_wm_trade_inquiry("I would like to sell [Serration] for 15p");
        assert_eq!(sell, Some(("sell".into(), "Serration".into(), 15, 1)));
    }

    #[test]
    fn record_syncs_trade_entries_and_asset_points_indexes() {
        let store = crate::store::Store::open(std::path::Path::new(":memory:")).unwrap();
        let mut initial = crate::domain::Dataset::default();
        initial.trades.push(crate::domain::Trade {
            id: "manual-chat-1".into(),
            ts: "2026-11-01T10:00:00.000Z".into(),
            item_id: "/Lotus/A".into(),
            name: "Item A".into(),
            side: "sale".into(),
            quantity: 1,
            platinum: 40,
            partner: "BuyerA".into(),
            category: "chat-confirmed".into(),
        });
        store.save(&initial).unwrap();
        let payload = serde_json::json!({
            "id": "game-trade-1",
            "accountScope": "legacy-unassigned",
            "capturedAt": "2026-11-01T10:01:00.000Z",
            "partner": "BuyerA",
            "kind": "sale",
            "complete": true,
            "platinum": 40,
            "sent": [{"itemId": "/Lotus/A", "quantity": 1, "rawDisplayName": "Item A", "rank": null, "rankKnown": true}],
            "received": [{"itemId": "/AF_Special/Platinum", "quantity": 40, "rawDisplayName": "Platinum", "rank": null, "rankKnown": true}]
        });
        assert!(record(
            &store,
            "legacy-unassigned",
            "game-trade-1",
            "trade",
            &payload,
            "2026-11-01T10:01:00.000Z"
        )
        .unwrap());
        let trade_rows: i64 = store
            .db
            .query_row("SELECT COUNT(*) FROM trade_entries", [], |r| r.get(0))
            .unwrap();
        let point_rows: i64 = store
            .db
            .query_row("SELECT COUNT(*) FROM asset_points", [], |r| r.get(0))
            .unwrap();
        assert_eq!(trade_rows, 0);
        assert_eq!(point_rows, 1);
    }

    #[test]
    fn one_sided_trade_does_not_roll_back_record_and_vanish() {
        let catalog = crate::collection::catalog().unwrap();
        let recv_only_lines = vec![
            "Dialog.lua: Dialog::CreateOkCancel(description=Are you sure you want to accept this trade? You are offering".into(),
            "and will receive from Clanmate the following:".into(),
            "Platinum x 10, title= leftItem=/Menu/Confirm_Item_Ok".into(),
        ];
        let recv_only = parse_trade(
            "one-sided-rx".into(),
            "legacy-unassigned".into(),
            &recv_only_lines,
            &catalog,
            "2026-11-01T10:00:00Z".into(),
        );
        assert!(!recv_only.complete);
        assert!(recv_only.sent.is_empty());
        assert_eq!(recv_only.received.len(), 1);

        let send_only_lines = vec![
            "Dialog.lua: Dialog::CreateOkCancel(description=Are you sure you want to accept this trade? You are offering".into(),
            "Platinum x 10".into(),
            "and will receive from Clanmate the following:, title= leftItem=/Menu/Confirm_Item_Ok".into(),
        ];
        let send_only = parse_trade(
            "one-sided-tx".into(),
            "legacy-unassigned".into(),
            &send_only_lines,
            &catalog,
            "2026-11-01T10:05:00Z".into(),
        );
        assert!(!send_only.complete);
        assert_eq!(send_only.sent.len(), 1);
        assert!(send_only.received.is_empty());

        let store = crate::store::Store::open(std::path::Path::new(":memory:")).unwrap();
        for finished in [&recv_only, &send_only] {
            let recorded = record(
                &store,
                "legacy-unassigned",
                &finished.id,
                "trade",
                &serde_json::to_value(finished).unwrap(),
                &finished.captured_at,
            );
            assert_eq!(recorded, Ok(true));
        }

        let confirmed_rows: i64 = store
            .db
            .query_row("SELECT COUNT(*) FROM confirmed_game_events", [], |r| r.get(0))
            .unwrap();
        assert_eq!(confirmed_rows, 2);
        let data = store.load().unwrap();
        assert_eq!(data.general_data_points.len(), 2);
        assert!(data.exchanges.is_empty());
    }

    #[test]
    fn disk_recovery_before_live_preserves_trade_confirmation_order_without_duplicates() {
        let mut parser = Parser::default();
        let mut dedup = dbwin_log::LineDeduplicator::new(4096);
        let at = chrono::Utc::now();
        let open_line = "Dialog.lua: Dialog::CreateOkCancel(description=Are you sure you want to accept this trade? You are offering Platinum x 10 and will receive from Alice the following: Serration, title= leftItem=/Menu/Confirm_Item_Ok";
        let success_line = "Dialog.lua: Dialog::CreateOk(description=The trade was successful!, title= leftItem=/Menu/Confirm_Item_Ok";

        dedup.clear_disk_fed();
        let ev1 = feed_disk_line(&mut parser, &mut dedup, open_line, 10, at);
        assert!(ev1.is_empty());
        let live_batch = vec![
            dbwin_log::LiveLine { seq: 1, pid: 1, text: open_line.to_string() },
            dbwin_log::LiveLine { seq: 2, pid: 1, text: success_line.to_string() },
        ];
        let ev2 = feed_live_lines(&mut parser, &mut dedup, &live_batch, at);
        dedup.clear_disk_fed();
        assert_eq!(ev2.len(), 1);
    }

    #[test]
    fn parse_wm_trade_inquiry_handles_unicode_case_fold_and_p_x_words() {
        assert_eq!(parse_wm_trade_inquiry("İwant to buy"), None);
        assert_eq!(
            parse_wm_trade_inquiry("İwant to buy：\"Torid\" 10p"),
            Some(("buy".into(), "Torid".into(), 10, 1))
        );
        assert_eq!(
            parse_wm_trade_inquiry("KKKKKKK想要 want to buy [Serration] 15p"),
            Some(("buy".into(), "Serration".into(), 15, 1))
        );
        assert_eq!(
            parse_wm_trade_inquiry(r#"Hi! I want to buy: "Wisp Prime Chassis" price 15p"#),
            Some(("buy".into(), "Wisp Prime Chassis".into(), 15, 1))
        );
        assert_eq!(
            parse_wm_trade_inquiry(r#"I want to buy [Serration] please 20p"#),
            Some(("buy".into(), "Serration".into(), 20, 1))
        );
        assert_eq!(
            parse_wm_trade_inquiry(r#"Hi! I want to buy: "Mesa Prime Set" (PC) 65p"#),
            Some(("buy".into(), "Mesa Prime Set".into(), 65, 1))
        );
        assert_eq!(
            parse_wm_trade_inquiry(
                r#"Hi! I want to buy: "Serration" for 100 platinum (max rank) x2"#
            ),
            Some(("buy".into(), "Serration".into(), 100, 2))
        );
        assert_eq!(
            parse_wm_trade_inquiry(r#"Hi! I want to buy: "Arcane Energize" for 50p thx x3"#),
            Some(("buy".into(), "Arcane Energize".into(), 50, 3))
        );
        assert_eq!(
            parse_wm_trade_inquiry(
                r#"Hi! I want to buy: x4 "Axi A10 Relic (Radiant)" for 25 platinum. (warframe.market)"#
            ),
            Some(("buy".into(), "Axi A10 Relic (Radiant)".into(), 25, 4))
        );
    }

    #[test]
    fn trade_whisper_dedupe_keeps_distinct_partners_and_dedupes_unpartnered_ocr() {
        let mut cache: BTreeMap<String, Vec<(Option<String>, Instant)>> = BTreeMap::new();
        let t0 = Instant::now();
        let key = "acct:buy:serration:15:1".to_string();

        // Game-log whisper from Alice arrives first, followed by unpartnered OCR of the same whisper.
        assert!(!should_dedupe_trade_whisper(&mut cache, key.clone(), Some("Alice"), t0));
        assert!(should_dedupe_trade_whisper(&mut cache, key.clone(), None, t0 + Duration::from_secs(1)));

        // Distinct buyer Bob for the identical item/price/quantity must NOT be suppressed.
        assert!(!should_dedupe_trade_whisper(&mut cache, key.clone(), Some("Bob"), t0 + Duration::from_secs(2)));
        assert!(should_dedupe_trade_whisper(&mut cache, key.clone(), Some("alice"), t0 + Duration::from_secs(3)));

        // If unpartnered OCR arrives slightly before partnered game-log, Alice is deduped and promoted
        // so subsequent distinct buyer Carol still passes.
        let key2 = "acct:sell:continuity:20:1".to_string();
        assert!(!should_dedupe_trade_whisper(&mut cache, key2.clone(), None, t0));
        assert!(should_dedupe_trade_whisper(&mut cache, key2.clone(), Some("Alice"), t0 + Duration::from_secs(1)));
        assert!(!should_dedupe_trade_whisper(&mut cache, key2.clone(), Some("Carol"), t0 + Duration::from_secs(2)));

        // Expired entries (> 45s) do not suppress future whispers.
        assert!(!should_dedupe_trade_whisper(&mut cache, key, Some("Alice"), t0 + Duration::from_secs(50)));
    }
}
