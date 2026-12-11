use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet, HashMap};
pub type LooseMods = BTreeMap<String, Option<u64>>;
pub type ModUsedBy = BTreeMap<String, Vec<String>>;

const MODDABLE_EQUIPMENT_GROUPS: &[&str] = &[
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
    "Scoops",
    "BeastClaws",
    "Hoverboards",
    "MechSuits",
    "CrewShipHarnesses",
    "SpecialItems",
    "DataKnives",
    "OperatorAmps",
];

fn extract_oid(value: &Value) -> Option<&str> {
    value
        .as_str()
        .or_else(|| value.get("$oid").and_then(Value::as_str))
        .or_else(|| value.get("oid").and_then(Value::as_str))
        .or_else(|| value.get("OID").and_then(Value::as_str))
        .filter(|s| !s.is_empty())
}

fn valid_lotus_id(id: &str) -> bool {
    id.starts_with("/Lotus/") && id.len() <= 512
}

/// Map each equipped mod instance transiently in memory (never persisting ItemId)
/// to the deduplicated, sorted list of equipment ItemTypes that equip that mod.
pub fn parse_used_by(value: &Value) -> Option<ModUsedBy> {
    let upgrades = value.get("Upgrades")?.as_array()?;
    let mut instance_to_mod: HashMap<&str, &str> = HashMap::with_capacity(upgrades.len());
    for entry in upgrades {
        let Some(mod_type) = entry.get("ItemType").and_then(Value::as_str) else {
            continue;
        };
        if !valid_lotus_id(mod_type) {
            continue;
        }
        if let Some(oid) = entry.get("ItemId").and_then(extract_oid) {
            instance_to_mod.insert(oid, mod_type);
        }
    }
    let mut used_by: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for group in MODDABLE_EQUIPMENT_GROUPS {
        let Some(rows) = value.get(*group).and_then(Value::as_array) else {
            continue;
        };
        for item in rows {
            let Some(equip_type) = item.get("ItemType").and_then(Value::as_str) else {
                continue;
            };
            if !valid_lotus_id(equip_type) {
                continue;
            }
            let Some(configs) = item.get("Configs").and_then(Value::as_array) else {
                continue;
            };
            for config in configs {
                let Some(slots) = config.get("Upgrades").and_then(Value::as_array) else {
                    continue;
                };
                for slot in slots {
                    let Some(oid) = extract_oid(slot) else {
                        continue;
                    };
                    if let Some(&mod_type) = instance_to_mod.get(oid) {
                        used_by
                            .entry(mod_type.to_owned())
                            .or_default()
                            .insert(equip_type.to_owned());
                    } else if valid_lotus_id(oid) {
                        used_by
                            .entry(oid.to_owned())
                            .or_default()
                            .insert(equip_type.to_owned());
                    }
                }
            }
        }
    }
    Some(
        used_by
            .into_iter()
            .map(|(mod_id, equips)| (mod_id, equips.into_iter().collect()))
            .collect(),
    )
}

pub fn validate_used_by(items: &ModUsedBy) -> Result<(), String> {
    if items.len() > 100_000
        || items.iter().any(|(mod_id, equips)| {
            !valid_lotus_id(mod_id)
                || equips.len() > 10_000
                || equips.iter().any(|equip_id| !valid_lotus_id(equip_id))
        })
    {
        return Err(crate::i18n_error::code("LOOSE_MOD_USAGE_INVALID"));
    }
    Ok(())
}

/// Preserve only anonymous rank-zero stacks; upgraded instances never qualify.
pub fn parse(value: &Value, ranks: Option<&BTreeMap<String, Option<BTreeMap<u32,u64>>>>) -> Option<LooseMods> {
    let ranks=ranks?;
    let rows=value["RawUpgrades"].as_array()?;
    let mut result:LooseMods=ranks.iter().map(|(id,rank)|(id.clone(),rank.as_ref().map(|_|0))).collect();
    for row in rows {
        let id=row["ItemType"].as_str()?;
        let count=row["ItemCount"].as_u64().or_else(||row["ItemCount"].as_str().and_then(|s|s.parse().ok()))?;
        if count==0 {continue;}
        let entry=result.get_mut(id)?;
        if entry.is_none(){continue;}
        let fingerprint=match row.get("UpgradeFingerprint") {
            None|Some(Value::Null)=>Some(0),
            Some(Value::String(s)) if s.is_empty()=>Some(0),
            Some(Value::String(s))=>serde_json::from_str::<Value>(s).ok().filter(Value::is_object).and_then(|v|match v.get("lvl"){None=>Some(0),Some(n)=>n.as_u64()}),
            _=>None,
        };
        let anonymous=match row.get("ItemId") {
            None|Some(Value::Null)=>Some(true),
            Some(Value::String(s))=>Some(s.is_empty()),
            Some(Value::Object(o))=>match o.get("$oid").or_else(||o.get("oid")) {None|Some(Value::Null)=>Some(true),Some(Value::String(s))=>Some(s.is_empty()),_=>None},
            _=>None,
        };
        match (fingerprint,anonymous) {
            (Some(0),Some(true))=>*entry=entry.unwrap().checked_add(count).filter(|n|*n<=1_000_000_000),
            (None,_)|(_,None)=>*entry=None,
            _=>{},
        }
    }
    Some(result)
}
pub fn validate(items:&LooseMods)->Result<(),String>{
    if items.len()>100000||items.iter().any(|(id,n)|!id.starts_with("/Lotus/")||id.len()>512||n.is_some_and(|n|n>1_000_000_000)){return Err(crate::i18n_error::code("LOOSE_MOD_INVENTORY_INVALID"));}Ok(())
}
#[cfg(test)]
mod tests {
 use super::*;
 use serde_json::json;
 #[test]
 fn loose_mod_only_anonymous_rank_zero_stacks_qualify(){
  let ranks=BTreeMap::from([("/Lotus/Mod".into(),Some(BTreeMap::from([(0,12),(1,3)])))]);
  let data=json!({"RawUpgrades":[
   {"ItemType":"/Lotus/Mod","ItemCount":4},
   {"ItemType":"/Lotus/Mod","ItemCount":"2","UpgradeFingerprint":"{\"lvl\":0}","ItemId":{"$oid":""}},
   {"ItemType":"/Lotus/Mod","ItemCount":6,"ItemId":{"$oid":"private-instance"}},
   {"ItemType":"/Lotus/Mod","ItemCount":3,"UpgradeFingerprint":"{\"lvl\":1}"}
  ]});
  assert_eq!(parse(&data,Some(&ranks)).unwrap()["/Lotus/Mod"],Some(6));
  assert!(parse(&data,None).is_none());
 }
 #[test]
 fn loose_mod_unknown_identity_or_rank_is_not_zero(){
  let ranks=BTreeMap::from([("/Lotus/Mod".into(),Some(BTreeMap::from([(0,1)])))]);
  let data=json!({"RawUpgrades":[{"ItemType":"/Lotus/Mod","ItemCount":1,"ItemId":7}]});
  assert_eq!(parse(&data,Some(&ranks)).unwrap()["/Lotus/Mod"],None);
  let unknown=BTreeMap::from([("/Lotus/Mod".into(),None)]);
  assert_eq!(parse(&json!({"RawUpgrades":[]}),Some(&unknown)).unwrap()["/Lotus/Mod"],None);
  assert!(validate(&BTreeMap::from([("bad-id".into(),Some(1))])).is_err());
 }
 #[test]
 fn loose_mod_snapshot_capture_and_round_trip(){
  let raw=json!({"LastInventorySync":{"$oid":"650000000000000000000000"},"MiscItems":[],"XPInfo":[],"Suits":[],"LongGuns":[],"Pistols":[],"Melee":[],"PlayerLevel":12,"RegularCredits":8000,
   "RawUpgrades":[{"ItemType":"/Lotus/Upgrades/Test","ItemCount":3}],
   "Upgrades":[{"ItemType":"/Lotus/Upgrades/Test","UpgradeFingerprint":"{\"lvl\":0}","ItemId":{"$oid":"private"}}]});
  let snapshot=crate::inventory_data::from_value(&raw,&crate::collection::catalog().unwrap(),None,"test","2026-10-24T00:00:00Z").unwrap();
  assert_eq!(snapshot.upgrade_counts_by_rank.as_ref().unwrap()["/Lotus/Upgrades/Test"].as_ref().unwrap()[&0],4);
  assert_eq!(snapshot.loose_unranked_mods.as_ref().unwrap()["/Lotus/Upgrades/Test"],Some(3));
  let text=serde_json::to_string(&snapshot).unwrap();
  assert!(!text.contains("private"));
  let restored:crate::collection::Snapshot=serde_json::from_str(&text).unwrap();
  assert_eq!(restored.loose_unranked_mods,snapshot.loose_unranked_mods);
  let mut old=serde_json::to_value(&snapshot).unwrap();old.as_object_mut().unwrap().remove("looseUnrankedMods");
  assert!(serde_json::from_value::<crate::collection::Snapshot>(old).unwrap().loose_unranked_mods.is_none());
 }
 #[test]
 fn mod_used_by_maps_across_equipment_deduplicates_and_drops_item_ids(){
  let raw=json!({
   "LastInventorySync":{"$oid":"650000000000000000000000"},
   "MiscItems":[],"XPInfo":[],"PlayerLevel":12,"RegularCredits":8000,
   "Upgrades":[
    {"ItemType":"/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod","ItemId":{"$oid":"5f0000000000000000000001"}},
    {"ItemType":"/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod","ItemId":{"$oid":"5f0000000000000000000002"}},
    {"ItemType":"/Lotus/Upgrades/Mods/Warframe/AvatarHealthMaxMod","ItemId":"5f0000000000000000000003"},
    {"ItemType":"/Lotus/Upgrades/Mods/Railjack/PlexusMod","ItemId":{"oid":"5f0000000000000000000004"}},
    {"ItemType":"/Lotus/Upgrades/Mods/Pistol/WeaponCritChanceMod","ItemId":"5f0000000000000000000005"},
    {"ItemType":"/Lotus/Upgrades/Mods/DataSpike/Cipher/AutoHackMod","ItemId":"5f0000000000000000000006"}
   ],
   "Suits":[
    {"ItemType":"/Lotus/Powersuits/Excalibur/Excalibur","Configs":[
     {"Upgrades":["",null,"5f0000000000000000000003"]},
     {"Upgrades":["5f0000000000000000000003"]}
    ]}
   ],
   "LongGuns":[
    {"ItemType":"/Lotus/Weapons/Tenno/Rifle/SomaPrime","Configs":[{"Upgrades":["5f0000000000000000000001","unknown-oid"]}]},
    {"ItemType":"/Lotus/Weapons/Tenno/Rifle/BratonPrime","Configs":[{"Upgrades":[{"$oid":"5f0000000000000000000002"}]}]}
   ],
   "Pistols":[],
   "Melee":[],
   "SentinelWeapons":[
    {"ItemType":"/Lotus/Types/Sentinels/SentinelWeapons/LaserRifle","Configs":[{"Upgrades":["5f0000000000000000000001"]}]}
   ],
   "CrewShipHarnesses":[
    {"ItemType":"/Lotus/Types/Game/CrewShip/RailJack/DefaultHarness","Configs":[{"Upgrades":["5f0000000000000000000004"]}]}
   ],
   "SpecialItems":[
    {"ItemType":"/Lotus/Powersuits/Cowgirl/Pistols/CowgirlPistols","Configs":[{"Upgrades":["5f0000000000000000000005"]}]}
   ],
   "DataKnives":[
    {"ItemType":"/Lotus/Weapons/Tenno/HackingDevices/TnHackingDevice/TnHackingDeviceWeapon","Configs":[{"Upgrades":["5f0000000000000000000006"]}]}
   ]
  });
  let snapshot=crate::inventory_data::from_value(&raw,&crate::collection::catalog().unwrap(),None,"test","2026-10-24T00:00:00Z").unwrap();
  let used_by=snapshot.mod_used_by.as_ref().unwrap();
  assert_eq!(
   used_by["/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod"],
   vec![
    "/Lotus/Types/Sentinels/SentinelWeapons/LaserRifle",
    "/Lotus/Weapons/Tenno/Rifle/BratonPrime",
    "/Lotus/Weapons/Tenno/Rifle/SomaPrime"
   ]
  );
  assert_eq!(
   used_by["/Lotus/Upgrades/Mods/Warframe/AvatarHealthMaxMod"],
   vec!["/Lotus/Powersuits/Excalibur/Excalibur"]
  );
  assert_eq!(
   used_by["/Lotus/Upgrades/Mods/Railjack/PlexusMod"],
   vec!["/Lotus/Types/Game/CrewShip/RailJack/DefaultHarness"]
  );
  assert_eq!(
   used_by["/Lotus/Upgrades/Mods/Pistol/WeaponCritChanceMod"],
   vec!["/Lotus/Powersuits/Cowgirl/Pistols/CowgirlPistols"]
  );
  assert_eq!(
   used_by["/Lotus/Upgrades/Mods/DataSpike/Cipher/AutoHackMod"],
   vec!["/Lotus/Weapons/Tenno/HackingDevices/TnHackingDevice/TnHackingDeviceWeapon"]
  );
  let serialized=serde_json::to_string(&snapshot).unwrap();
  assert!(serialized.contains("modUsedBy"));
  for private_oid in [
   "5f0000000000000000000001",
   "5f0000000000000000000002",
   "5f0000000000000000000003",
   "5f0000000000000000000004",
   "unknown-oid"
  ] {
   assert!(!serialized.contains(private_oid), "private ItemId leaked: {private_oid}");
  }
  let restored=crate::collection::parse(&serialized).unwrap();
  assert_eq!(restored.mod_used_by,snapshot.mod_used_by);
 }
 #[test]
 fn mod_used_by_absent_without_upgrades_and_rejects_non_lotus_ids(){
  assert!(parse_used_by(&json!({"Suits":[]})).is_none());
  assert_eq!(parse_used_by(&json!({"Upgrades":[],"Suits":[]})).unwrap(),BTreeMap::new());
  assert!(validate_used_by(&BTreeMap::from([("5f0000000000000000000001".into(),vec!["/Lotus/Suits/A".into()])])).is_err());
  assert!(validate_used_by(&BTreeMap::from([("/Lotus/Mod".into(),vec!["5f0000000000000000000001".into()])])).is_err());
 }
 #[test]
 fn mod_used_by_supports_beast_claws_and_direct_lotus_ids(){
  let raw=json!({
   "Upgrades":[],
   "Scoops":[{"ItemType":"/Lotus/Types/Friendly/Pets/KavatClaws","Configs":[{"Upgrades":["/Lotus/Upgrades/Mods/Sentinel/Kubrow/KubrowCritMod"]}]}],
   "BeastClaws":[{"ItemType":"/Lotus/Types/Friendly/Pets/KubrowClaws","Configs":[{"Upgrades":["/Lotus/Upgrades/Mods/Sentinel/Kubrow/KubrowCritMod"]}]}]
  });
  let used_by=parse_used_by(&raw).unwrap();
  assert_eq!(
   used_by["/Lotus/Upgrades/Mods/Sentinel/Kubrow/KubrowCritMod"],
   vec![
    "/Lotus/Types/Friendly/Pets/KavatClaws",
    "/Lotus/Types/Friendly/Pets/KubrowClaws"
   ]
  );
 }
}
