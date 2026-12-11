//! Normalize account inventory without retaining private account identifiers or raw payloads.
use crate::collection::{
    Catalog, MasteryAccount, MasteryProgress, PendingRecipeEntry, PlayerProfile, ProgenitorBonus,
    Snapshot,
};
use serde_json::Value;
use std::{collections::BTreeMap, path::Path};
const LIMIT: usize = 16 * 1024 * 1024;
fn parse_completion_date_iso(value: &Value) -> Option<String> {
    let inner = value.get("$date").unwrap_or(value);
    let raw_num = if let Some(nl) = inner.get("$numberLong") {
        nl.as_str()
            .and_then(|s| s.parse::<i64>().ok())
            .or_else(|| nl.as_i64())?
    } else if let Some(s) = inner.as_str() {
        if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(s) {
            return Some(dt.to_rfc3339());
        }
        s.parse::<i64>().ok()?
    } else {
        inner.as_i64()?
    };
    if raw_num < 0 {
        return None;
    }
    let ms = if raw_num < 100_000_000_000 {
        raw_num.checked_mul(1000)?
    } else {
        raw_num
    };
    chrono::DateTime::from_timestamp_millis(ms).map(|dt| dt.to_rfc3339())
}
fn counts_from_entries(entries: &[PendingRecipeEntry]) -> BTreeMap<String, u64> {
    let mut counts = BTreeMap::new();
    for entry in entries {
        *counts.entry(entry.item_type.clone()).or_insert(0) += 1;
    }
    counts
}
fn pending_recipe_entries(value: &Value) -> Option<Vec<PendingRecipeEntry>> {
    let rows = value.get("PendingRecipes")?.as_array()?;
    if rows.len() > 10000 { return None; }
    let mut entries = Vec::with_capacity(rows.len());
    for row in rows {
        let id = row.get("ItemType")?.as_str()?;
        if !id.starts_with("/Lotus/") || id.len() > 512 { return None; }
        let completion_at = row.get("CompletionDate").and_then(parse_completion_date_iso);
        entries.push(PendingRecipeEntry {
            item_type: id.to_owned(),
            completion_at,
        });
    }
    Some(entries)
}
fn pending_recipe_counts(value: &Value) -> Option<BTreeMap<String, u64>> {
    pending_recipe_entries(value).map(|rows| counts_from_entries(&rows))
}

#[cfg(test)]
mod pending_recipe_tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn preserves_unknown_and_empty_queue() {
        assert_eq!(pending_recipe_counts(&json!({})), None);
        assert_eq!(pending_recipe_entries(&json!({})), None);
        assert_eq!(pending_recipe_counts(&json!({"PendingRecipes":[]})), Some(BTreeMap::new()));
        assert_eq!(pending_recipe_entries(&json!({"PendingRecipes":[]})), Some(Vec::new()));
        assert_eq!(pending_recipe_counts(&json!({"PendingRecipes":[{}]})), None);
        assert_eq!(pending_recipe_entries(&json!({"PendingRecipes":[{}]})), None);
    }
    #[test]
    fn counts_each_craft_even_after_completion_until_claimed() {
        let raw = json!({"PendingRecipes":[{"ItemType":"/Lotus/Test/Blueprint","CompletionDate":0},{"ItemType":"/Lotus/Test/Blueprint","CompletionDate":9999999999_i64}]});
        assert_eq!(pending_recipe_counts(&raw).unwrap()["/Lotus/Test/Blueprint"], 2);
    }
    #[test]
    fn parses_completion_dates_across_formats_and_tolerates_missing_or_invalid() {
        let raw = json!({
            "PendingRecipes": [
                {"ItemType": "/Lotus/Test/MongoNested", "CompletionDate": {"$date": {"$numberLong": "1775145600000"}}},
                {"ItemType": "/Lotus/Test/MongoInt", "CompletionDate": {"$date": 1775145600000_i64}},
                {"ItemType": "/Lotus/Test/DirectLong", "CompletionDate": {"$numberLong": "1775145600000"}},
                {"ItemType": "/Lotus/Test/Seconds", "CompletionDate": 1775145600},
                {"ItemType": "/Lotus/Test/EpochZero", "CompletionDate": 0},
                {"ItemType": "/Lotus/Test/Rfc3339", "CompletionDate": "2026-04-02T16:00:00Z"},
                {"ItemType": "/Lotus/Test/MissingDate"},
                {"ItemType": "/Lotus/Test/InvalidDate", "CompletionDate": "not-a-date"},
                {"ItemType": "/Lotus/Test/NegativeDate", "CompletionDate": -5}
            ]
        });
        let entries = pending_recipe_entries(&raw).unwrap();
        assert_eq!(entries.len(), 9);
        assert_eq!(
            chrono::DateTime::parse_from_rfc3339(entries[0].completion_at.as_deref().unwrap()).unwrap().timestamp_millis(),
            1775145600000
        );
        assert_eq!(entries[0].completion_at, entries[1].completion_at);
        assert_eq!(entries[0].completion_at, entries[2].completion_at);
        assert_eq!(entries[0].completion_at, entries[3].completion_at);
        assert_eq!(
            chrono::DateTime::parse_from_rfc3339(entries[4].completion_at.as_deref().unwrap()).unwrap().timestamp_millis(),
            0
        );
        assert_eq!(
            chrono::DateTime::parse_from_rfc3339(entries[5].completion_at.as_deref().unwrap()).unwrap().timestamp_millis(),
            1775145600000
        );
        assert_eq!(entries[6].completion_at, None);
        assert_eq!(entries[7].completion_at, None);
        assert_eq!(entries[8].completion_at, None);
    }
    #[test]
    fn collection_validate_rejects_invalid_pending_entry_completion_at() {
        let mut s = Snapshot {
            schema_version: 1,
            captured_at: "2026-10-23T00:00:00Z".into(),
            source: "test".into(),
            pending_recipe_entries: Some(vec![PendingRecipeEntry {
                item_type: "/Lotus/Test/Blueprint".into(),
                completion_at: Some("not-rfc3339".into()),
            }]),
            ..Default::default()
        };
        let c = Catalog { items: vec![] };
        assert!(crate::collection::validate(&s, &c).is_err());
        s.pending_recipe_entries.as_mut().unwrap()[0].completion_at =
            Some("2026-10-23T00:00:00Z".into());
        assert!(crate::collection::validate(&s, &c).is_ok());
    }
}
const REQUIRED: &[&str] = &[
    "MiscItems",
    "XPInfo",
    "Suits",
    "LongGuns",
    "Pistols",
    "Melee",
];
const EQUIPMENT: &[&str] = &[
    "Suits",
    "LongGuns",
    "Pistols",
    "Melee",
    "Sentinels",
    "SentinelWeapons",
    "SpaceSuits",
    "SpaceGuns",
    "SpaceMelee",
    "KubrowPets",
    "MoaPets",
    "Hoverboards",
    "MechSuits",
    "SpecialItems",
    "OperatorAmps",
    "CrewShipHarnesses",
    "Upgrades",
];
fn unranked_equipment_counts(value: &Value, catalog: &Catalog) -> BTreeMap<String, Option<u64>> {
    let mut out: BTreeMap<String, Option<u64>> = BTreeMap::new();
    for (group, category) in [
        ("Suits", "warframe"),
        ("LongGuns", "primary"),
        ("Pistols", "secondary"),
        ("Melee", "melee"),
        ("Sentinels", "sentinel"),
        ("SentinelWeapons", "sentinelweapon"),
    ] {
        let rows = match value.get(group) {
            Some(Value::Array(rows)) => rows.as_slice(),
            None | Some(Value::Null)
                if crate::collection::OPTIONAL_PROGRESSION_OWNED_GROUPS.contains(&group) =>
            {
                for item in catalog.items.iter().filter(|i| i.category == category) {
                    out.entry(item.id.clone()).or_insert(Some(0));
                }
                continue;
            }
            _ => continue,
        };
        for item in catalog.items.iter().filter(|i| i.category == category) {
            out.entry(item.id.clone()).or_insert(Some(0));
        }
        for row in rows {
            let Some(id) = row["ItemType"].as_str() else {
                continue;
            };
            let entry = out.entry(id.into()).or_insert(Some(0));
            let xp = match row.get("XP") {
                None | Some(Value::Null) => Some(0),
                Some(v) => numeric(v),
            };
            let polarized = match row.get("Polarized") {
                None | Some(Value::Null) => Some(0),
                Some(v) => numeric(v),
            };
            let has_focus_lens = match row.get("FocusLens") {
                None | Some(Value::Null) => Some(false),
                Some(Value::String(s)) => Some(!s.trim().is_empty()),
                Some(_) => None,
            };
            match (xp, polarized, has_focus_lens) {
                (Some(0), Some(0), Some(false)) => {
                    *entry = entry.and_then(|n| n.checked_add(1));
                }
                (Some(_), Some(_), Some(_)) => {}
                _ => *entry = None,
            }
        }
    }
    out
}
const STACKS: &[&str] = &[
    "MiscItems",
    "FusionTreasures",
    "RawUpgrades",
    "Recipes",
    "Consumables",
    "LevelKeys",
    "FlavourItems",
    "WeaponSkins",
];
// Export schema field names only, never account values or item contents.
pub fn missing_owned_groups(value:&Value)->Vec<&'static str>{
    EQUIPMENT.iter().chain(STACKS.iter()).copied().filter(|key|!value[*key].is_array()).collect()
}
fn add(counts: &mut BTreeMap<String, u64>, id: &str, n: u64) -> Result<(), String> {
    if !id.starts_with("/Lotus/") || id.len() > 512 {
        return Err(crate::i18n_error::code("INV_ITEM_TYPE_INVALID"));
    }
    let value = counts.entry(id.into()).or_default();
    *value = value
        .checked_add(n)
        .filter(|n| *n <= 1_000_000_000)
        .ok_or_else(|| crate::i18n_error::code("INV_QUANTITY_EXCEEDED"))?;
    Ok(())
}
fn numeric(v: &Value) -> Option<u64> {
    v.as_u64().or_else(|| v.as_str()?.parse().ok())
}
fn upgrade_counts_by_rank(value: &Value) -> Result<Option<BTreeMap<String, Option<BTreeMap<u32, u64>>>>, String> {
    let (Some(raw), Some(upgraded)) = (value["RawUpgrades"].as_array(), value["Upgrades"].as_array()) else {
        return Ok(None);
    };
    let mut result: BTreeMap<String, Option<BTreeMap<u32, u64>>> = BTreeMap::new();
    for (entries, stacked) in [(raw, true), (upgraded, false)] {
        for entry in entries {
            let id = entry["ItemType"].as_str().ok_or_else(|| crate::i18n_error::code("INV_MOD_TYPE_MISSING"))?;
            let count = if stacked { entry.get("ItemCount").and_then(numeric).ok_or_else(|| crate::i18n_error::code("INV_MOD_COUNT_MISSING"))? } else { 1 };
            let rank = match entry.get("UpgradeFingerprint") {
                None | Some(Value::Null) => Some(0),
                Some(Value::String(s)) if s.is_empty() => Some(0),
                Some(Value::String(s)) => serde_json::from_str::<Value>(s).ok().filter(Value::is_object).and_then(|fp| {
                    match fp.get("lvl") { None => Some(0), Some(v) => v.as_u64().filter(|n| *n <= 100).map(|n| n as u32) }
                }),
                _ => None,
            };
            let ranks = result.entry(id.into()).or_insert_with(|| Some(BTreeMap::new()));
            if let Some(rank) = rank {
                if let Some(ranks) = ranks {
                    let n = ranks.entry(rank).or_default();
                    *n = n.checked_add(count).filter(|n| *n <= 1_000_000_000).ok_or_else(|| crate::i18n_error::code("INV_MOD_COUNT_EXCEEDED"))?;
                }
            } else { *ranks = None; }
        }
    }
    Ok(Some(result))
}
fn optional_number(value: &Value, key: &str) -> Result<Option<u64>, String> {
    match value.get(key).filter(|v| !v.is_null()) {
        None => Ok(None),
        Some(v) => numeric(v)
            .map(Some)
            .ok_or_else(|| crate::i18n_error::with_params("INV_ACCOUNT_FIELD_INVALID", serde_json::json!({ "field": key }))),
    }
}
fn intrinsic_progress(value: &Value, keys: &[&str]) -> Result<Option<MasteryProgress>, String> {
    let skills = match value.get("PlayerSkills") {
        None | Some(Value::Null) => None,
        Some(v) if v.is_object() => Some(v),
        Some(_) => return Err(crate::i18n_error::code("INV_INTRINSICS_INVALID")),
    };
    let mut sum = 0;
    if let Some(skills) = skills {
        for key in keys {
            match optional_number(skills, key)? {
                Some(n) if n <= 10 => sum += n as u32,
                Some(_) => return Err(crate::i18n_error::code("INV_INTRINSICS_RANK_EXCEEDED")),
                None => {}
            }
        }
    }
    Ok(Some(MasteryProgress {
        current: sum,
        max: keys.len() as u32 * 10,
    }))
}
const INNATE_PROGENITOR_UPGRADE_TYPE: &str =
    "/Lotus/Weapons/Grineer/KuvaLich/Upgrades/InnateDamageRandomMod";
const PROGENITOR_MAX_ROLL: f64 = 1_073_741_823.0; // 0x3FFFFFFF
const PROGENITOR_UPPER_BOUND: f64 = 1_073_741_824.0; // 0x40000000

fn progenitor_element(tag: &str) -> Option<&'static str> {
    match tag {
        "InnateImpactDamage" => Some("Impact"),
        "InnateHeatDamage" => Some("Heat"),
        "InnateFreezeDamage" => Some("Cold"),
        "InnateElectricityDamage" => Some("Electricity"),
        "InnateToxinDamage" => Some("Toxin"),
        "InnateMagDamage" => Some("Magnetic"),
        "InnateRadDamage" => Some("Radiation"),
        _ => None,
    }
}

fn parse_progenitor_bonus(entry: &Value, item_id: &str) -> Option<ProgenitorBonus> {
    if let Some(upgrade_type) = entry.get("UpgradeType").filter(|v| !v.is_null()) {
        if upgrade_type.as_str() != Some(INNATE_PROGENITOR_UPGRADE_TYPE) {
            return None;
        }
    }
    let fp_str = entry.get("UpgradeFingerprint")?.as_str()?;
    if fp_str.trim().is_empty() || fp_str.len() > 16_384 {
        return None;
    }
    let fp: Value = serde_json::from_str(fp_str).ok()?;
    let fp_obj = fp.as_object()?;
    if let Some(compat) = fp_obj.get("compat").filter(|v| !v.is_null()) {
        if compat.as_str() != Some(item_id) {
            return None;
        }
    }
    let buffs = fp_obj.get("buffs")?.as_array()?;
    if buffs.len() != 1 {
        return None;
    }
    let buff = buffs[0].as_object()?;
    let element = progenitor_element(buff.get("Tag")?.as_str()?)?;
    let raw_value = buff.get("Value")?.as_f64()?;
    if !raw_value.is_finite()
        || !(0.0..=PROGENITOR_UPPER_BOUND).contains(&raw_value)
        || raw_value.fract() != 0.0
    {
        return None;
    }
    let pct = (25.0 + 35.0 * raw_value / PROGENITOR_MAX_ROLL).min(60.0);
    let rounded = ((pct * 10.0).round() / 10.0).clamp(25.0, 60.0);
    Some(ProgenitorBonus {
        element: element.to_owned(),
        percent: rounded,
    })
}

fn progenitor_bonuses(value: &Value) -> BTreeMap<String, Vec<ProgenitorBonus>> {
    let mut out: BTreeMap<String, Vec<ProgenitorBonus>> = BTreeMap::new();
    for group in ["LongGuns", "Pistols", "Melee", "SpaceGuns"] {
        let Some(rows) = value.get(group).and_then(Value::as_array) else {
            continue;
        };
        for entry in rows {
            let Some(id) = entry.get("ItemType").and_then(Value::as_str) else {
                continue;
            };
            if !id.starts_with("/Lotus/") || id.len() > 512 {
                continue;
            }
            if let Some(bonus) = parse_progenitor_bonus(entry, id) {
                out.entry(id.to_owned()).or_default().push(bonus);
            }
        }
    }
    for rows in out.values_mut() {
        rows.sort_by(|a, b| {
            b.percent
                .total_cmp(&a.percent)
                .then_with(|| a.element.cmp(&b.element))
        });
    }
    out
}

fn mongo_date_iso(value: &Value) -> Option<String> {
    let ms = value
        .get("$date")
        .and_then(|d| {
            d.get("$numberLong")
                .and_then(Value::as_str)
                .and_then(|s| s.parse::<i64>().ok())
                .or_else(|| d.as_i64())
        })
        .or_else(|| value.as_i64())?;
    chrono::DateTime::from_timestamp_millis(ms).map(|dt| dt.to_rfc3339())
}

fn safe_tag(raw: &str, max_len: usize) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > max_len
        || trimmed.chars().any(|c| c.is_control())
    {
        return None;
    }
    Some(trimmed.to_owned())
}

const NEW_STRANGE_QUEST_KEY: &str = "/Lotus/Types/Keys/DragonQuest/DragonQuestKeyChain";

fn parse_simaris_daily_task(info: &Value) -> Option<crate::collection::SimarisDailyTask> {
    let scans = info
        .get("ScansRequired")
        .and_then(numeric)
        .and_then(|n| u32::try_from(n).ok())
        .filter(|n| *n > 0)?;
    let reward_standing = info.get("RewardStanding").and_then(numeric).unwrap_or(0);
    Some(crate::collection::SimarisDailyTask {
        scans_required: scans,
        reward_standing,
    })
}

fn oid_or_str(value: &Value) -> Option<&str> {
    value
        .as_str()
        .or_else(|| value.get("$oid").and_then(Value::as_str))
        .or_else(|| value.get("oid").and_then(Value::as_str))
        .or_else(|| value.get("OID").and_then(Value::as_str))
}

fn extract_activity_id(value: &Value, max_len: usize) -> Option<String> {
    if value.get("$date").is_some() {
        return None;
    }
    if let Some(s) = oid_or_str(value) {
        return safe_tag(s, max_len);
    }
    for key in [
        "SortieId",
        "sortieId",
        "LiteSortieId",
        "liteSortieId",
        "_id",
        "Id",
        "id",
        "Tag",
        "tag",
    ] {
        if let Some(s) = value.get(key).and_then(oid_or_str) {
            if let Some(clean) = safe_tag(s, max_len) {
                return Some(clean);
            }
        }
    }
    None
}

fn oid_timestamp_iso(id: &str) -> Option<String> {
    if id.len() != 24 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let seconds = i64::from_str_radix(&id[..8], 16).ok()?;
    if !(1_356_998_400..=4_102_444_800).contains(&seconds) {
        return None;
    }
    chrono::DateTime::from_timestamp(seconds, 0).map(|dt| dt.to_rfc3339())
}

fn collect_recent_activity_ids(value: &Value, keys: &[&str], cap: usize) -> Vec<String> {
    let mut out = Vec::new();
    for key in keys {
        let Some(arr) = value.get(*key).and_then(Value::as_array) else {
            continue;
        };
        let start = arr.len().saturating_sub(cap);
        for item in &arr[start..] {
            if let Some(tag) = extract_activity_id(item, 128) {
                if !out.contains(&tag) {
                    if out.len() >= cap {
                        out.remove(0);
                    }
                    out.push(tag);
                }
            }
        }
    }
    out
}

fn parse_sortie_reward_entry(value: &Value, keys: &[&str]) -> (Option<String>, Option<String>) {
    for key in keys {
        let Some(raw) = value.get(*key) else {
            continue;
        };
        if raw.is_null() {
            continue;
        }
        let target = raw
            .as_array()
            .and_then(|arr| arr.last())
            .unwrap_or(raw);
        let reward_id = extract_activity_id(target, 128);
        let explicit_at = target
            .get("Date")
            .or_else(|| target.get("date"))
            .or_else(|| target.get("Timestamp"))
            .or_else(|| target.get("timestamp"))
            .and_then(mongo_date_iso)
            .or_else(|| mongo_date_iso(target))
            .or_else(|| mongo_date_iso(raw));
        let reward_at = explicit_at.or_else(|| reward_id.as_deref().and_then(oid_timestamp_iso));
        if reward_id.is_some() || reward_at.is_some() {
            return (reward_id, reward_at);
        }
    }
    (None, None)
}

fn parse_activity(value: &Value, captured_at: &str) -> Option<crate::collection::ActivityProgressSnapshot> {
    let daily_focus_remaining = value
        .get("DailyFocus")
        .and_then(numeric)
        .filter(|n| *n <= 10_000_000);

    let completed_sorties = collect_recent_activity_ids(value, &["CompletedSorties"], 128);
    let (last_sortie_reward_id, last_sortie_reward_at) =
        parse_sortie_reward_entry(value, &["LastSortieReward"]);

    let completed_lite_sorties = collect_recent_activity_ids(
        value,
        &["CompletedLiteSorties", "LiteSortiesCompleted", "CompletedArchonHunts"],
        128,
    );
    let (last_lite_sortie_reward_id, last_lite_sortie_reward_at) = parse_sortie_reward_entry(
        value,
        &["LastLiteSortieReward", "LiteSortieReward", "LastArchonHuntReward"],
    );

    let mut periodic_completions = Vec::new();
    if let Some(arr) = value.get("PeriodicMissionCompletions").and_then(Value::as_array) {
        let start = arr.len().saturating_sub(256);
        for entry in &arr[start..] {
            let Some(tag) = entry.get("tag").and_then(Value::as_str).and_then(|s| safe_tag(s, 128)) else {
                continue;
            };
            let Some(completed_at) = entry.get("date").and_then(mongo_date_iso) else {
                continue;
            };
            periodic_completions.push(crate::collection::PeriodicCompletion { tag, completed_at });
        }
    }

    let entrati_vault_count = value
        .get("EntratiVaultCountLastPeriod")
        .or_else(|| value.get("EntratiVaultCount"))
        .and_then(numeric)
        .and_then(|n| u32::try_from(n).ok())
        .filter(|n| *n <= 50);

    let entrati_vault_reset_at = value
        .get("EntratiVaultCountResetDate")
        .and_then(mongo_date_iso);

    let mut conquest_completed = Vec::new();
    for key in ["ConquestCompletedMissions", "EntratiLabConquestCompletedMissions", "Conquests"] {
        if let Some(arr) = value.get(key).and_then(Value::as_array) {
            for item in arr.iter().take(64) {
                if let Some(tag) = item
                    .as_str()
                    .or_else(|| item.get("Type").and_then(Value::as_str))
                    .and_then(|s| safe_tag(s, 128))
                {
                    if !conquest_completed.contains(&tag) {
                        conquest_completed.push(tag);
                    }
                }
            }
        }
    }

    let mut endless_xp = Vec::new();
    if let Some(arr) = value.get("EndlessXP").and_then(Value::as_array) {
        for entry in arr.iter().take(8) {
            let Some(category) = entry.get("Category").and_then(Value::as_str).and_then(|s| safe_tag(s, 64)) else {
                continue;
            };
            let earn = entry.get("Earn").and_then(numeric).unwrap_or(0);
            let claim = entry.get("Claim").and_then(numeric).unwrap_or(0);
            let expiry = entry.get("Expiry").and_then(mongo_date_iso);
            let rewards = entry.get("PendingRewards").and_then(Value::as_array);
            let tier_count = rewards.map(|r| r.len() as u32).unwrap_or(10);
            let completed_tiers = rewards
                .map(|rows| {
                    rows.iter()
                        .filter(|r| r.get("RequiredTotalXp").and_then(numeric).is_some_and(|req| earn >= req))
                        .count() as u32
                })
                .unwrap_or(0);
            endless_xp.push(crate::collection::EndlessXpProgress {
                category,
                earn,
                claim,
                expiry,
                tier_count,
                completed_tiers,
            });
        }
    }

    let (calendar_season, calendar_completed_day, calendar_completed_challenge_day) = value
        .get("CalendarProgress")
        .and_then(|cp| cp.get("SeasonProgress"))
        .map(|sp| {
            let season = sp
                .get("SeasonType")
                .and_then(Value::as_str)
                .and_then(|s| safe_tag(s, 64));
            let day = sp
                .get("LastCompletedDayIdx")
                .and_then(Value::as_i64)
                .and_then(|n| i32::try_from(n).ok());
            let challenge_day = sp
                .get("LastCompletedChallengeDayIdx")
                .and_then(Value::as_i64)
                .and_then(|n| i32::try_from(n).ok());
            (season, day, challenge_day)
        })
        .unwrap_or((None, None, None));

    let mut completed_season_challenges = Vec::new();
    let mut completed_season_challenge_ids = Vec::new();
    if let Some(arr) = value.get("SeasonChallengeHistory").and_then(Value::as_array) {
        let mut seen = std::collections::BTreeSet::new();
        let mut seen_ids = std::collections::BTreeSet::new();
        for entry in arr.iter().rev().take(512) {
            if let Some(ch) = entry
                .get("challenge")
                .and_then(Value::as_str)
                .and_then(|s| safe_tag(s, 128))
            {
                if seen.insert(ch.clone()) {
                    completed_season_challenges.push(ch);
                }
            }
            if let Some(id) = entry
                .get("id")
                .or_else(|| entry.get("_id"))
                .and_then(oid_or_str)
                .and_then(|s| safe_tag(s, 64))
            {
                if seen_ids.insert(id.clone()) {
                    completed_season_challenge_ids.push(id);
                }
            }
        }
    }

    let quest_rows = value.get("QuestKeys").and_then(Value::as_array);
    let quests_known = quest_rows.is_some();
    let mut completed_quest_set = std::collections::BTreeSet::new();
    if let Some(rows) = quest_rows {
        for row in rows.iter().take(512) {
            if row.get("Completed").and_then(Value::as_bool) != Some(true) {
                continue;
            }
            if let Some(key) = row
                .get("ItemType")
                .and_then(Value::as_str)
                .and_then(|s| safe_tag(s, 256))
            {
                completed_quest_set.insert(key);
            }
        }
    }
    let completed_quests: Vec<String> = completed_quest_set.iter().cloned().collect();

    let has_unlocked_steel_path_flag = value.get("HasUnlockedSteelPath").and_then(Value::as_bool);
    let node_intros = value.get("NodeIntrosCompleted").and_then(Value::as_array);
    let missions = value.get("Missions").and_then(Value::as_array);
    let has_hard_daily_completion = periodic_completions
        .iter()
        .any(|p| p.tag.starts_with("HardDaily"))
        || value
            .get("PeriodicMissionCompletions")
            .and_then(Value::as_array)
            .is_some_and(|arr| {
                arr.iter().rev().take(256).any(|entry| {
                    entry
                        .get("tag")
                        .and_then(Value::as_str)
                        .is_some_and(|t| t.starts_with("HardDaily"))
                })
            });
    let steel_path_unlocked = if has_unlocked_steel_path_flag == Some(true)
        || node_intros.is_some_and(|arr| {
            arr.iter()
                .any(|v| v.as_str() == Some("TeshinHardModeUnlocked"))
        })
        || missions.is_some_and(|arr| {
            arr.iter()
                .any(|row| row.get("Tier").and_then(numeric).is_some_and(|t| t > 0))
        })
        || has_hard_daily_completion
    {
        Some(true)
    } else if has_unlocked_steel_path_flag == Some(false)
        || node_intros.is_some()
        || missions.is_some()
    {
        Some(false)
    } else {
        None
    };

    let new_strange_completed = completed_quest_set.contains(NEW_STRANGE_QUEST_KEY);
    let simaris_daily_available = if quests_known && !new_strange_completed {
        None
    } else {
        value
            .get("LibraryAvailableDailyTaskInfo")
            .and_then(parse_simaris_daily_task)
            .or_else(|| {
                value
                    .get("LibraryActiveDailyTaskInfo")
                    .and_then(parse_simaris_daily_task)
            })
    };

    let mut recent_vendor_purchases = Vec::new();
    if let Some(vendors) = value.get("RecentVendorPurchases").and_then(Value::as_array) {
        for vendor in vendors.iter().take(32) {
            let Some(vendor_type) = vendor
                .get("VendorType")
                .and_then(Value::as_str)
                .filter(|s| s.starts_with("/Lotus/"))
                .and_then(|s| safe_tag(s, 256))
            else {
                continue;
            };
            if let Some(history) = vendor.get("PurchaseHistory").and_then(Value::as_array) {
                for row in history.iter().take(32) {
                    let Some(item_id) = row
                        .get("ItemId")
                        .and_then(Value::as_str)
                        .and_then(|s| safe_tag(s, 256))
                    else {
                        continue;
                    };
                    let num_purchased = row.get("NumPurchased").and_then(numeric).unwrap_or(1);
                    let expiry = row.get("Expiry").and_then(mongo_date_iso);
                    recent_vendor_purchases.push(crate::collection::VendorPurchaseRecord {
                        vendor_type: vendor_type.clone(),
                        item_id,
                        num_purchased,
                        expiry,
                    });
                }
            }
        }
    }

    Some(crate::collection::ActivityProgressSnapshot {
        captured_at: captured_at.to_owned(),
        daily_focus_remaining,
        completed_sorties,
        last_sortie_reward_id,
        last_sortie_reward_at,
        completed_lite_sorties,
        last_lite_sortie_reward_id,
        last_lite_sortie_reward_at,
        periodic_completions,
        entrati_vault_count,
        entrati_vault_reset_at,
        conquest_completed,
        endless_xp,
        calendar_season,
        calendar_completed_day,
        calendar_completed_challenge_day,
        completed_season_challenges,
        completed_season_challenge_ids,
        simaris_daily_available,
        recent_vendor_purchases,
        quests_known,
        completed_quests,
        steel_path_unlocked,
    })
}

fn sync_time(value: &Value) -> Option<String> {
    let sync = &value["LastInventorySync"];
    let oid = sync
        .as_str()
        .or_else(|| sync["$oid"].as_str())
        .or_else(|| sync["oid"].as_str())
        .or_else(|| sync["OID"].as_str())?;
    if oid.len() != 24 || !oid.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let seconds = i64::from_str_radix(&oid[..8], 16).ok()?;
    Some(chrono::DateTime::from_timestamp(seconds, 0)?.to_rfc3339())
}
pub fn from_value(
    value: &Value,
    catalog: &Catalog,
    previous: Option<&Snapshot>,
    source: &str,
    fallback_time: &str,
) -> Result<Snapshot, String> {
    let account_scope=crate::account_scope::from_value(value)?;
    for field in ["InventoryJson", "InventoryJSON"] {
        if let Some(inner) = value.get(field) {
            if let Some(text) = inner.as_str() {
                if text.len() > LIMIT {
                    return Err(crate::i18n_error::code("ACCOUNT_INVENTORY_TOO_LARGE"));
                }
                let inner: Value = serde_json::from_str(text).map_err(|_| crate::i18n_error::code("ACCOUNT_INVENTORY_JSON_INVALID"))?;
                if inner.get("InventoryJson").is_some() || inner.get("InventoryJSON").is_some() {
                    return Err(crate::i18n_error::code("ACCOUNT_WRAPPER_INVALID"));
                }
                let mut out=from_value(&inner,catalog,None,source,fallback_time)?;
                out.account_scope=account_scope.or(out.account_scope);
                if let Some(old)=previous.filter(|old|old.account_scope==out.account_scope){out.favorites=old.favorites.clone();}
                return Ok(out);
            }
            if inner.is_object() {
                let mut out=from_value(inner,catalog,None,source,fallback_time)?;
                out.account_scope=account_scope.or(out.account_scope);
                if let Some(old)=previous.filter(|old|old.account_scope==out.account_scope){out.favorites=old.favorites.clone();}
                return Ok(out);
            }
        }
    }
    if !value.is_object()
        || value.get("LastInventorySync").is_none()
        || REQUIRED.iter().any(|k| !value[*k].is_array())
    {
        return Err(crate::i18n_error::code("INV_STRUCTURE_INCOMPLETE"));
    }
    let captured_at = sync_time(value).unwrap_or_else(|| fallback_time.to_owned());
    if chrono::DateTime::parse_from_rfc3339(&captured_at).is_err() {
        return Err(crate::i18n_error::code("INV_TIME_INVALID"));
    }
    let missing_groups: Vec<String> = missing_owned_groups(value)
        .into_iter()
        .map(str::to_owned)
        .collect();
    let complete = missing_groups
        .iter()
        .all(|g| crate::collection::OPTIONAL_PROGRESSION_OWNED_GROUPS.contains(&g.as_str()));
    let pending_entries = pending_recipe_entries(value);
    let pending_counts = pending_entries.as_deref().map(counts_from_entries);
    let mut out = Snapshot {
        account_scope,
        missing_owned_groups: missing_groups,
        pending_recipes: pending_counts,
        pending_recipe_entries: pending_entries,
        schema_version: 1,
        rivens: Some(crate::riven_inventory::normalize(value)),
        captured_at,
        source: source.to_owned(),
        complete,
        mastery_rank: optional_number(value, "PlayerLevel")?
            .map(|n| u32::try_from(n).unwrap_or(u32::MAX)),
        credits: optional_number(value, "RegularCredits")?,
        player_profile: Some(PlayerProfile {
            name: value
                .get("DisplayName")
                .and_then(Value::as_str)
                .map(str::to_owned),
            platinum: optional_number(value, "PremiumCredits")?,
            endo: optional_number(value, "FusionPoints")?,
            ducats: None,
        }),
        mastery_account: Some(MasteryAccount {
            // XPInfo is the historical equipment ledger, independent of owned groups.
            ranks_complete: true,
            railjack: intrinsic_progress(
                value,
                &[
                    "LPS_TACTICAL",
                    "LPS_PILOTING",
                    "LPS_GUNNERY",
                    "LPS_ENGINEERING",
                    "LPS_COMMAND",
                ],
            )?,
            duviri: intrinsic_progress(
                value,
                &[
                    "LPS_DRIFT_COMBAT",
                    "LPS_DRIFT_OPPORTUNITY",
                    "LPS_DRIFT_RIDING",
                    "LPS_DRIFT_ENDURANCE",
                ],
            )?,
            // Total XP and star chart require the versioned node XP catalogue.
            // Equipment XP alone would misrepresent account progress.
            ..MasteryAccount::default()
        }),
        ..Snapshot::default()
    };
    if value["Affiliations"].is_array() || value.as_object().is_some_and(|o|o.keys().any(|k|k.starts_with("DailyAffiliation"))) {
        let mut standing = crate::collection::StandingSnapshot { captured_at: if matches!(source,"warframe-api-helper"|"game-memory") { fallback_time.to_owned() } else { out.captured_at.clone() }, ..Default::default() };
        for a in value["Affiliations"].as_array().into_iter().flatten() {
            let Some(tag) = a["Tag"].as_str().filter(|s|!s.is_empty()&&s.len()<=128&&s.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'_')) else {continue;};
            standing.affiliations.push(crate::collection::SyndicateStanding { tag:tag.into(), rank:a["Title"].as_i64().and_then(|r|i32::try_from(r).ok()).filter(|r|(-2..=10000).contains(r)), standing:a["Standing"].as_i64().filter(|n|(-1_000_000..=1_000_000_000).contains(n)) });
        }
        if let Some(obj) = value.as_object() {
            let mut daily_entries: Vec<(&String, u64)> = obj
                .iter()
                .filter_map(|(key, val)| {
                    if key.starts_with("DailyAffiliation")
                        && key.len() <= 64
                        && key
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b == b'_')
                    {
                        val.as_u64()
                            .filter(|n| *n <= 1_000_000)
                            .map(|n| (key, n))
                    } else {
                        None
                    }
                })
                .collect();
            daily_entries.sort_by(|a, b| a.0.cmp(b.0));
            for (key, n) in daily_entries.into_iter().take(32) {
                standing.daily_remaining.insert(key.clone(), n);
            }
        }
        out.standing=Some(standing);
    }
    let activity_captured_at = if matches!(source, "warframe-api-helper" | "game-memory") {
        fallback_time
    } else {
        out.captured_at.as_str()
    };
    out.activity = parse_activity(value, activity_captured_at);
    out.vendors=value.get("MyFrameVendors").and_then(|v|serde_json::from_value(v.clone()).ok());
    crate::account_mastery::complete(value, out.mastery_account.as_mut().unwrap());
    out.upgrade_counts_by_rank = upgrade_counts_by_rank(value)?;
    out.loose_unranked_mods = crate::collection::loose_mod_inventory::parse(value, out.upgrade_counts_by_rank.as_ref());
    out.mod_used_by = crate::collection::loose_mod_inventory::parse_used_by(value);
    out.progenitor_bonuses = Some(progenitor_bonuses(value));
    if let Some(old) = previous.filter(|old|old.account_scope==out.account_scope) {
        out.favorites = old.favorites.clone();
    }
    for field in STACKS {
        if let Some(entries) = value.get(*field) {
            let entries = entries.as_array().ok_or_else(|| crate::i18n_error::code("INV_LIST_INVALID"))?;
            for entry in entries {
                let id = entry["ItemType"].as_str().ok_or_else(|| crate::i18n_error::code("INV_ITEM_MISSING_TYPE"))?;
                let n = entry
                    .get("ItemCount")
                    .and_then(numeric)
                    .or_else(|| {
                        if *field == "FusionTreasures"
                            || *field == "FlavourItems"
                            || *field == "WeaponSkins"
                        {
                            Some(1)
                        } else {
                            None
                        }
                    })
                    .ok_or_else(|| crate::i18n_error::code("INV_ITEM_MISSING_COUNT"))?;
                add(
                    &mut out.counts,
                    id,
                    if *field == "Recipes" && n == 0 { 1 } else { n },
                )?;
            }
        }
    }
    out.unranked_equipment_counts=Some(unranked_equipment_counts(value,catalog));
    out.incarnon = Some(std::collections::BTreeSet::new());
    for field in EQUIPMENT {
        if let Some(entries) = value.get(*field) {
            for entry in entries.as_array().ok_or_else(|| crate::i18n_error::code("INV_EQUIP_LIST_INVALID"))? {
                let id = entry["ItemType"].as_str().ok_or_else(|| crate::i18n_error::code("INV_EQUIP_MISSING_TYPE"))?;
                add(&mut out.counts, id, 1)?;
                if *field == "OperatorAmps" {
                    let mut counted_mote_prism = false;
                    if let Some(parts) = entry.get("ModularParts").and_then(Value::as_array) {
                        for part in parts {
                            if let Some(part_id) = part.as_str() {
                                if part_id.starts_with("/Lotus/") && part_id.len() <= 512 {
                                    add(&mut out.counts, part_id, 1)?;
                                    if part_id == "/Lotus/Weapons/Sentients/OperatorAmplifiers/SentTrainingAmplifier/SentAmpTrainingBarrel" {
                                        counted_mote_prism = true;
                                    }
                                }
                            }
                        }
                    }
                    if id == "/Lotus/Weapons/Sentients/OperatorAmplifiers/SentTrainingAmplifier/OperatorTrainingAmpWeapon" && !counted_mote_prism {
                        add(
                            &mut out.counts,
                            "/Lotus/Weapons/Sentients/OperatorAmplifiers/SentTrainingAmplifier/SentAmpTrainingBarrel",
                            1,
                        )?;
                    }
                }
                if ["LongGuns", "Pistols", "Melee"].contains(field)
                    && entry["SkillTree"].as_str().is_some_and(|s| !s.trim().is_empty())
                {
                    out.incarnon.as_mut().unwrap().insert(id.to_owned());
                }
            }
        }
    }
    if let Some(ships) = value.get("Ships").and_then(Value::as_array) {
        for entry in ships {
            if let Some(id) = entry.get("ItemType").and_then(Value::as_str) {
                if id.starts_with("/Lotus/") && id.len() <= 512 {
                    add(&mut out.counts, id, 1)?;
                }
            }
        }
    }
    if let Some(profile) = &mut out.player_profile {
        // MiscItems is required and fully enumerated; absence means no ducats.
        profile.ducats = Some(
            out.counts
                .get("/Lotus/Types/Items/MiscItems/PrimeBucks")
                .copied()
                .unwrap_or(0),
        );
    }
    let xp_to_rank = |xp: u64, xp_per_rank: u32, max_rank: u32| -> u32 {
        let scale: u128 = if xp_per_rank == 200 { 1000 } else { 500 };
        let xp128 = xp as u128;
        let mut rank = 0u32;
        while rank < max_rank {
            let next = (rank + 1) as u128;
            if next * next * scale > xp128 {
                break;
            }
            rank += 1;
        }
        rank
    };
    let items: BTreeMap<_, _> = catalog.items.iter().map(|i| (i.id.as_str(), i)).collect();
    for entry in value["XPInfo"].as_array().unwrap() {
        let id = entry["ItemType"].as_str().ok_or_else(|| crate::i18n_error::code("INV_MASTERY_MISSING_TYPE"))?;
        let xp = entry.get("XP").and_then(numeric).ok_or_else(|| crate::i18n_error::code("INV_MASTERY_XP_INVALID"))?;
        if let Some(item) = items.get(id) {
            let rank = xp_to_rank(xp, item.xp_per_rank, item.max_rank);
            out.ranks
                .entry(id.into())
                .and_modify(|r| *r = (*r).max(rank))
                .or_insert(rank);
        }
    }
    if let Some(harnesses) = value.get("CrewShipHarnesses").and_then(Value::as_array) {
        for entry in harnesses {
            let Some(id) = entry.get("ItemType").and_then(Value::as_str) else {
                continue;
            };
            if !id.starts_with("/Lotus/") || id.len() > 512 {
                continue;
            }
            let xp = match entry.get("XP") {
                None | Some(Value::Null) => 0,
                Some(v) => numeric(v).ok_or_else(|| crate::i18n_error::code("INV_MASTERY_XP_INVALID"))?,
            };
            let (xp_per_rank, max_rank) = items
                .get(id)
                .map(|item| (item.xp_per_rank, item.max_rank))
                .unwrap_or((200, 30));
            let rank = xp_to_rank(xp, xp_per_rank, max_rank);
            out.ranks
                .entry(id.into())
                .and_modify(|r| *r = (*r).max(rank))
                .or_insert(rank);
        }
    }
    out.helminth = match value.get("InfestedFoundry") {
        None | Some(Value::Null) => Some(std::collections::BTreeSet::new()),
        Some(Value::Object(foundry)) => match foundry.get("ConsumedSuits") {
            None | Some(Value::Null) => Some(std::collections::BTreeSet::new()),
            Some(Value::Array(consumed)) => {
                let mut set = std::collections::BTreeSet::new();
                for entry in consumed {
                    if let Some(id) = entry["s"].as_str() {
                        if id.starts_with("/Lotus/") {
                            set.insert(id.to_owned());
                        }
                    }
                }
                Some(set)
            }
            Some(_) => None,
        },
        Some(_) => None,
    };
    out.archon_shard_frames = crate::collection::archon_inventory::parse(&value["Suits"]);
    out.archon_shards = out.archon_shard_frames.as_deref()
        .and_then(crate::collection::archon_inventory::equipped_types);
    crate::collection::validate(&out, catalog)?;
    Ok(out)
}
pub fn read_cache(path: &Path) -> Result<Value, String> {
    use std::io::Read;
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .map_err(|_| crate::i18n_error::code("INV_CACHE_READ_FAILED"))?
        .take((LIMIT + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| crate::i18n_error::code("INV_CACHE_READ_FAILED"))?;
    if bytes.len() > LIMIT {
        return Err(crate::i18n_error::code("INV_CACHE_TOO_LARGE"));
    }
    let start = bytes.strip_prefix(&[239, 187, 191]).unwrap_or(&bytes);
    if start.iter().find(|b| !b.is_ascii_whitespace()) != Some(&b'{') {
        bytes = decrypt(&bytes)?;
    }
    let plain = bytes.strip_prefix(&[239, 187, 191]).unwrap_or(&bytes);
    serde_json::from_slice(plain).map_err(|_| crate::i18n_error::code("INV_CACHE_JSON_INVALID"))
}
#[cfg(not(windows))]
fn decrypt(_: &[u8]) -> Result<Vec<u8>, String> {
    Err(crate::i18n_error::code("INV_CACHE_PLATFORM_UNSUPPORTED"))
}
#[cfg(windows)]
fn decrypt(input: &[u8]) -> Result<Vec<u8>, String> {
    use std::ffi::c_void;
    type Handle = *mut c_void;
    #[link(name = "bcrypt")]
    extern "system" {
        fn BCryptOpenAlgorithmProvider(
            out: *mut Handle,
            id: *const u16,
            provider: *const u16,
            flags: u32,
        ) -> i32;
        fn BCryptSetProperty(
            handle: Handle,
            property: *const u16,
            input: *const u8,
            len: u32,
            flags: u32,
        ) -> i32;
        fn BCryptGenerateSymmetricKey(
            handle: Handle,
            key: *mut Handle,
            object: *mut u8,
            object_len: u32,
            secret: *const u8,
            secret_len: u32,
            flags: u32,
        ) -> i32;
        fn BCryptDecrypt(
            key: Handle,
            input: *const u8,
            len: u32,
            padding: *mut c_void,
            iv: *mut u8,
            iv_len: u32,
            output: *mut u8,
            output_len: u32,
            written: *mut u32,
            flags: u32,
        ) -> i32;
        fn BCryptDestroyKey(key: Handle) -> i32;
        fn BCryptCloseAlgorithmProvider(handle: Handle, flags: u32) -> i32;
    }
    struct Algorithm(Handle);
    impl Drop for Algorithm {
        fn drop(&mut self) {
            unsafe {
                BCryptCloseAlgorithmProvider(self.0, 0);
            }
        }
    }
    struct Key(Handle);
    impl Drop for Key {
        fn drop(&mut self) {
            unsafe {
                BCryptDestroyKey(self.0);
            }
        }
    }
    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(Some(0)).collect()
    }
    fn check(status: i32) -> Result<(), String> {
        if status < 0 {
            Err(crate::i18n_error::code("INV_CACHE_DECRYPT_FAILED"))
        } else {
            Ok(())
        }
    }
    if input.is_empty() || input.len() % 16 != 0 {
        return Err(crate::i18n_error::code("INV_CACHE_LENGTH_INVALID"));
    }
    let key_bytes = [
        76, 69, 79, 45, 65, 76, 69, 67, 9, 69, 79, 45, 65, 76, 69, 67,
    ];
    let mut iv = [
        49, 50, 70, 71, 66, 51, 54, 45, 76, 69, 51, 45, 113, 61, 57, 0,
    ];
    unsafe {
        let mut algorithm = std::ptr::null_mut();
        check(BCryptOpenAlgorithmProvider(
            &mut algorithm,
            wide("AES").as_ptr(),
            std::ptr::null(),
            0,
        ))?;
        let algorithm = Algorithm(algorithm);
        let mode = wide("ChainingModeCBC");
        check(BCryptSetProperty(
            algorithm.0,
            wide("ChainingMode").as_ptr(),
            mode.as_ptr() as *const u8,
            (mode.len() * 2) as u32,
            0,
        ))?;
        let mut key = std::ptr::null_mut();
        check(BCryptGenerateSymmetricKey(
            algorithm.0,
            &mut key,
            std::ptr::null_mut(),
            0,
            key_bytes.as_ptr(),
            16,
            0,
        ))?;
        let key = Key(key);
        let mut output = vec![0u8; input.len()];
        let mut written = 0;
        check(BCryptDecrypt(
            key.0,
            input.as_ptr(),
            input.len() as u32,
            std::ptr::null_mut(),
            iv.as_mut_ptr(),
            16,
            output.as_mut_ptr(),
            output.len() as u32,
            &mut written,
            1,
        ))?;
        output.truncate(written as usize);
        Ok(output)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn raw() -> Value {
        json!({"LastInventorySync":{"$oid":"650000000000000000000000"},"MiscItems":[],"XPInfo":[],"Suits":[],"LongGuns":[],"Pistols":[],"Melee":[],"PlayerLevel":12,"RegularCredits":8000})
    }
    #[test]
    fn standing_keeps_missing_and_zero_distinct_and_dates_live_reads() {
        let mut v=raw(); let cat=crate::collection::catalog().unwrap();
        v["Affiliations"]=json!([{"Tag":"PerrinSyndicate","Title":-1,"Standing":-16000},{"Tag":"HexSyndicate","Title":5}]);
        v["DailyAffiliation"]=json!(0);
        v["DailyAffiliationHex"]=json!(-1);
        let out=from_value(&v,&cat,None,"warframe-api-helper","2026-10-24T12:00:00Z").unwrap();
        let s=out.standing.unwrap();assert_eq!(s.captured_at,"2026-10-24T12:00:00Z");
        assert_eq!(s.affiliations[0].standing,Some(-16000));assert_eq!(s.affiliations[1].standing,None);
        assert_eq!(s.daily_remaining.get("DailyAffiliation"),Some(&0));assert!(!s.daily_remaining.contains_key("DailyAffiliationHex"));
        let cached=from_value(&v,&cat,None,"alecaframe-cache","2026-10-24T12:00:00Z").unwrap();assert_ne!(cached.standing.unwrap().captured_at,"2026-10-24T12:00:00Z");
        assert!(from_value(&raw(),&cat,None,"test","2026-10-24T12:00:00Z").unwrap().standing.is_none());
    }
    #[test]
    fn installed_incarnon_survives_consumed_adapter() {
        let mut v=raw();
        v["Melee"]=json!([
            {"ItemType":"/Lotus/Weapons/Test/OkinaPrime","SkillTree":"01234"},
            {"ItemType":"/Lotus/Weapons/Test/Other","SkillTree":""}
        ]);
        let out=from_value(&v,&crate::collection::catalog().unwrap(),None,"test","2026-10-23T00:00:00Z").unwrap();
        let installed=out.incarnon.unwrap();
        assert!(installed.contains("/Lotus/Weapons/Test/OkinaPrime"));
        assert!(!installed.contains("/Lotus/Weapons/Test/Other"));
        assert_eq!(installed.len(),1);
    }
    #[test]
    fn archon_instances_flow_through_snapshot_without_false_empty_slot_flags() {
        let mut v=raw();
        v["Suits"]=json!([
            {"ItemType":"/Lotus/Powersuits/Excalibur/Excalibur","ItemId":{"$oid":"one"},"ArchonCrystalUpgrades":[null,{"Color":"ACC_NONE"}]},
            {"ItemType":"/Lotus/Powersuits/Excalibur/Excalibur","ItemId":{"$oid":"two"},"ArchonCrystalUpgrades":[null,{"Color":"ACC_RED_MYTHIC","UpgradeType":"/Lotus/TestEffect"}]}
        ]);
        let cat=crate::collection::catalog().unwrap();
        let out=from_value(&v,&cat,None,"test","2026-10-24T00:00:00Z").unwrap();
        let saved=serde_json::to_value(&out).unwrap();
        assert_eq!(saved["archonShardFrames"][1]["instanceId"],"two");
        assert!(saved["archonShardFrames"][1]["slots"][0].is_null());
        assert_eq!(out.archon_shards.as_ref().unwrap().len(),1);
        v["Suits"][1]["ArchonCrystalUpgrades"]=json!([]);
        assert!(from_value(&v,&cat,None,"test","2026-10-24T00:00:00Z").unwrap().archon_shards.unwrap().is_empty());
        v["Suits"][1].as_object_mut().unwrap().remove("ArchonCrystalUpgrades");
        let absent=from_value(&v,&cat,None,"test","2026-10-24T00:00:00Z").unwrap();
        assert!(absent.archon_shards.unwrap().is_empty());
        assert!(absent.archon_shard_frames.unwrap()[1].slots.is_some());
        v["Suits"][1]["ArchonCrystalUpgrades"]=json!(false);
        let unknown=from_value(&v,&cat,None,"test","2026-10-24T00:00:00Z").unwrap();
        assert!(unknown.archon_shards.is_none());
        assert!(unknown.archon_shard_frames.unwrap()[1].slots.is_none());
    }
    #[test]
    fn account_profile_and_intrinsics_keep_unknown_distinct_from_zero() {
        let cat = crate::collection::catalog().unwrap();
        let mut v = raw();
        v["DisplayName"] = json!("Tenno");
        v["PremiumCredits"] = json!("31557");
        v["FusionPoints"] = json!(974720);
        v["MiscItems"] =
            json!([{"ItemType":"/Lotus/Types/Items/MiscItems/PrimeBucks","ItemCount":41}]);
        v["PlayerSkills"] = json!({"LPS_TACTICAL":10,"LPS_PILOTING":10,"LPS_GUNNERY":10,"LPS_ENGINEERING":10,"LPS_COMMAND":10,"LPS_DRIFT_COMBAT":0});
        let out = from_value(&v, &cat, None, "test", "2026-10-23T00:00:00Z").unwrap();
        assert!(!out.complete);
        let p = out.player_profile.unwrap();
        assert_eq!(p.name.as_deref(), Some("Tenno"));
        assert_eq!(p.platinum, Some(31557));
        assert_eq!(p.endo, Some(974720));
        assert_eq!(p.ducats, Some(41));
        let a = out.mastery_account.unwrap();
        assert!(a.ranks_complete);
        assert_eq!(a.railjack.unwrap().current, 50);
        let duviri = a.duviri.unwrap();
        assert_eq!(duviri.current, 0);
        assert_eq!(duviri.max, 40);
        assert!(a.total_xp.is_none());
        assert!(a.star_normal.is_none());

        let mut early = raw();
        early["Missions"] = json!([]);
        early["PlayerLevel"] = json!(2);
        let early_out = from_value(&early, &cat, None, "test", "2026-10-23T00:00:00Z").unwrap();
        let early_m = early_out.mastery_account.unwrap();
        assert_eq!(early_m.railjack.as_ref().unwrap().current, 0);
        assert_eq!(early_m.railjack.as_ref().unwrap().max, 50);
        assert_eq!(early_m.duviri.as_ref().unwrap().current, 0);
        assert_eq!(early_m.duviri.as_ref().unwrap().max, 40);
        assert_eq!(early_m.total_xp, Some(0));

        for bad in [
            json!(-1),
            json!(1.5),
            json!("garbage"),
            json!(1_000_000_000_001_u64),
        ] {
            v["PremiumCredits"] = bad;
            assert!(from_value(&v, &cat, None, "test", "2026-10-23T00:00:00Z").is_err());
        }
        v["PremiumCredits"] = json!(0);
        for bad_skills in [json!("bad"), json!([])] {
            v["PlayerSkills"] = bad_skills;
            assert!(from_value(&v, &cat, None, "test", "2026-10-23T00:00:00Z").is_err());
        }
        v["PlayerSkills"] = json!({"LPS_TACTICAL":11});
        assert!(from_value(&v, &cat, None, "test", "2026-10-23T00:00:00Z").is_err());
    }
    #[test]
    fn duplicates_blueprints_xp_and_secrets() {
        let cat = crate::collection::catalog().unwrap();
        let item = cat
            .items
            .iter()
            .find(|i| i.max_rank == 30 && i.xp_per_rank == 200)
            .unwrap();
        let mut raw = raw();
        raw["MiscItems"] = json!([{"ItemType":"/Lotus/Unknown/FutureItem","ItemCount":2},{"ItemType":"/Lotus/Unknown/FutureItem","ItemCount":3}]);
        raw["Recipes"] = json!([{"ItemType":"/Lotus/Test/Blueprint","ItemCount":0}]);
        raw["XPInfo"] = json!([{"ItemType":item.id,"XP":900000}]);
        raw["AccountId"] = json!("private-account");
        raw["SessionKey"] = json!("secret");
        let result = from_value(&raw, &cat, None, "game-memory", "2026-10-23T00:00:00Z").unwrap();
        assert_eq!(result.counts["/Lotus/Unknown/FutureItem"], 5);
        assert_eq!(result.counts["/Lotus/Test/Blueprint"], 1);
        assert_eq!(result.ranks[&item.id], 30);
        assert_eq!(crate::collection::count(&result, &item.id), None);
        let serialized = serde_json::to_string(&result).unwrap();
        assert!(!serialized.contains("secret"));
        assert!(!serialized.contains("private-account"));
    }
    #[test]
    fn rejects_partial_and_preserves_favorites() {
        let cat = crate::collection::catalog().unwrap();
        assert!(from_value(
            &json!({"MiscItems":[]}),
            &cat,
            None,
            "game-memory",
            "2026-10-23T00:00:00Z"
        )
        .is_err());
        let mut old = Snapshot::default();
        old.favorites.insert("favorite".into());
        let out = from_value(
            &raw(),
            &cat,
            Some(&old),
            "alecaframe-cache",
            "2026-10-23T00:00:00Z",
        )
        .unwrap();
        assert!(out.favorites.contains("favorite"));
    }
    #[cfg(windows)]
    #[test]
    fn decrypts_reference_aes_cbc_pkcs7() {
        let cipher = [
            140, 9, 219, 192, 78, 84, 106, 221, 168, 231, 121, 118, 127, 40, 138, 56, 37, 83, 131,
            7, 59, 130, 50, 72, 152, 174, 137, 226, 62, 48, 153, 246,
        ];
        assert_eq!(decrypt(&cipher).unwrap(), br#"{"test":"cache-format"}"#);
    }
    #[test]
    fn real_local_cache_if_present() {
        let Some(local) = std::env::var_os("LOCALAPPDATA") else {
            return;
        };
        let path = std::path::PathBuf::from(local).join("AlecaFrame/lastData.dat");
        if !path.exists() {
            return;
        }
        let value = read_cache(&path).expect("existing cache decrypts");
        let result = from_value(
            &value,
            &crate::collection::catalog().unwrap(),
            None,
            "alecaframe-cache",
            "2026-10-23T00:00:00Z",
        )
        .expect("existing cache normalizes");
        eprintln!(
            "mastery aggregate={}",
            serde_json::to_string(&result.mastery_account).unwrap()
        );
        eprintln!(
            "cache verified: count_entries={}, rank_entries={}, complete={}, timestamp={}",
            result.counts.len(),
            result.ranks.len(),
            result.complete,
            result.captured_at
        );
    }
    #[test]
    fn upgrade_rank_counts_preserve_stacks_instances_and_unknown_fingerprints() {
        let v = json!({"RawUpgrades":[{"ItemType":"/Lotus/Mod","ItemCount":20}],"Upgrades":[
            {"ItemType":"/Lotus/Mod","UpgradeFingerprint":"{\"lvl\":10}"},
            {"ItemType":"/Lotus/Mod","UpgradeFingerprint":"{\"lvl\":5}"},
            {"ItemType":"/Lotus/Broken","UpgradeFingerprint":"broken"},
            {"ItemType":"/Lotus/Broken","UpgradeFingerprint":"{\"lvl\":0}"}
        ]});
        let counts = upgrade_counts_by_rank(&v).unwrap().unwrap();
        let ranks = counts["/Lotus/Mod"].as_ref().unwrap();
        assert_eq!(ranks[&0], 20); assert_eq!(ranks[&5], 1); assert_eq!(ranks[&10], 1);
        assert!(counts["/Lotus/Broken"].is_none());
        assert!(upgrade_counts_by_rank(&json!({"RawUpgrades":[]})).unwrap().is_none());
        assert!(upgrade_counts_by_rank(&json!({"RawUpgrades":[],"Upgrades":[]})).unwrap().unwrap().is_empty());
    }
    #[test]
    fn complete_requires_every_owned_group_and_counts_ranked_mods() {
        let mut v = raw();
        for key in EQUIPMENT.iter().chain(STACKS.iter()) {
            v[*key] = json!([]);
        }
        v["Upgrades"] = json!([{"ItemType":"/Lotus/Upgrades/Test","ItemCount":0,"UpgradeFingerprint":"ranked"},{"ItemType":"/Lotus/Upgrades/Test","ItemCount":0}]);
        let cat = crate::collection::catalog().unwrap();
        let out = from_value(&v, &cat, None, "game-memory", "2026-10-23T00:00:00Z").unwrap();
        assert!(out.complete);
        assert_eq!(out.counts["/Lotus/Upgrades/Test"], 2);
        assert!(out.upgrade_counts_by_rank.as_ref().unwrap()["/Lotus/Upgrades/Test"].is_none());
        let serialized = serde_json::to_string(&out).unwrap();
        assert!(serialized.contains("upgradeCountsByRank"));
        let restored = crate::collection::parse(&serialized).unwrap();
        assert_eq!(restored.upgrade_counts_by_rank, out.upgrade_counts_by_rank);
        v.as_object_mut().unwrap().remove("MechSuits");
        assert_eq!(missing_owned_groups(&v),vec!["MechSuits"]);
        let out = from_value(&v, &cat, None, "game-memory", "2026-10-23T00:00:00Z").unwrap();
        assert!(out.complete);
        assert!(out.inventory_available());
        assert_eq!(
            crate::collection::count(&out, "/Lotus/Powersuits/EntratiMech"),
            Some(0)
        );
        v.as_object_mut().unwrap().remove("Recipes");
        let partial = from_value(&v, &cat, None, "game-memory", "2026-10-23T00:00:00Z").unwrap();
        assert!(!partial.complete);
        assert!(!partial.inventory_available());
        assert_eq!(
            crate::collection::count(&partial, "/Lotus/Powersuits/EntratiMech"),
            None
        );
    }
    #[test]
    fn hoverboards_missing_empty_and_owned_do_not_block_live_inventory() {
        let cat=crate::collection::catalog().unwrap();
        let mut v=raw();
        for key in EQUIPMENT.iter().chain(STACKS.iter()) {v[*key]=json!([]);}
        let stamp=chrono::Utc::now().to_rfc3339();
        let board="/Lotus/Types/Vehicles/Hoverboard/TestBoard";
        // Invalid sync uses the supplied current timestamp in this synthetic fixture.
        v["LastInventorySync"]=json!("invalid");
        v.as_object_mut().unwrap().remove("Hoverboards");
        let missing=from_value(&v,&cat,None,"warframe-api-helper",&stamp).unwrap();
        assert!(missing.complete);assert!(missing.inventory_available());
        assert_eq!(missing.missing_owned_groups,vec!["Hoverboards"]);
        assert_eq!(crate::collection::count(&missing,board),Some(0));
        assert_eq!(crate::acquisition::choose(None,&missing,false),crate::acquisition::Decision::Accept);
        let saved=crate::collection::parse(&serde_json::to_string(&missing).unwrap()).unwrap();
        assert!(saved.inventory_available());assert!(saved.complete);
        assert_eq!(saved.missing_owned_groups,vec!["Hoverboards"]);
        v["Hoverboards"]=json!([]);
        let empty=from_value(&v,&cat,None,"warframe-api-helper",&stamp).unwrap();
        assert!(empty.complete);assert_eq!(crate::collection::count(&empty,board),Some(0));
        v["Hoverboards"]=json!([{"ItemType":board}]);
        let owned=from_value(&v,&cat,None,"warframe-api-helper",&stamp).unwrap();
        assert!(owned.complete);assert_eq!(crate::collection::count(&owned,board),Some(1));
        v["Hoverboards"]=json!({});assert!(from_value(&v,&cat,None,"warframe-api-helper",&stamp).is_err());
        for group in ["MoaPets","Hoverboards","MechSuits","OperatorAmps","LevelKeys"] {
            v.as_object_mut().unwrap().remove(group);
        }
        let prog=from_value(&v,&cat,None,"warframe-api-helper",&stamp).unwrap();
        assert!(prog.complete);
        assert!(prog.inventory_available());
        assert_eq!(crate::collection::count(&prog,"/Lotus/Powersuits/EntratiMech"),Some(0));
        assert_eq!(crate::acquisition::choose(None,&prog,false),crate::acquisition::Decision::Accept);
        v.as_object_mut().unwrap().remove("Recipes");
        let broken=from_value(&v,&cat,None,"warframe-api-helper",&stamp).unwrap();
        assert!(!broken.complete);
        assert!(!broken.inventory_available());assert_eq!(crate::acquisition::choose(None,&broken,false),crate::acquisition::Decision::Incomplete);
    }
    #[test]
    fn invalid_sync_uses_fallback() {
        let mut v = raw();
        v["LastInventorySync"] = json!({"$oid":"bad"});
        let out = from_value(
            &v,
            &crate::collection::catalog().unwrap(),
            None,
            "game-memory",
            "2026-10-23T00:00:00Z",
        )
        .unwrap();
        assert_eq!(out.captured_at, "2026-10-23T00:00:00Z");
    }
    #[test]
    fn account_identity_controls_favorite_inheritance_including_envelopes(){
        let cat=crate::collection::catalog().unwrap();let mut value=raw();value["AccountId"]=json!("private-A");
        let mut a=from_value(&value,&cat,None,"test","2026-01-01T00:00:00Z").unwrap();a.favorites.insert("/Lotus/Test/Favorite".into());
        let same=from_value(&value,&cat,Some(&a),"test","2026-01-01T00:00:00Z").unwrap();assert_eq!(same.favorites,a.favorites);
        value["AccountId"]=json!("private-B");let other=from_value(&value,&cat,Some(&a),"test","2026-01-01T00:00:00Z").unwrap();assert!(other.favorites.is_empty());assert_ne!(other.account_scope,a.account_scope);
        value.as_object_mut().unwrap().remove("AccountId");let unknown=from_value(&value,&cat,Some(&a),"test","2026-01-01T00:00:00Z").unwrap();assert!(unknown.favorites.is_empty());assert!(unknown.account_scope.is_none());
        let envelope=json!({"AccountId":"private-A","InventoryJSON":value.to_string()});let same=from_value(&envelope,&cat,Some(&a),"test","2026-01-01T00:00:00Z").unwrap();assert_eq!(same.account_scope,a.account_scope);assert_eq!(same.favorites,a.favorites);
        assert!(!serde_json::to_string(&same).unwrap().contains("private-A"));
    }
    #[test]
    fn rank_distribution_keeps_arcane_entries_and_marks_bad_fingerprints_unknown(){
        let mut value=raw();value["RawUpgrades"]=json!([{"ItemType":"/Lotus/Upgrades/Arcanes/TestArcane","ItemCount":2}]);value["Upgrades"]=json!([{"ItemType":"/Lotus/Upgrades/Arcanes/TestArcane","UpgradeFingerprint":"{\"lvl\":3}"},{"ItemType":"/Lotus/Upgrades/Arcanes/UnknownArcane","UpgradeFingerprint":"invalid"}]);
        let counts=upgrade_counts_by_rank(&value).unwrap().unwrap();let arcane=counts["/Lotus/Upgrades/Arcanes/TestArcane"].as_ref().unwrap();assert_eq!(arcane[&0],2);assert_eq!(arcane[&3],1);assert_eq!(counts["/Lotus/Upgrades/Arcanes/UnknownArcane"],None);
    }

}

#[cfg(test)]
mod helminth_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn helminth_distinguishes_absent_empty_and_malformed() {
        let cat = crate::collection::catalog().unwrap();
        let mut v = json!({"LastInventorySync":{"$oid":"650000000000000000000000"},"MiscItems":[],"XPInfo":[],"Suits":[],"LongGuns":[],"Pistols":[],"Melee":[]});
        let absent = from_value(&v, &cat, None, "test", "2026-10-23T00:00:00Z").unwrap();
        assert_eq!(absent.helminth, Some(std::collections::BTreeSet::new()));

        v["InfestedFoundry"] = json!({});
        let empty_foundry = from_value(&v, &cat, None, "test", "2026-10-23T00:00:00Z").unwrap();
        assert_eq!(empty_foundry.helminth, Some(std::collections::BTreeSet::new()));

        v["InfestedFoundry"] = json!({"ConsumedSuits":[{"s":"/Lotus/Powersuits/Excalibur/Excalibur"}]});
        let populated = from_value(&v, &cat, None, "test", "2026-10-23T00:00:00Z").unwrap();
        assert_eq!(
            populated.helminth,
            Some(std::collections::BTreeSet::from(["/Lotus/Powersuits/Excalibur/Excalibur".into()]))
        );

        v["InfestedFoundry"] = json!("bad");
        assert!(from_value(&v, &cat, None, "test", "2026-10-23T00:00:00Z").unwrap().helminth.is_none());

        v["InfestedFoundry"] = json!({"ConsumedSuits": 42});
        assert!(from_value(&v, &cat, None, "test", "2026-10-23T00:00:00Z").unwrap().helminth.is_none());
    }
}

#[cfg(test)]
mod tradable_equipment_tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn omitted_xp_and_optional_sentinel_groups_resolve_while_modified_or_malformed_stay_excluded_or_unknown() {
        let catalog = crate::collection::catalog().unwrap();
        let id = "/Lotus/Types/Sentinels/SentinelPowersuits/PrismaShadePowerSuit";
        let values = json!({
            "Sentinels": [
                {"ItemType": id, "XP": 0},
                {"ItemType": id, "XP": 900000}
            ],
            "XPInfo": [{"ItemType": id, "XP": 900000}]
        });
        assert_eq!(unranked_equipment_counts(&values, &catalog).get(id), Some(&Some(1)));

        let omitted_xp = json!({
            "Sentinels": [
                {"ItemType": id},
                {"ItemType": id, "Polarized": 1},
                {"ItemType": id, "FocusLens": "/Lotus/Types/Items/MiscItems/FocusLensGreater"}
            ]
        });
        assert_eq!(unranked_equipment_counts(&omitted_xp, &catalog).get(id), Some(&Some(1)));

        let malformed_xp = json!({"Sentinels": [{"ItemType": id, "XP": "bad"}]});
        assert_eq!(unranked_equipment_counts(&malformed_xp, &catalog).get(id), Some(&None));

        let absent = unranked_equipment_counts(&json!({}), &catalog);
        assert_eq!(absent.get(id), Some(&Some(0)));
        let suit_id = catalog.items.iter().find(|i| i.category == "warframe").unwrap().id.as_str();
        assert!(!absent.contains_key(suit_id));
    }
}

#[cfg(test)]
mod progenitor_bonus_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn decodes_all_seven_elements_exact_roll_formula_and_strips_private_ids() {
        let cat = crate::collection::catalog().unwrap();
        let bramma = "/Lotus/Weapons/Grineer/KuvaLich/LongGuns/Bramma/KuvaBramma";
        let nukor = "/Lotus/Weapons/Grineer/KuvaLich/Secondary/KuvaNukor";
        let livia = "/Lotus/Weapons/Corpus/BoardExec/Melee/TenetLivia";
        let ayanga = "/Lotus/Weapons/Grineer/KuvaLich/SpaceGuns/KuvaAyanga";
        let fp = |compat: &str, tag: &str, val: i64| {
            json!({"compat": compat, "buffs": [{"Tag": tag, "Value": val}]}).to_string()
        };
        let raw = json!({
            "LastInventorySync": {"$oid": "650000000000000000000000"},
            "MiscItems": [],
            "XPInfo": [],
            "Suits": [],
            "LongGuns": [
                {
                    "ItemType": bramma,
                    "ItemId": {"$oid": "private-bramma-low"},
                    "ItemName": "SECRET_LICH_NAME|Kuva Bramma",
                    "UpgradeType": INNATE_PROGENITOR_UPGRADE_TYPE,
                    "UpgradeFingerprint": fp(bramma, "InnateHeatDamage", 0)
                },
                {
                    "ItemType": bramma,
                    "ItemId": {"$oid": "private-bramma-max"},
                    "UpgradeType": INNATE_PROGENITOR_UPGRADE_TYPE,
                    "UpgradeFingerprint": fp(bramma, "InnateToxinDamage", 1_073_741_823)
                },
                {
                    "ItemType": "/Lotus/Weapons/Test/Elec",
                    "UpgradeFingerprint": fp("/Lotus/Weapons/Test/Elec", "InnateElectricityDamage", 536_870_912)
                },
                {
                    "ItemType": "/Lotus/Weapons/Test/Cold",
                    "UpgradeFingerprint": fp("/Lotus/Weapons/Test/Cold", "InnateFreezeDamage", 1_073_741_824)
                }
            ],
            "Pistols": [
                {
                    "ItemType": nukor,
                    "UpgradeType": INNATE_PROGENITOR_UPGRADE_TYPE,
                    "UpgradeFingerprint": fp(nukor, "InnateMagDamage", 1_000_000_000)
                },
                {
                    "ItemType": "/Lotus/Weapons/Test/Rad",
                    "UpgradeType": INNATE_PROGENITOR_UPGRADE_TYPE,
                    "UpgradeFingerprint": fp("/Lotus/Weapons/Test/Rad", "InnateRadDamage", 0)
                }
            ],
            "Melee": [
                {
                    "ItemType": livia,
                    "UpgradeType": INNATE_PROGENITOR_UPGRADE_TYPE,
                    "UpgradeFingerprint": fp(livia, "InnateImpactDamage", 1_073_741_823)
                }
            ],
            "SpaceGuns": [
                {
                    "ItemType": ayanga,
                    "UpgradeType": INNATE_PROGENITOR_UPGRADE_TYPE,
                    "UpgradeFingerprint": fp(ayanga, "InnateHeatDamage", 536_870_912)
                }
            ]
        });

        let snapshot = from_value(&raw, &cat, None, "test", "2026-10-24T00:00:00Z").unwrap();
        let bonuses = snapshot.progenitor_bonuses.as_ref().unwrap();

        // Multiple copies sorted descending by percent
        assert_eq!(
            bonuses[bramma],
            vec![
                ProgenitorBonus { element: "Toxin".into(), percent: 60.0 },
                ProgenitorBonus { element: "Heat".into(), percent: 25.0 },
            ]
        );
        assert_eq!(
            bonuses["/Lotus/Weapons/Test/Elec"],
            vec![ProgenitorBonus { element: "Electricity".into(), percent: 42.5 }]
        );
        assert_eq!(
            bonuses["/Lotus/Weapons/Test/Cold"],
            vec![ProgenitorBonus { element: "Cold".into(), percent: 60.0 }]
        );
        assert_eq!(
            bonuses[nukor],
            vec![ProgenitorBonus { element: "Magnetic".into(), percent: 57.6 }]
        );
        assert_eq!(
            bonuses["/Lotus/Weapons/Test/Rad"],
            vec![ProgenitorBonus { element: "Radiation".into(), percent: 25.0 }]
        );
        assert_eq!(
            bonuses[livia],
            vec![ProgenitorBonus { element: "Impact".into(), percent: 60.0 }]
        );
        assert_eq!(
            bonuses[ayanga],
            vec![ProgenitorBonus { element: "Heat".into(), percent: 42.5 }]
        );

        let serialized = serde_json::to_string(&snapshot).unwrap();
        assert!(serialized.contains("progenitorBonuses"));
        assert!(!serialized.contains("private-bramma-low"));
        assert!(!serialized.contains("private-bramma-max"));
        assert!(!serialized.contains("SECRET_LICH_NAME"));

        let restored = crate::collection::parse(&serialized).unwrap();
        assert_eq!(restored.progenitor_bonuses, snapshot.progenitor_bonuses);
    }

    #[test]
    fn ignores_malformed_mismatched_or_out_of_range_progenitor_fingerprints() {
        let weapon = "/Lotus/Weapons/Grineer/KuvaLich/LongGuns/Bramma/KuvaBramma";
        let raw = json!({
            "LongGuns": [
                // Wrong UpgradeType
                {"ItemType": weapon, "UpgradeType": "/Lotus/Other", "UpgradeFingerprint": json!({"buffs":[{"Tag":"InnateHeatDamage","Value":0}]}).to_string()},
                // Mismatched compat
                {"ItemType": weapon, "UpgradeFingerprint": json!({"compat":"/Lotus/Other","buffs":[{"Tag":"InnateHeatDamage","Value":0}]}).to_string()},
                // Negative roll
                {"ItemType": weapon, "UpgradeFingerprint": json!({"buffs":[{"Tag":"InnateHeatDamage","Value":-1}]}).to_string()},
                // Above 0x40000000
                {"ItemType": weapon, "UpgradeFingerprint": json!({"buffs":[{"Tag":"InnateHeatDamage","Value":1_073_741_825}]}).to_string()},
                // Fractional value
                {"ItemType": weapon, "UpgradeFingerprint": json!({"buffs":[{"Tag":"InnateHeatDamage","Value":0.5}]}).to_string()},
                // Unknown tag
                {"ItemType": weapon, "UpgradeFingerprint": json!({"buffs":[{"Tag":"InnateVoidDamage","Value":0}]}).to_string()},
                // Multiple buffs
                {"ItemType": weapon, "UpgradeFingerprint": json!({"buffs":[{"Tag":"InnateHeatDamage","Value":0},{"Tag":"InnateToxinDamage","Value":0}]}).to_string()},
                // Malformed JSON
                {"ItemType": weapon, "UpgradeFingerprint": "{broken"}
            ]
        });
        assert!(progenitor_bonuses(&raw).is_empty());
    }

    #[test]
    fn parses_sanitized_activity_progress_and_kahl_standing() {
        let raw = json!({
            "AccountId": "secret-private-account",
            "LastInventorySync": {"$oid": "6b0c57f1ce6770e8fa0f6aa7"},
            "MiscItems": [],
            "XPInfo": [],
            "Suits": [],
            "LongGuns": [],
            "Pistols": [],
            "Melee": [],
            "DailyAffiliationKahl": 18500,
            "DailyFocus": 227500,
            "CompletedSorties": ["SolNode49"],
            "PeriodicMissionCompletions": [
                {"tag": "HardDaily7", "date": {"$date": {"$numberLong": "1796144400000"}}},
                {"tag": "TreasureHuntB", "date": {"$date": {"$numberLong": "1795996800000"}}}
            ],
            "EntratiVaultCountLastPeriod": 3,
            "EndlessXP": [
                {
                    "Category": "EXC_NORMAL",
                    "Earn": 2500,
                    "Claim": 2000,
                    "Expiry": {"$date": {"$numberLong": "1796601600000"}},
                    "PendingRewards": [
                        {"RequiredTotalXp": 500},
                        {"RequiredTotalXp": 1500},
                        {"RequiredTotalXp": 3000}
                    ]
                }
            ],
            "SeasonChallengeHistory": [
                {"challenge": "SeasonDailySwatter", "id": "5f0000000000000000000099"}
            ]
        });
        let catalog = crate::collection::Catalog { items: vec![] };
        let snap = from_value(&raw, &catalog, None, "test", "2026-12-02T09:00:00Z").unwrap();
        assert_eq!(snap.standing.as_ref().unwrap().daily_remaining.get("DailyAffiliationKahl"), Some(&18500));
        let act = snap.activity.as_ref().expect("activity snapshot parsed");
        assert_eq!(act.daily_focus_remaining, Some(227500));
        assert_eq!(act.completed_sorties, vec!["SolNode49"]);
        assert_eq!(act.periodic_completions.len(), 2);
        assert_eq!(act.entrati_vault_count, Some(3));
        assert_eq!(act.endless_xp.len(), 1);
        assert_eq!(act.endless_xp[0].completed_tiers, 2);
        assert_eq!(act.completed_season_challenges, vec!["SeasonDailySwatter"]);
        assert_eq!(act.completed_season_challenge_ids, vec!["5f0000000000000000000099"]);
        let serialized = serde_json::to_string(&snap).unwrap();
        assert!(!serialized.contains("secret-private-account"));
    }

    #[test]
    fn reads_season_challenge_history_from_recent_tail_and_extracts_ids() {
        let mut history = Vec::new();
        for idx in 0..600 {
            history.push(json!({
                "challenge": format!("SeasonOldAct{idx}"),
                "id": format!("61000000000000000000{:04}", idx)
            }));
        }
        history.push(json!({
            "challenge": "/Lotus/Types/Challenges/Seasons/Weekly/SeasonWeeklyCompleteNightmareMissions",
            "_id": {"$oid": "693c1f000000000000001234"}
        }));
        let raw = json!({
            "LastInventorySync": {"$oid": "6b0c57f1ce6770e8fa0f6aa7"},
            "MiscItems": [],
            "XPInfo": [],
            "Suits": [],
            "LongGuns": [],
            "Pistols": [],
            "Melee": [],
            "SeasonChallengeHistory": history
        });
        let catalog = crate::collection::Catalog { items: vec![] };
        let snap = from_value(&raw, &catalog, None, "test", "2026-12-02T09:00:00Z").unwrap();
        let act = snap.activity.as_ref().unwrap();
        assert!(act
            .completed_season_challenges
            .contains(&"/Lotus/Types/Challenges/Seasons/Weekly/SeasonWeeklyCompleteNightmareMissions".to_owned()));
        assert!(act
            .completed_season_challenge_ids
            .contains(&"693c1f000000000000001234".to_owned()));
        assert!(!act.completed_season_challenges.iter().any(|c| c == "SeasonOldAct0"));
    }

    #[test]
    fn gates_simaris_daily_on_new_strange_and_supports_active_task_fallback() {
        let catalog = crate::collection::Catalog { items: vec![] };
        let base = || {
            json!({
                "LastInventorySync": {"$oid": "6b0c57f1ce6770e8fa0f6aa7"},
                "MiscItems": [],
                "XPInfo": [],
                "Suits": [],
                "LongGuns": [],
                "Pistols": [],
                "Melee": [],
                "LibraryAvailableDailyTaskInfo": {
                    "ScansRequired": 3,
                    "RewardStanding": 7500
                }
            })
        };

        let mut locked = base();
        locked["QuestKeys"] = json!([
            {"ItemType": "/Lotus/Types/Keys/DragonQuest/DragonQuestKeyChain", "Completed": false},
            {"ItemType": "/Lotus/Types/Keys/SpyQuestKeyChain/SpyQuestKeyChain", "Completed": true},
            {"ItemType": "/Lotus/Types/Keys/SpyQuestKeyChain/SpyQuestKeyChain", "Completed": true}
        ]);
        let locked_snap = from_value(&locked, &catalog, None, "test", "2026-12-02T09:00:00Z").unwrap();
        let locked_act = locked_snap.activity.as_ref().unwrap();
        assert!(locked_act.quests_known);
        assert_eq!(
            locked_act.completed_quests,
            vec!["/Lotus/Types/Keys/SpyQuestKeyChain/SpyQuestKeyChain"]
        );
        assert_eq!(locked_act.simaris_daily_available, None);

        let mut unlocked = base();
        unlocked["QuestKeys"] = json!([
            {"ItemType": "/Lotus/Types/Keys/WarWithinQuest/WarWithinQuestKeyChain", "Completed": true},
            {"ItemType": "/Lotus/Types/Keys/DragonQuest/DragonQuestKeyChain", "Completed": true}
        ]);
        let unlocked_snap = from_value(&unlocked, &catalog, None, "test", "2026-12-02T09:00:00Z").unwrap();
        let unlocked_act = unlocked_snap.activity.as_ref().unwrap();
        assert!(unlocked_act.quests_known);
        assert_eq!(
            unlocked_act.completed_quests,
            vec![
                "/Lotus/Types/Keys/DragonQuest/DragonQuestKeyChain",
                "/Lotus/Types/Keys/WarWithinQuest/WarWithinQuestKeyChain"
            ]
        );
        assert_eq!(
            unlocked_act.simaris_daily_available,
            Some(crate::collection::SimarisDailyTask {
                scans_required: 3,
                reward_standing: 7500,
            })
        );

        let mut active_fallback = base();
        active_fallback.as_object_mut().unwrap().remove("LibraryAvailableDailyTaskInfo");
        active_fallback["LibraryActiveDailyTaskInfo"] = json!({
            "ScansRequired": 2,
            "RewardStanding": 5000
        });
        active_fallback["QuestKeys"] = json!([
            {"ItemType": "/Lotus/Types/Keys/DragonQuest/DragonQuestKeyChain", "Completed": true}
        ]);
        let active_snap = from_value(&active_fallback, &catalog, None, "test", "2026-12-02T09:00:00Z").unwrap();
        assert_eq!(
            active_snap.activity.as_ref().unwrap().simaris_daily_available,
            Some(crate::collection::SimarisDailyTask {
                scans_required: 2,
                reward_standing: 5000,
            })
        );

        let legacy = base();
        let legacy_snap = from_value(&legacy, &catalog, None, "test", "2026-12-02T09:00:00Z").unwrap();
        let legacy_act = legacy_snap.activity.as_ref().unwrap();
        assert!(!legacy_act.quests_known);
        assert!(legacy_act.completed_quests.is_empty());
        assert_eq!(
            legacy_act.simaris_daily_available,
            Some(crate::collection::SimarisDailyTask {
                scans_required: 3,
                reward_standing: 7500,
            })
        );
        let serialized = serde_json::to_string(&legacy_snap).unwrap();
        assert!(!serialized.contains("questsKnown"));
        assert!(!serialized.contains("completedQuests"));
        assert!(!serialized.contains("steelPathUnlocked"));
    }

    #[test]
    fn detects_steel_path_unlocked_locked_and_unknown() {
        let catalog = crate::collection::Catalog { items: vec![] };
        let base = || {
            json!({
                "LastInventorySync": {"$oid": "6b0c57f1ce6770e8fa0f6aa7"},
                "MiscItems": [],
                "XPInfo": [],
                "Suits": [],
                "LongGuns": [],
                "Pistols": [],
                "Melee": []
            })
        };

        let unknown = from_value(&base(), &catalog, None, "test", "2026-12-02T09:00:00Z").unwrap();
        assert_eq!(unknown.activity.as_ref().unwrap().steel_path_unlocked, None);

        let mut locked_missions = base();
        locked_missions["Missions"] = json!([
            {"Tag": "SolNode1", "Completes": 1, "Tier": 0},
            {"Tag": "SolNode2", "Completes": 3}
        ]);
        let out = from_value(&locked_missions, &catalog, None, "test", "2026-12-02T09:00:00Z").unwrap();
        assert_eq!(out.activity.as_ref().unwrap().steel_path_unlocked, Some(false));

        let mut locked_intros = base();
        locked_intros["NodeIntrosCompleted"] = json!(["MercuryJunction"]);
        let out = from_value(&locked_intros, &catalog, None, "test", "2026-12-02T09:00:00Z").unwrap();
        assert_eq!(out.activity.as_ref().unwrap().steel_path_unlocked, Some(false));

        let mut via_flag = base();
        via_flag["HasUnlockedSteelPath"] = json!(true);
        let out = from_value(&via_flag, &catalog, None, "test", "2026-12-02T09:00:00Z").unwrap();
        assert_eq!(out.activity.as_ref().unwrap().steel_path_unlocked, Some(true));

        let mut via_intro = base();
        via_intro["NodeIntrosCompleted"] = json!(["TeshinHardModeUnlocked"]);
        let out = from_value(&via_intro, &catalog, None, "test", "2026-12-02T09:00:00Z").unwrap();
        assert_eq!(out.activity.as_ref().unwrap().steel_path_unlocked, Some(true));

        let mut via_tier = base();
        via_tier["Missions"] = json!([{"Tag": "SolNode1", "Completes": 1, "Tier": 1}]);
        let out = from_value(&via_tier, &catalog, None, "test", "2026-12-02T09:00:00Z").unwrap();
        assert_eq!(out.activity.as_ref().unwrap().steel_path_unlocked, Some(true));

        let mut via_hard_daily = base();
        via_hard_daily["Missions"] = json!([]);
        via_hard_daily["PeriodicMissionCompletions"] = json!([
            {"tag": "HardDaily3", "date": {"$date": {"$numberLong": "1796144400000"}}}
        ]);
        let out = from_value(&via_hard_daily, &catalog, None, "test", "2026-12-02T09:00:00Z").unwrap();
        assert_eq!(out.activity.as_ref().unwrap().steel_path_unlocked, Some(true));
    }

    #[test]
    fn extracts_narmer_standing_tokens_and_fusion_treasures_into_counts() {
        let cat = crate::collection::catalog().unwrap();
        let mut v = json!({
            "LastInventorySync": {"$oid": "650000000000000000000000"},
            "XPInfo": [],
            "PlayerLevel": 25,
            "RegularCredits": 500000
        });
        for key in EQUIPMENT.iter().chain(STACKS.iter()) {
            v[*key] = json!([]);
        }
        v["MiscItems"] = json!([
            {"ItemType": "/Lotus/Types/Items/MiscItems/NarmerBountyResource", "ItemCount": 48},
            {"ItemType": "/Lotus/Types/Gameplay/Zariman/Resources/ZarimanDogTagRare", "ItemCount": 19},
            {"ItemType": "/Lotus/Types/Gameplay/1999Wf/Resources/HexDogTagAmir", "ItemCount": 7}
        ]);
        v["FusionTreasures"] = json!([
            {"ItemType": "/Lotus/Types/Items/FusionTreasures/OroFusexOrnamentA", "ItemCount": 142},
            {"ItemType": "/Lotus/Types/Items/FusionTreasures/OroFusexOrnamentB", "ItemCount": 36},
            {"ItemType": "/Lotus/Types/Items/FusionTreasures/OroFusexF", "ItemCount": 3},
            {"ItemType": "/Lotus/Types/Items/FusionTreasures/OroFusexF", "Sockets": 7}
        ]);
        v["Ships"] = json!([
            {"$oid": "5f0000000000000000000001"},
            {"ItemType": "/Lotus/Types/Items/Ships/ZarimanShip"}
        ]);

        let out = from_value(&v, &cat, None, "warframe-api-helper", "2026-12-05T12:00:00Z").unwrap();
        assert!(out.complete);
        assert!(out.inventory_available());
        assert_eq!(out.counts["/Lotus/Types/Items/MiscItems/NarmerBountyResource"], 48);
        assert_eq!(out.counts["/Lotus/Types/Gameplay/Zariman/Resources/ZarimanDogTagRare"], 19);
        assert_eq!(out.counts["/Lotus/Types/Gameplay/1999Wf/Resources/HexDogTagAmir"], 7);
        assert_eq!(out.counts["/Lotus/Types/Items/FusionTreasures/OroFusexOrnamentA"], 142);
        assert_eq!(out.counts["/Lotus/Types/Items/FusionTreasures/OroFusexOrnamentB"], 36);
        assert_eq!(out.counts["/Lotus/Types/Items/FusionTreasures/OroFusexF"], 4);
        assert_eq!(out.counts["/Lotus/Types/Items/Ships/ZarimanShip"], 1);

        v.as_object_mut().unwrap().remove("FusionTreasures");
        let sparse = from_value(&v, &cat, None, "warframe-api-helper", "2026-12-05T12:00:00Z").unwrap();
        assert!(sparse.complete);
        assert!(sparse.inventory_available());
        assert_eq!(sparse.missing_owned_groups, vec!["FusionTreasures"]);
    }

    #[test]
    fn parses_sortie_and_lite_sortie_oids_rewards_and_tail_history() {
        let catalog = crate::collection::Catalog { items: vec![] };
        let mut completed_sorties: Vec<Value> = (0..130)
            .map(|i| json!({"$oid": format!("67000000000000000000{:04x}", i)}))
            .collect();
        completed_sorties.push(json!("6b0d9a8000000000000000aa"));
        completed_sorties.push(json!({"SortieId": {"$oid": "6b0d9a8000000000000000bb"}}));

        let raw = json!({
            "LastInventorySync": {"$oid": "6b0c57f1ce6770e8fa0f6aa7"},
            "MiscItems": [],
            "XPInfo": [],
            "Suits": [],
            "LongGuns": [],
            "Pistols": [],
            "Melee": [],
            "CompletedSorties": completed_sorties,
            "LastSortieReward": [
                {
                    "SortieId": {"$oid": "6b0d9a8000000000000000bb"},
                    "Reward": "/Lotus/Types/Items/MiscItems/AnasaAyatanSculpture",
                    "Seed": 918273
                }
            ],
            "CompletedLiteSorties": [
                "6b0b00000000000000000011",
                {"$oid": "6b0c57f10000000000000022"}
            ],
            "LastLiteSortieReward": [
                {
                    "SortieId": {"$oid": "6b0c57f10000000000000022"},
                    "Reward": "/Lotus/Types/Gameplay/NarmerSorties/ArchonCrystalAmar",
                    "Seed": 445566
                }
            ]
        });

        let snap = from_value(&raw, &catalog, None, "test", "2026-12-02T09:00:00Z").unwrap();
        let act = snap.activity.as_ref().expect("activity snapshot parsed");
        assert_eq!(act.completed_sorties.len(), 128);
        assert!(act.completed_sorties.contains(&"6b0d9a8000000000000000aa".to_owned()));
        assert!(act.completed_sorties.contains(&"6b0d9a8000000000000000bb".to_owned()));
        assert!(!act.completed_sorties.contains(&"670000000000000000000000".to_owned()));
        assert_eq!(act.last_sortie_reward_id.as_deref(), Some("6b0d9a8000000000000000bb"));
        assert_eq!(act.last_sortie_reward_at.as_deref(), Some("2026-11-30T15:47:12+00:00"));

        assert_eq!(
            act.completed_lite_sorties,
            vec![
                "6b0b00000000000000000011".to_owned(),
                "6b0c57f10000000000000022".to_owned()
            ]
        );
        assert_eq!(
            act.last_lite_sortie_reward_id.as_deref(),
            Some("6b0c57f10000000000000022")
        );
        assert_eq!(
            act.last_lite_sortie_reward_at.as_deref(),
            Some("2026-11-29T16:50:57+00:00")
        );

        let serialized = serde_json::to_string(&snap).unwrap();
        assert!(!serialized.contains("918273"));
        assert!(!serialized.contains("445566"));

        let explicit_date = json!({
            "LastInventorySync": {"$oid": "6b0c57f1ce6770e8fa0f6aa7"},
            "MiscItems": [],
            "XPInfo": [],
            "Suits": [],
            "LongGuns": [],
            "Pistols": [],
            "Melee": [],
            "LastSortieReward": [{"SortieId": "sortie-custom", "Date": {"$date": {"$numberLong": "1796144400000"}}}],
            "LiteSortieReward": {"LiteSortieId": "archon-custom", "date": {"$date": {"$numberLong": "1796144400000"}}}
        });
        let snap2 = from_value(&explicit_date, &catalog, None, "test", "2026-12-02T09:00:00Z").unwrap();
        let act2 = snap2.activity.as_ref().unwrap();
        assert_eq!(act2.last_sortie_reward_id.as_deref(), Some("sortie-custom"));
        assert_eq!(act2.last_sortie_reward_at.as_deref(), Some("2026-12-01T17:00:00+00:00"));
        assert_eq!(act2.last_lite_sortie_reward_id.as_deref(), Some("archon-custom"));
        assert_eq!(act2.last_lite_sortie_reward_at.as_deref(), Some("2026-12-01T17:00:00+00:00"));
    }

    #[test]
    fn operator_amps_count_modular_parts_and_track_prism_mastery() {
        let catalog = crate::collection::catalog().unwrap();
        let sirocco = "/Lotus/Weapons/Operator/Pistols/DrifterPistol/DrifterPistolPlayerWeapon";
        let mote_prism = "/Lotus/Weapons/Sentients/OperatorAmplifiers/SentTrainingAmplifier/SentAmpTrainingBarrel";
        let mote_weapon = "/Lotus/Weapons/Sentients/OperatorAmplifiers/SentTrainingAmplifier/OperatorTrainingAmpWeapon";
        let raplak = "/Lotus/Weapons/Sentients/OperatorAmplifiers/Set1/Barrel/SentAmpSet1BarrelPartA";
        let propa = "/Lotus/Weapons/Corpus/OperatorAmplifiers/Set1/Chassis/CorpAmpSet1ChassisPartC";
        let certus = "/Lotus/Weapons/Corpus/OperatorAmplifiers/Set1/Grip/CorpAmpSet1GripPartC";
        let klamora_bp = "/Lotus/Weapons/Corpus/OperatorAmplifiers/Set1/Barrel/CorpAmpSet1BarrelPartCBlueprint";

        let raw = json!({
            "LastInventorySync": {"$oid": "6b0c57f1ce6770e8fa0f6aa7"},
            "MiscItems": [],
            "Recipes": [
                {"ItemType": klamora_bp, "ItemCount": 1}
            ],
            "XPInfo": [
                {"ItemType": sirocco, "XP": 450000},
                {"ItemType": mote_prism, "XP": 450000},
                {"ItemType": raplak, "XP": 450000}
            ],
            "Suits": [],
            "LongGuns": [],
            "Pistols": [],
            "Melee": [],
            "OperatorAmps": [
                {"ItemType": sirocco},
                {"ItemType": mote_weapon},
                {
                    "ItemType": "/Lotus/Weapons/Sentients/OperatorAmplifiers/OperatorAmpWeapon",
                    "ModularParts": [raplak, propa, certus]
                }
            ]
        });

        let snap = from_value(&raw, &catalog, None, "test", "2026-12-08T12:00:00Z").unwrap();
        assert_eq!(snap.counts.get(sirocco).copied(), Some(1));
        assert_eq!(snap.counts.get(mote_prism).copied(), Some(1));
        assert_eq!(snap.counts.get(raplak).copied(), Some(1));
        assert_eq!(snap.counts.get(propa).copied(), Some(1));
        assert_eq!(snap.counts.get(certus).copied(), Some(1));
        assert_eq!(snap.counts.get(klamora_bp).copied(), Some(1));
        assert_eq!(snap.ranks.get(sirocco).copied(), Some(30));
        assert_eq!(snap.ranks.get(mote_prism).copied(), Some(30));
        assert_eq!(snap.ranks.get(raplak).copied(), Some(30));
    }

    #[test]
    fn dynamic_daily_affiliation_keys_include_tau_and_respect_bounds() {
        let cat = crate::collection::catalog().unwrap();
        let mut v = json!({
            "LastInventorySync": {"$oid": "650000000000000000000000"},
            "MiscItems": [],
            "XPInfo": [],
            "Suits": [],
            "LongGuns": [],
            "Pistols": [],
            "Melee": [],
            "PlayerLevel": 12,
            "RegularCredits": 8000
        });
        v["Affiliations"] = json!([
            {"Tag": "TauFornaxSyndicate", "Title": 2, "Standing": 25000},
            {"Tag": "HighMoonSyndicate", "Title": 1, "Standing": 5000}
        ]);
        v["DailyAffiliationTauFornax"] = json!(18000);
        v["DailyAffiliationHighMoon"] = json!(22500);
        v["DailyAffiliationInvalidNeg"] = json!(-1);
        v["DailyAffiliationOverCap"] = json!(1_000_001);
        v["DailyAffiliationBad$Char"] = json!(500);
        let out = from_value(&v, &cat, None, "warframe-api-helper", "2026-12-11T10:00:00Z").unwrap();
        let standing = out.standing.as_ref().expect("standing snapshot");
        assert_eq!(standing.daily_remaining.get("DailyAffiliationTauFornax"), Some(&18000));
        assert_eq!(standing.daily_remaining.get("DailyAffiliationHighMoon"), Some(&22500));
        assert!(!standing.daily_remaining.contains_key("DailyAffiliationInvalidNeg"));
        assert!(!standing.daily_remaining.contains_key("DailyAffiliationOverCap"));
        assert!(!standing.daily_remaining.contains_key("DailyAffiliationBad$Char"));
        crate::collection::validate(&out, &cat).unwrap();
    }

    #[test]
    fn crew_ship_harnesses_merge_max_rank_and_use_exact_integer_thresholds() {
        let catalog = crate::collection::catalog().unwrap();
        let plexus = "/Lotus/Types/Game/CrewShip/RailJack/DefaultHarness";
        let excal = "/Lotus/Powersuits/Excalibur/Excalibur";
        let raw = json!({
            "LastInventorySync": {"$oid": "6b0c57f1ce6770e8fa0f6aa7"},
            "MiscItems": [],
            "XPInfo": [
                {"ItemType": excal, "XP": 899_999}
            ],
            "Suits": [],
            "LongGuns": [],
            "Pistols": [],
            "Melee": [],
            "CrewShipHarnesses": [
                {"ItemType": plexus, "XP": 0},
                {"ItemType": plexus, "XP": 900_000},
                {"ItemType": plexus}
            ]
        });
        let snap = from_value(&raw, &catalog, None, "test", "2026-12-08T12:00:00Z").unwrap();
        assert_eq!(snap.ranks.get(excal).copied(), Some(29));
        assert_eq!(snap.ranks.get(plexus).copied(), Some(30));

        let mut bad = raw.clone();
        bad["CrewShipHarnesses"] = json!([{"ItemType": plexus, "XP": "bad"}]);
        assert_eq!(
            from_value(&bad, &catalog, None, "test", "2026-12-08T12:00:00Z")
                .err()
                .expect("expected Err"),
            "ERR::INV_MASTERY_XP_INVALID"
        );
    }
}
