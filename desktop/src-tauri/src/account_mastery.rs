//! Account mastery from historical XP ledger and the versioned offline node/rank table.
use crate::collection::{MasteryAccount, MasteryProgress};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
#[derive(Clone, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MasteryCoverage {
    pub equipment_records: u32,
    pub unknown_equipment_records: u32,
    pub unknown_mission_records: u32,
    pub source_sha256: String,
    pub complete: bool,
    pub known_xp: u64,
    #[serde(default)]
    pub unknown_mission_ids: Vec<String>,
    #[serde(default)]
    pub unknown_equipment_ids: Vec<String>,
}
fn n(v: &Value) -> Option<u64> {
    v.as_u64().or_else(|| v.as_str()?.parse().ok())
}
fn rank(xp: u64, per: u64, cap: u64) -> u64 {
    // Integer comparisons avoid floating-point boundary rounding.
    (0..=cap)
        .take_while(|r| r * r * (if per == 200 { 1000 } else { 500 }) <= xp)
        .last()
        .unwrap_or(0)
}
pub fn complete(value: &Value, account: &mut MasteryAccount) {
    let table = crate::collection::catalog_cache::load_mastery_sources_arc();
    complete_with_table(value, account, &table);
}
pub fn complete_with_table(value: &Value, account: &mut MasteryAccount, table: &Value) {
    let mut ledger = BTreeMap::<String, u64>::new();
    let mut xp_info_valid = value["XPInfo"].is_array();
    let mut unknown_equipment = 0;
    let mut unknown_missions = 0;
    let mut unknown_mission_ids = BTreeSet::new();
    let mut unknown_equipment_ids = BTreeSet::new();
    for row in value["XPInfo"].as_array().into_iter().flatten() {
        match (row["ItemType"].as_str(), n(&row["XP"])) {
            (Some(id), Some(xp)) => {
                ledger
                    .entry(id.into())
                    .and_modify(|n| *n = (*n).max(xp))
                    .or_insert(xp);
            }
            _ => xp_info_valid = false,
        }
    }
    // Plexus lives in owned harnesses, not reliably in XPInfo. Merge by type,
    // taking the maximum, so duplicate owned copies never grant double mastery.
    let mut plexus = BTreeSet::new();
    match value.get("CrewShipHarnesses") {
        None | Some(Value::Null) => {}
        Some(Value::Array(rows)) => {
            for row in rows {
                let xp = match row.get("XP") {
                    None | Some(Value::Null) => Some(0),
                    Some(v) => n(v),
                };
                if let (Some(id), Some(xp)) = (row["ItemType"].as_str(), xp) {
                    plexus.insert(id.to_owned());
                    ledger
                        .entry(id.into())
                        .and_modify(|n| *n = (*n).max(xp))
                        .or_insert(xp);
                } else {
                    xp_info_valid = false;
                }
            }
        }
        Some(_) => xp_info_valid = false,
    }
    let mut equipment_xp = 0;
    for (id, xp) in &ledger {
        if *xp == 0 {
            continue;
        }
        let rule = &table["equipment"][id];
        let fields = if plexus.contains(id) {
            Some((200, 30))
        } else {
            n(&rule["xpPerRank"]).zip(n(&rule["maxRank"]))
        };
        if let Some((per, cap)) = fields {
            equipment_xp += rank(*xp, per, cap) * per;
        } else {
            // Unmapped newly released equipment degrades coverage rather than erasing known mastery XP.
            unknown_equipment += 1;
            unknown_equipment_ids.insert(id.clone());
        }
    }
    let mut node_xp = 0;
    let mut normal = BTreeSet::new();
    let mut steel = BTreeSet::new();
    let mut junctions = BTreeSet::new();
    let mut steel_junctions = BTreeSet::new();
    let mut missions_valid = true;
    if let Some(rows) = value["Missions"].as_array() {
        for row in rows {
            let Some(tag) = row["Tag"].as_str() else {
                missions_valid = false;
                unknown_missions += 1;
                continue;
            };
            let parse_opt = |v: &Value| if v.is_null() { Some(0) } else { n(v) };
            let (Some(completes), Some(tier)) =
                (parse_opt(&row["Completes"]), parse_opt(&row["Tier"]))
            else {
                missions_valid = false;
                unknown_missions += 1;
                continue;
            };
            if tag.ends_with("Junction") && tag.contains("To") {
                if completes > 0 {
                    junctions.insert(tag);
                }
                if completes >= 2 || (completes >= 1 && tier >= 1) {
                    steel_junctions.insert(tag);
                }
            } else if n(&table["nodeXp"][tag]).unwrap_or(0) > 0 {
                // AlecaFrame counts recorded positive-XP mission entries. The
                // second steel-path contribution depends on Tier, not Completes.
                normal.insert(tag);
                if tier > 0 {
                    steel.insert(tag);
                }
            } else if !table["knownNodes"]
                .as_array()
                .map(|rows| rows.iter().any(|v| v.as_str() == Some(tag)))
                .unwrap_or(false)
            {
                // Original GetCompletionXP uses nodeXP.GetOrDefault(Tag):
                // unmapped mission tags contribute zero, not an unknown total.
                unknown_missions += 1;
                unknown_mission_ids.insert(tag.to_owned());
            }
        }
        for tag in normal.iter().chain(steel.iter()) {
            node_xp += n(&table["nodeXp"][*tag]).unwrap_or(0);
        }
        node_xp += 1000 * (junctions.len() + steel_junctions.len()) as u64;
        {
            // These counters are projections onto the active node catalogue.
            // Unmapped mission records remain visible in coverage and contribute zero.
            let progress = |current: usize, max: u32| {
                Some(MasteryProgress {
                    current: current as u32,
                    max: max.max(current as u32),
                })
            };
            let max = n(&table["normalNodeCount"]).unwrap_or(168) as u32;
            let junction_max = n(&table["junctionCount"]).unwrap_or(13) as u32;
            account.star_normal = progress(normal.len(), max);
            account.star_steel = progress(steel.len(), max);
            account.junctions = progress(junctions.len(), junction_max);
            account.steel_junctions = progress(steel_junctions.len(), junction_max);
        }
    } else {
        missions_valid = false;
    }
    let known_xp = equipment_xp
        + node_xp
        + 1500
            * (account.railjack.as_ref().map(|p| p.current).unwrap_or(0)
                + account.duviri.as_ref().map(|p| p.current).unwrap_or(0)) as u64;
    account.total_xp = if xp_info_valid && missions_valid {
        account
            .railjack
            .as_ref()
            .zip(account.duviri.as_ref())
            .map(|_| known_xp)
    } else {
        None
    };
    account.coverage = Some(MasteryCoverage {
        unknown_mission_ids: unknown_mission_ids.into_iter().collect(),
        unknown_equipment_ids: unknown_equipment_ids.into_iter().collect(),
        equipment_records: ledger.len() as u32,
        unknown_equipment_records: unknown_equipment,
        unknown_mission_records: unknown_missions,
        source_sha256: table["sourceSha256"].as_str().unwrap_or("").into(),
        known_xp,
        complete: account.total_xp.is_some() && unknown_equipment == 0,
    });
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn account() -> MasteryAccount {
        MasteryAccount {
            railjack: Some(MasteryProgress {
                current: 1,
                max: 50,
            }),
            duviri: Some(MasteryProgress {
                current: 2,
                max: 40,
            }),
            ..Default::default()
        }
    }
    #[test]
    fn boundaries() {
        assert_eq!(rank(899999, 200, 30), 29);
        assert_eq!(rank(1600000, 200, 40), 40);
        assert_eq!(rank(800000, 100, 40), 40);
    }
    #[test]
    fn empty_is_complete_only_with_all_sections() {
        let mut a = account();
        complete(
            &json!({"XPInfo":[],"Missions":[],"CrewShipHarnesses":[]}),
            &mut a,
        );
        assert_eq!(a.total_xp, Some(4500));
        assert_eq!(a.star_normal.unwrap().max, 168);
    }
    #[test]
    fn unknown_equipment_degrades_coverage_but_preserves_known_total_xp() {
        let table = crate::collection::catalog_cache::load_mastery_sources_from_dir(None);
        let (known_id, known_rule) = table["equipment"]
            .as_object()
            .unwrap()
            .iter()
            .find(|(_, r)| r["xpPerRank"] == 200 && r["maxRank"] == 30)
            .unwrap();
        assert_eq!(known_rule["xpPerRank"], 200);

        let mut a = account();
        complete(
            &json!({
                "XPInfo": [
                    {"ItemType": known_id, "XP": 900000},
                    {"ItemType": "/Lotus/Powersuits/NewlyReleased/FutureFrame", "XP": 900000}
                ],
                "Missions": [{"Tag": "SolNode4", "Completes": 1}],
                "CrewShipHarnesses": []
            }),
            &mut a,
        );
        // 4500 (intrinsics) + 6000 (known rank 30 frame) + 51 (SolNode4)
        assert_eq!(a.total_xp, Some(10551));
        let cov = a.coverage.unwrap();
        assert!(!cov.complete);
        assert_eq!(cov.known_xp, 10551);
        assert_eq!(cov.unknown_equipment_records, 1);
        assert_eq!(
            cov.unknown_equipment_ids,
            vec!["/Lotus/Powersuits/NewlyReleased/FutureFrame"]
        );
    }
    #[test]
    fn unknown_equipment_alone_still_reports_known_intrinsics_with_incomplete_coverage() {
        let mut a = account();
        complete(
            &json!({"XPInfo":[{"ItemType":"/Lotus/Unknown","XP":1000}],"Missions":[],"CrewShipHarnesses":[]}),
            &mut a,
        );
        assert_eq!(a.total_xp, Some(4500));
        let cov = a.coverage.unwrap();
        assert!(!cov.complete);
        assert_eq!(cov.known_xp, 4500);
        assert_eq!(cov.unknown_equipment_records, 1);
        assert_eq!(cov.unknown_equipment_ids, vec!["/Lotus/Unknown"]);
    }
    #[test]
    fn malformed_xp_or_missions_still_rejects_total_xp() {
        let mut bad_xp_row = account();
        complete(
            &json!({"XPInfo":[{"ItemType":"/Lotus/Unknown","XP":"bad"}],"Missions":[],"CrewShipHarnesses":[]}),
            &mut bad_xp_row,
        );
        assert!(bad_xp_row.total_xp.is_none());
        assert!(!bad_xp_row.coverage.unwrap().complete);

        let mut missing_missions = account();
        complete(&json!({"XPInfo":[],"CrewShipHarnesses":[]}), &mut missing_missions);
        assert!(missing_missions.total_xp.is_none());
        assert!(!missing_missions.coverage.unwrap().complete);

        let mut malformed_mission_row = account();
        complete(
            &json!({"XPInfo":[],"Missions":[{"Completes":1}],"CrewShipHarnesses":[]}),
            &mut malformed_mission_row,
        );
        assert!(malformed_mission_row.total_xp.is_none());
        assert!(!malformed_mission_row.coverage.unwrap().complete);

        let mut missing_intrinsics = MasteryAccount::default();
        complete(
            &json!({"XPInfo":[],"Missions":[],"CrewShipHarnesses":[]}),
            &mut missing_intrinsics,
        );
        assert!(missing_intrinsics.total_xp.is_none());
        assert!(!missing_intrinsics.coverage.unwrap().complete);
    }
    #[test]
    fn runtime_override_table_resolves_new_equipment_without_rebuild() {
        let override_table = json!({
            "equipment": {
                "/Lotus/Powersuits/NewlyReleased/FutureFrame": { "xpPerRank": 200, "maxRank": 30 }
            },
            "nodeXp": {},
            "knownNodes": [],
            "normalNodeCount": 168,
            "sourceSha256": "hot-override-sha"
        });
        let mut a = account();
        complete_with_table(
            &json!({
                "XPInfo": [{"ItemType": "/Lotus/Powersuits/NewlyReleased/FutureFrame", "XP": 900000}],
                "Missions": [],
                "CrewShipHarnesses": []
            }),
            &mut a,
            &override_table,
        );
        assert_eq!(a.total_xp, Some(10500));
        let cov = a.coverage.unwrap();
        assert!(cov.complete);
        assert_eq!(cov.source_sha256, "hot-override-sha");
        assert!(cov.unknown_equipment_ids.is_empty());
    }
    #[test]
    fn missing_tier_defaults_like_csharp() {
        let mut a = account();
        complete(
            &json!({"XPInfo":[],"CrewShipHarnesses":[],"Missions":[{"Tag":"SolNode4","Completes":1}]}),
            &mut a,
        );
        assert_eq!(a.total_xp, Some(4551));
        assert_eq!(a.star_steel.unwrap().current, 0);
    }
    #[test]
    fn unmapped_mission_uses_original_zero_xp_lookup() {
        let mut a = account();
        complete(
            &json!({"XPInfo":[],"CrewShipHarnesses":[],"Missions":[{"Tag":"SolNode4"},{"Tag":"FutureNode"}]}),
            &mut a,
        );
        assert_eq!(a.total_xp, Some(4551));
        assert_eq!(a.star_normal.unwrap().current, 1);
        assert_eq!(a.coverage.unwrap().unknown_mission_records, 1);
    }
    #[test]
    fn steel_and_junction_deduplicate() {
        let mut a = account();
        complete(
            &json!({"XPInfo":[],"CrewShipHarnesses":[],"Missions":[{"Tag":"SolNode4","Completes":1,"Tier":1},{"Tag":"SolNode4","Completes":1,"Tier":1},{"Tag":"EarthToVenusJunction","Completes":2,"Tier":0}]}),
            &mut a,
        );
        assert_eq!(a.total_xp, Some(4500 + 102 + 2000));
        assert_eq!(a.steel_junctions.unwrap().current, 1);
    }
    #[test]
    fn missing_xp_ledger_is_not_complete() {
        let mut a = account();
        complete(&json!({"Missions":[],"CrewShipHarnesses":[]}), &mut a);
        assert!(a.total_xp.is_none());
    }
    #[test]
    fn junction_mastery_does_not_require_node_xp_entry() {
        let mut a = account();
        complete(&json!({"XPInfo":[],"CrewShipHarnesses":[],"Missions":[
            {"Tag":"NewPlanetToOtherPlanetJunction","Completes":2}
        ]}), &mut a);
        assert_eq!(a.total_xp, Some(6500));
        assert_eq!(a.junctions.unwrap().current, 1);
        assert_eq!(a.steel_junctions.unwrap().current, 1);
    }

    #[test]
    fn kdrive_decks_grant_six_thousand_at_rank_thirty() {
        let table = crate::collection::catalog_cache::load_mastery_sources_from_dir(None);
        let decks: Vec<_> = table["equipment"].as_object().unwrap().iter()
            .filter(|(id, _)| id.contains("Hoverboard") && id.ends_with("Deck")).collect();
        assert!(!decks.is_empty());
        for (id, rule) in decks {
            assert_eq!(rule["xpPerRank"], 200);
            let mut a = account();
            complete(&json!({"XPInfo":[{"ItemType":id,"XP":900000}],"Missions":[],"CrewShipHarnesses":[]}), &mut a);
            assert_eq!(a.total_xp, Some(10500));
        }
    }

    #[test]
    fn absent_crew_ship_harnesses_defaults_to_zero_plexus_xp() {
        let mut a = account();
        complete(&json!({"XPInfo":[],"Missions":[]}), &mut a);
        assert_eq!(a.total_xp, Some(4500));
    }

    #[test]
    fn malformed_crew_ship_harnesses_keeps_total_unknown() {
        let mut a = account();
        complete(&json!({"XPInfo":[],"Missions":[],"CrewShipHarnesses":{}}), &mut a);
        assert!(a.total_xp.is_none());
    }

    #[test]
    fn unleveled_crew_ship_harness_omitted_xp_defaults_to_zero() {
        let mut a = account();
        complete(
            &json!({"XPInfo":[],"Missions":[],"CrewShipHarnesses":[{"ItemType":"/Lotus/Types/Game/CrewShip/RailJack/DefaultHarness"}]}),
            &mut a,
        );
        assert_eq!(a.total_xp, Some(4500));
    }

    #[test]
    fn malformed_crew_ship_harness_xp_keeps_total_unknown() {
        let mut a = account();
        complete(
            &json!({"XPInfo":[],"Missions":[],"CrewShipHarnesses":[{"ItemType":"/Lotus/Types/Game/CrewShip/RailJack/DefaultHarness","XP":"bad"}]}),
            &mut a,
        );
        assert!(a.total_xp.is_none());
    }

    #[test]
    fn malformed_mission_completes_or_tier_flags_unknown_mission_record() {
        let raw = json!({
            "XPInfo": [],
            "Missions": [{"Tag": "SolNode1", "Completes": "corrupt", "Tier": "corrupt"}]
        });
        let mut a = account();
        complete(&raw, &mut a);
        assert_eq!(a.coverage.as_ref().unwrap().unknown_mission_records, 1);
        assert!(a.total_xp.is_none());

        let missing_fields = json!({
            "XPInfo": [],
            "Missions": [{"Tag": "SolNode1"}]
        });
        let mut b = account();
        complete(&missing_fields, &mut b);
        assert_eq!(b.coverage.as_ref().unwrap().unknown_mission_records, 0);
    }

    #[test]
    fn replayed_steel_path_junction_and_extra_junctions_stay_valid() {
        let mut a = account();
        let mut missions = vec![json!({"Tag": "EarthToVenusJunction", "Completes": 3, "Tier": 0})];
        for idx in 1..=14 {
            missions.push(json!({"Tag": format!("Planet{idx}ToNext{idx}Junction"), "Completes": 1, "Tier": 1}));
        }
        complete(&json!({"XPInfo": [], "CrewShipHarnesses": [], "Missions": missions}), &mut a);
        assert_eq!(a.junctions.as_ref().map(|p| (p.current, p.max)), Some((15, 15)));
        assert_eq!(a.steel_junctions.as_ref().map(|p| (p.current, p.max)), Some((15, 15)));
        let s = crate::collection::Snapshot {
            schema_version: 1,
            captured_at: "2026-10-23T00:00:00Z".into(),
            source: "test".into(),
            mastery_account: Some(a),
            ..Default::default()
        };
        assert!(
            crate::collection::validate(&s, &crate::collection::Catalog { items: vec![] }).is_ok()
        );
    }
}
