//! Decode only inventory-owned randomized mods; fingerprints never leave this module.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::OnceLock;

#[derive(Deserialize)]
struct RawWeapon {
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    category: Option<String>,
    #[serde(default)]
    slug: Option<String>,
    #[serde(rename = "omegaAtt", default)]
    omega_att: Option<f64>,
}

#[derive(Deserialize)]
struct RawAttribute {
    #[serde(default)]
    slug: Option<String>,
}

#[derive(Deserialize)]
struct RawMultiplier {
    #[serde(rename = "goodModifiersCount")]
    good_modifiers_count: Option<u64>,
    #[serde(rename = "badModifiersCount")]
    bad_modifiers_count: Option<u64>,
    #[serde(rename = "goodModifierMultiplier")]
    good_modifier_multiplier: Option<f64>,
    #[serde(rename = "badModifierMultiplier")]
    bad_modifier_multiplier: Option<f64>,
}

#[derive(Deserialize)]
struct RawRivenCatalog {
    #[serde(default)]
    types: HashMap<String, Value>,
    #[serde(default)]
    weapons: Vec<RawWeapon>,
    #[serde(default)]
    attributes: Vec<RawAttribute>,
    #[serde(default)]
    multipliers: Vec<RawMultiplier>,
}

struct WeaponEntry {
    id: Option<String>,
    name: Option<String>,
    category: Option<String>,
    slug: Option<String>,
    omega_att: Option<f64>,
}

struct MultiplierEntry {
    good: f64,
    bad: f64,
}

struct RivenCatalog {
    types: HashMap<String, Value>,
    weapons: Vec<WeaponEntry>,
    weapons_by_id: HashMap<String, usize>,
    weapon_slugs: HashSet<String>,
    attribute_slugs: HashSet<String>,
    multipliers: HashMap<(u64, u64), MultiplierEntry>,
    weapons_by_variant_key: HashMap<String, Vec<usize>>,
}

fn canonical_riven_family(name: &str) -> String {
    match name {
        "Pangolin Prime" => return "Pangolin Sword".into(),
        "Prisma Dual Decurions" => return "Dual Decurion".into(),
        _ => {}
    }
    const PREFIXES: &[&str] = &[
        "Tenet ", "Kuva ", "Coda ", "Prisma ", "Dex ", "Mara ", "Carmine ", "Sancti ",
        "Secura ", "Telos ", "Rakta ", "Synoid ", "Vaykor ", "Ceti ", "Mk1-", "MK1-", "Prime ",
    ];
    const SUFFIXES: &[&str] = &[" Prime", " Wraith", " Vandal", " Prisma", " Umbra"];
    let mut s = name.trim();
    loop {
        let mut changed = false;
        for p in PREFIXES {
            if let Some(rest) = s.strip_prefix(p) {
                s = rest.trim();
                changed = true;
            }
        }
        for suf in SUFFIXES {
            if let Some(rest) = s.strip_suffix(suf) {
                s = rest.trim();
                changed = true;
            }
        }
        if !changed {
            break;
        }
    }
    s.to_owned()
}

fn resolved_weapon_category(
    compat: &str,
    catalog_category: Option<&str>,
    current: Option<&str>,
) -> Option<String> {
    if current == Some("arch")
        || (compat.contains("/Archwing/")
            && !matches!(
                current,
                Some("melee" | "rifle" | "shotgun" | "pistol" | "kitgun" | "zaw")
            )
            && !catalog_category.is_some_and(|c| {
                matches!(
                    c.to_ascii_lowercase().as_str(),
                    "melee" | "rifle" | "shotgun" | "pistol" | "kitgun" | "zaw"
                )
            }))
    {
        return Some("arch".into());
    }
    if compat.contains("/SentinelWeapons/")
        || compat.contains("/MoaPetComponents/")
        || compat.contains("/ZanukaPets/")
        || current == Some("companion weapon")
    {
        return Some("companion weapon".into());
    }
    catalog_category
        .map(str::to_lowercase)
        .or_else(|| current.map(str::to_owned))
}

fn riven_catalog() -> &'static RivenCatalog {
    static CATALOG: OnceLock<RivenCatalog> = OnceLock::new();
    CATALOG.get_or_init(|| {
        let raw: RawRivenCatalog =
            serde_json::from_str(include_str!("../../public/riven-catalog.json"))
                .expect("bundled riven catalogue");
        let mut weapons = Vec::with_capacity(raw.weapons.len());
        let mut weapons_by_id = HashMap::with_capacity(raw.weapons.len());
        let mut weapon_slugs = HashSet::with_capacity(raw.weapons.len());
        let mut weapons_by_variant_key: HashMap<String, Vec<usize>> = HashMap::new();
        for w in raw.weapons {
            let idx = weapons.len();
            if let Some(id) = w.id.as_ref() {
                weapons_by_id.entry(id.clone()).or_insert(idx);
            }
            if let Some(slug) = w.slug.as_ref() {
                weapon_slugs.insert(slug.clone());
            }
            if w.id.is_some() && w.omega_att.is_some() {
                if let Some(name) = w.name.as_deref() {
                    let exact = weapons_by_variant_key.entry(name.to_owned()).or_default();
                    if exact.last() != Some(&idx) {
                        exact.push(idx);
                    }
                    if w.slug.is_none() {
                        let family = canonical_riven_family(name);
                        if family != name && !family.is_empty() {
                            let by_family = weapons_by_variant_key.entry(family).or_default();
                            if by_family.last() != Some(&idx) {
                                by_family.push(idx);
                            }
                        }
                    }
                }
            }
            weapons.push(WeaponEntry {
                id: w.id,
                name: w.name,
                category: w.category,
                slug: w.slug,
                omega_att: w.omega_att,
            });
        }
        let attribute_slugs = raw
            .attributes
            .into_iter()
            .filter_map(|a| a.slug)
            .collect();
        let mut multipliers = HashMap::with_capacity(raw.multipliers.len());
        for m in raw.multipliers {
            if let (Some(g_cnt), Some(b_cnt), Some(good), Some(bad)) = (
                m.good_modifiers_count,
                m.bad_modifiers_count,
                m.good_modifier_multiplier,
                m.bad_modifier_multiplier,
            ) {
                multipliers.entry((g_cnt, b_cnt)).or_insert(MultiplierEntry { good, bad });
            }
        }
        RivenCatalog {
            types: raw.types,
            weapons,
            weapons_by_id,
            weapon_slugs,
            attribute_slugs,
            multipliers,
            weapons_by_variant_key,
        }
    })
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RivenAttribute {
    pub slug: String,
    pub name: String,
    pub value: f64,
    pub positive: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub roll_quality: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub values_by_rank: Option<Vec<f64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ranges_by_rank: Option<Vec<[f64; 2]>>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnedRiven {
    pub id: String,
    pub name: String,
    pub weapon_slug: Option<String>,
    pub weapon_name: Option<String>,
    pub category: Option<String>,
    pub rank: u32,
    pub max_rank: u32,
    pub mastery_level: u32,
    pub rerolls: u32,
    pub polarity: String,
    pub attributes: Vec<RivenAttribute>,
    pub veiled: bool,
    pub tradeable: bool,
    pub blocked_reason: Option<String>,
    pub quantity: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub challenge: Option<RivenChallenge>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub weapon_previews: Vec<RivenWeaponPreview>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RivenWeaponPreview {
    pub weapon_id: String,
    pub weapon_name: String,
    pub disposition: f64,
    pub attributes: Vec<RivenAttribute>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RivenChallenge {
    pub id: String,
    pub group: String,
    pub description: String,
    pub progress: Option<f64>,
    pub required: Option<f64>,
}
fn veiled_challenge(fp:&Value,t:&Value,raw:bool)->RivenChallenge {
    if raw {return RivenChallenge{id:"PREVEILED_ID".into(),group:"Challenge not generated".into(),description:"Equip this Riven to reveal its challenge".into(),progress:None,required:None};}
    let challenge=&fp["challenge"];
    let id=challenge["Type"].as_str().unwrap_or("UNKNOWN");
    let data=&t["challenges"][id];
    let template=data["description"].as_str().unwrap_or("Unknown challenge");
    let required=challenge["Required"].as_f64().filter(|x|x.is_finite()&&*x>=0.0);
    let progress=challenge["Progress"].as_f64().filter(|x|x.is_finite()&&*x>=0.0);
    let mut description=template.replace("|COUNT|",&required.map(|x|x.to_string()).unwrap_or("—".into()));
    if let Some(complication)=challenge["Complication"].as_str().filter(|s|!s.is_empty()) {
        description.push(' ');
        description.push_str(data["complications"][complication]["description"].as_str().unwrap_or("(Unknown condition)"));
    }
    RivenChallenge{id:id.into(),group:template.replace("|COUNT| ",""),description,progress,required}
}
fn n(v: &Value, k: &str) -> Option<u32> {
    v[k].as_u64().and_then(|x| u32::try_from(x).ok())
}
pub fn normalize(input: &Value) -> Vec<OwnedRiven> {
    let cat = riven_catalog();
    let mut seen = BTreeSet::new();
    let mut out: Vec<OwnedRiven> = vec![];
    for group in ["Upgrades", "RawUpgrades"] {
        for (idx, e) in input[group].as_array().into_iter().flatten().enumerate() {
            let Some(kind) = e["ItemType"].as_str() else {
                continue;
            };
            let Some(t) = cat.types.get(kind) else {
                continue;
            };
            if t.is_null() {
                continue;
            }
            let raw = e["UpgradeFingerprint"].as_str().unwrap_or("");
            let fp: Value = serde_json::from_str(raw).unwrap_or(Value::Null);
            let item_id = e["ItemId"]
                .as_str()
                .or_else(|| e["ItemId"]["$oid"].as_str())
                .or_else(|| e["ItemId"]["oid"].as_str())
                .or_else(|| e["ItemId"]["OID"].as_str())
                .filter(|s| !s.is_empty());
            let qty = if group == "Upgrades" {
                1
            } else {
                e["ItemCount"]
                    .as_u64()
                    .or_else(|| e["ItemCount"].as_str().and_then(|s| s.trim().parse::<u64>().ok()))
                    .unwrap_or(0)
            };
            let base_id = item_id
                .map(str::to_owned)
                .unwrap_or_else(|| format!("{kind}%%PREVEILED"));
            let mut id = base_id.clone();
            if !seen.insert(id.clone()) {
                if item_id.is_none() && (group == "RawUpgrades" || !fp.is_object()) {
                    if let Some(existing) = out.iter_mut().find(|r| r.id == base_id) {
                        if group == "RawUpgrades" && (existing.quantity == 0 || qty == 0) {
                            // Never let a valid stack mask a missing/zero broken ItemCount.
                            existing.quantity = 0;
                        } else {
                            existing.quantity = existing
                                .quantity
                                .checked_add(qty)
                                .unwrap_or(1_000_000_001);
                        }
                    }
                    continue;
                }
                if item_id.is_none() && group == "Upgrades" && fp.is_object() {
                    // Distinct unveiled / challenge-bearing cards without ItemId must not be collapsed.
                    id = format!("{kind}%%PREVEILED#{idx}");
                    seen.insert(id.clone());
                } else {
                    continue;
                }
            }
            let invalid_fingerprint = !kind.contains("/Raw") && !fp.is_object();
            let veiled = !fp["challenge"].is_null() || kind.contains("/Raw");
            let mut r = OwnedRiven {
                id,
                name: t["veiledName"].as_str().unwrap_or("Riven Mod").into(),
                weapon_slug: None,
                weapon_name: None,
                category: Some(
                    t["veiledName"]
                        .as_str()
                        .unwrap_or("")
                        .replace(" Riven Mod", "")
                        .to_lowercase()
                        .replace("archgun", "arch")
                        .replace("arch-melee", "arch"),
                ),
                rank: n(&fp, "lvl").unwrap_or(0),
                max_rank: 8,
                mastery_level: n(&fp, "lvlReq").unwrap_or(0),
                rerolls: n(&fp, "rerolls").unwrap_or(0),
                polarity: match fp["pol"].as_str() {
                    Some("AP_ATTACK") => "madurai",
                    Some("AP_DEFENSE") => "vazarin",
                    Some("AP_TACTIC") => "naramon",
                    _ => "",
                }
                .into(),
                attributes: vec![],
                veiled,
                tradeable: false,
                blocked_reason: Some("未揭示紫卡请通过普通物品市场挂售".into()),
                // Upgrades contains individual owned instances; ItemCount is not a stack size.
                // A raw stack must supply its count. Zero is an invalid sentinel rejected
                // by validate; never fabricate an owned card from a missing/broken count.
                quantity: qty,
                challenge: veiled.then(||veiled_challenge(&fp,t,kind.contains("/Raw"))),
                weapon_previews: vec![],
            };
            if invalid_fingerprint {
                r.blocked_reason = Some("紫卡指纹缺失或损坏，无法判断揭示状态".into());
            } else if !veiled {
                let result = decode(&fp, t, cat, &mut r);
                r.blocked_reason = result.err();
                r.tradeable = r.blocked_reason.is_none();
            }
            out.push(r);
        }
    }
    out
}
fn decode(fp: &Value, t: &Value, cat: &RivenCatalog, r: &mut OwnedRiven) -> Result<(), String> {
    decode_base(fp, None, t, cat, r)?;
    let base_name = r.weapon_name.clone().unwrap_or_default();
    if let Some(indices) = cat.weapons_by_variant_key.get(&base_name) {
        for &idx in indices {
            let weapon = &cat.weapons[idx];
            let (Some(id), Some(name), Some(disposition)) = (
                weapon.id.as_deref(),
                weapon.name.as_deref(),
                weapon.omega_att,
            ) else {
                continue;
            };
            let mut preview = r.clone();
            preview.weapon_previews.clear();
            preview.attributes.clear();
            // A variant need not have its own market slug to support in-game preview.
            let result = decode_base(fp, Some(id), t, cat, &mut preview);
            if result.as_ref().is_err_and(|error| error.as_str() != "ERR::RIVEN_WEAPON_UNMAPPED") {
                continue;
            }
            let attributes = preview.attributes;
            if attributes.len() != r.attributes.len() {
                continue;
            }
            r.weapon_previews.push(RivenWeaponPreview {
                weapon_id: id.into(),
                weapon_name: name.into(),
                disposition,
                attributes,
            });
        }
    }
    r.weapon_previews.sort_by_key(|p| p.weapon_name != base_name);
    Ok(())
}
fn decode_base(
    fp: &Value,
    compat_override: Option<&str>,
    t: &Value,
    cat: &RivenCatalog,
    r: &mut OwnedRiven,
) -> Result<(), String> {
    let compat = match compat_override
        .or_else(|| fp["compat"].as_str())
        .ok_or_else(|| crate::i18n_error::code("RIVEN_WEAPON_MISSING"))?
    {
        "/Lotus/Weapons/Tenno/Melee/Dagger/DarkDaggerBase" => {
            "/Lotus/Weapons/Tenno/Melee/Dagger/DarkDagger"
        }
        "/Lotus/Weapons/Tenno/Shotgun/QuadShotgunBase" => {
            "/Lotus/Weapons/Tenno/Shotgun/QuadShotgun"
        }
        x => x,
    };
    let w = cat
        .weapons_by_id
        .get(compat)
        .map(|&idx| &cat.weapons[idx])
        .ok_or_else(|| crate::i18n_error::code("RIVEN_WEAPON_NOT_IN_CATALOG"))?;
    r.weapon_name = w.name.clone();
    r.category = resolved_weapon_category(compat, w.category.as_deref(), r.category.as_deref());
    r.weapon_slug = w.slug.clone();
    let buffs = fp["buffs"].as_array().ok_or_else(|| crate::i18n_error::code("RIVEN_BUFFS_MISSING"))?;
    let curses = fp["curses"].as_array().cloned().unwrap_or_default();
    let multi = cat
        .multipliers
        .get(&(buffs.len() as u64, curses.len() as u64))
        .ok_or_else(|| crate::i18n_error::code("RIVEN_ATTR_COUNT_INVALID"))?;
    if ["lvl", "lvlReq", "rerolls"]
        .iter()
        .any(|k| fp.get(*k).is_some_and(|v| !v.is_null()) && n(fp, k).is_none())
        || r.rank > 8
        || !(8..=16).contains(&r.mastery_level)
        || r.polarity.is_empty()
    {
        return Err(crate::i18n_error::code("RIVEN_FIELDS_INVALID"));
    }
    let mut names = vec![];
    for (entries, positive) in [(buffs, true), (&curses, false)] {
        for a in entries {
            let tag = a["Tag"].as_str().ok_or_else(|| crate::i18n_error::code("RIVEN_ATTR_TAG_MISSING"))?;
            let s = &t["rivenStats"][tag];
            let random = a["Value"]
                .as_i64()
                .filter(|n| *n >= 0 && *n <= 1_073_741_820)
                .ok_or_else(|| crate::i18n_error::code("RIVEN_ATTR_VALUE_INVALID"))?;
            let base = s["baseValue"].as_f64().ok_or_else(|| crate::i18n_error::code("RIVEN_ATTR_NOT_IN_CATALOG"))?;
            let disposition = w.omega_att.ok_or_else(|| crate::i18n_error::code("RIVEN_DISPOSITION_MISSING"))?;
            let factor = if positive { multi.good } else { multi.bad };
            let loc = s["localizationString"].as_str().unwrap_or("");
            let mut v = 90.0 * base * disposition * factor;
            if !positive && tag == "WeaponMeleeComboPointsOnHitMod" && v > 0.0 {
                v = -v
            }
            if loc.contains("|val|%") || loc.contains("|STAT1|%") {
                v *= 100.0
            }
            let worst = rank_values(v * if positive {0.9} else {1.1}, loc.contains("Damage to"));
            let best = rank_values(v * if positive {1.1} else {0.9}, loc.contains("Damage to"));
            let ranges_by_rank = worst.into_iter().zip(best).map(|(lo,hi)| [lo,hi]).collect();
            v *= (0.9 + random as f64 / 53_687_091.0 / 100.0).clamp(0.9, 1.1);
            let values_by_rank = rank_values(v, loc.contains("Damage to"));
            let v = values_by_rank[r.rank as usize];
            let slug = s["slug"].as_str().ok_or_else(|| crate::i18n_error::code("RIVEN_ATTR_UNMAPPED"))?;
            r.attributes.push(RivenAttribute {
                slug: slug.into(),
                name: s["name"].as_str().unwrap_or(slug).into(),
                value: v,
                positive,
                roll_quality: Some(roll_quality(random, positive)),
                values_by_rank: Some(values_by_rank),
                ranges_by_rank: Some(ranges_by_rank),
            });
            if positive {
                names.push((
                    random,
                    s["prefixTag"].as_str().unwrap_or(""),
                    s["suffixTag"].as_str().unwrap_or(""),
                ))
            }
        }
    }
    r.name = format_riven_name(&mut names);
    if r.weapon_slug.is_none() {
        return Err(crate::i18n_error::code("RIVEN_WEAPON_UNMAPPED"));
    }
    Ok(())
}
fn format_riven_name(names: &mut [(i64, &str, &str)]) -> String {
    names.sort_by(|a, b| b.0.cmp(&a.0));
    let raw = match names {
        [] => String::new(),
        [a] => {
            let prefix = a.1.trim();
            if !prefix.is_empty() {
                prefix.to_string()
            } else {
                a.2.trim().to_string()
            }
        }
        [a, b] => format!("{}{}", a.1.trim(), b.2.trim()),
        [a, b, c, ..] => {
            let first = a.1.trim();
            let tail = format!("{}{}", b.1.trim(), c.2.trim());
            if first.is_empty() {
                tail
            } else if tail.is_empty() {
                first.to_string()
            } else {
                format!("{first}-{tail}")
            }
        }
    };
    let mut chars = raw.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}
fn roll_quality(random: i64, positive: bool) -> f64 {
    let fraction = (random as f64 / 1_073_741_820.0).clamp(0.0, 1.0);
    if positive { fraction } else { 1.0 - fraction }
}
fn rank_values(maximum: f64, faction_multiplier: bool) -> Vec<f64> {
    (0..=8).map(|rank| {
        let value = maximum * (rank + 1) as f64 / 9.0;
        if faction_multiplier { ((value + 1.0) * 100.0).round_ties_even() / 100.0 }
        else { (value * 10.0).round_ties_even() / 10.0 }
    }).collect()
}
fn invalid_attribute(a:&RivenAttribute, rank:u32)->bool {
    !a.value.is_finite() || a.value.abs() > 100000.0 || a.slug.is_empty()
                    || a.roll_quality.is_some_and(|q| !q.is_finite() || !(0.0..=1.0).contains(&q))
                    || a.values_by_rank.as_ref().is_some_and(|values| values.len()!=9
                        || values.iter().any(|v| !v.is_finite() || v.abs()>100000.0)
                        || values.get(rank as usize)!=Some(&a.value))
                    || a.ranges_by_rank.as_ref().is_some_and(|ranges| ranges.len()!=9
                        || ranges.iter().flatten().any(|v| !v.is_finite() || v.abs()>100000.0))
}
pub fn validate(rivens: &[OwnedRiven]) -> Result<(), String> {
    let cat = riven_catalog();
    let mut ids = BTreeSet::new();
    if rivens.len() > 10000 {
        return Err(crate::i18n_error::code("RIVEN_COUNT_EXCEEDED"));
    }
    for r in rivens {
        if r.quantity == 0 || r.quantity > 1_000_000_000 {
            return Err(crate::i18n_error::code("RIVEN_QUANTITY_INVALID"));
        }
        let quarantined = !r.tradeable && r.blocked_reason.is_some();
        if r.id.is_empty()
            || r.id.len() > 600
            || !ids.insert(&r.id)
            || if quarantined { r.rank > 64 } else { r.rank > 8 }
            || r.max_rank != 8
            || if quarantined {
                r.mastery_level > 100
            } else {
                r.mastery_level > 16
            }
            || r.attributes.len() > 4
            || r.challenge.as_ref().is_some_and(|c| !r.veiled || c.id.len()>600 || c.group.len()>2000 || c.description.len()>4000 || [c.progress,c.required].iter().flatten().any(|v|!v.is_finite()||*v<0.0))
            || r.attributes.iter().any(|a| invalid_attribute(a,r.rank))
            || r.weapon_previews.len()>50
            || r.weapon_previews.iter().any(|p| p.weapon_id.is_empty() || p.weapon_name.len()>300
                || !p.disposition.is_finite() || p.disposition<=0.0 || p.disposition>5.0
                || p.attributes.len()!=r.attributes.len()
                || p.attributes.iter().zip(&r.attributes).any(|(a,original)| a.slug!=original.slug || a.positive!=original.positive || invalid_attribute(a,r.rank)))
        {
            return Err(crate::i18n_error::code("RIVEN_INVENTORY_INVALID"));
        }
        if r.tradeable
            && (r.veiled
                || r.blocked_reason.is_some()
                || r.weapon_slug.is_none()
                || r.attributes.iter().filter(|a| a.positive).count() < 2
                || r.rank > 8
                || !(8..=16).contains(&r.mastery_level)
                || !["madurai", "vazarin", "naramon"].contains(&r.polarity.as_str())
                || r.attributes
                    .iter()
                    .any(|a| !cat.attribute_slugs.contains(&a.slug))
                || r.attributes
                    .iter()
                    .map(|a| &a.slug)
                    .collect::<BTreeSet<_>>()
                    .len()
                    != r.attributes.len()
                || r.attributes.iter().filter(|a| !a.positive).count() > 1
                || !r
                    .weapon_slug
                    .as_deref()
                    .is_some_and(|slug| cat.weapon_slugs.contains(slug)))
        {
            return Err(crate::i18n_error::code("RIVEN_TRADE_DATA_INCOMPLETE"));
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn veiled_challenge_preserves_progress_complication_and_stacks(){
        let cat:Value=serde_json::from_str(include_str!("../../public/riven-catalog.json")).unwrap();
        let (kind,t)=cat["types"].as_object().unwrap().iter().find(|(_,t)|t["challenges"]["/Lotus/Types/Challenges/RandomizedKill"].is_object()).unwrap();
        let fp=serde_json::json!({"challenge":{"Type":"/Lotus/Types/Challenges/RandomizedKill","Required":20,"Progress":7,"Complication":"/Lotus/Types/Challenges/Complications/ResetOnDamageTaken"}});
        let r=normalize(&serde_json::json!({"Upgrades":[{"ItemType":kind,"ItemId":"test-veiled","UpgradeFingerprint":fp.to_string()}]}));
        let c=r[0].challenge.as_ref().unwrap();
        assert_eq!(c.progress,Some(7.0));assert_eq!(c.required,Some(20.0));
        assert!(c.description.contains("20"));assert!(c.description.contains("without taking damage"));assert!(!c.group.contains("|COUNT|"));
        assert!(validate(&r).is_ok());
        let raw=veiled_challenge(&Value::Null,t,true);assert_eq!(raw.required,None);assert_eq!(raw.id,"PREVEILED_ID");
        let raw_kind=cat["types"].as_object().unwrap().keys().find(|k|k.contains("/Raw")).unwrap();
        let stack=normalize(&serde_json::json!({"RawUpgrades":[{"ItemType":raw_kind,"ItemCount":4}]}));
        assert_eq!(stack[0].quantity,4);assert_eq!(stack[0].challenge.as_ref().unwrap().id,"PREVEILED_ID");

    }
    #[test]
    fn rank_preview_scales_before_rounding_and_keeps_faction_baseline() {
        assert_eq!(rank_values(98.46, false)[0], 10.9);
        assert_eq!(rank_values(98.46, false)[8], 98.5);
        assert_eq!(rank_values(0.54, true)[0], 1.06);
        assert_eq!(rank_values(0.54, true)[8], 1.54);
        assert_eq!(rank_values(-0.27, true)[0], 0.97);
        assert_eq!(rank_values(-0.27, true)[8], 0.73);
    }
    #[test]
    fn random_quality_reverses_negative_traits_and_preserves_legacy_imports() {
        assert_eq!(roll_quality(0, true), 0.0);
        assert_eq!(roll_quality(1_073_741_820, true), 1.0);
        assert_eq!(roll_quality(0, false), 1.0);
        assert_eq!(roll_quality(1_073_741_820, false), 0.0);
        assert_eq!(roll_quality(536_870_910, false), 0.5);
        let old: RivenAttribute = serde_json::from_str(r#"{"slug":"zoom","name":"Zoom","value":20,"positive":false}"#).unwrap();
        assert_eq!(old.roll_quality, None);
    }
    #[test]
    fn deduplicate_and_block_malformed() {
        let input = serde_json::json!({"Upgrades":[{"ItemType":"/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare","ItemId":{"$oid":"a"},"UpgradeFingerprint":"broken"},{"ItemType":"/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare","ItemId":{"$oid":"a"}}]});
        let r = normalize(&input);
        assert_eq!(r.len(), 1);
        assert!(!r[0].tradeable);
        assert!(r[0].blocked_reason.as_deref().unwrap().contains("损坏"));
        assert!(!r[0].veiled);
        assert_eq!(r[0].category.as_deref(), Some("rifle"));
        validate(&r).unwrap();
    }
    #[test]
    fn rejects_false_tradeability() {
        let input = serde_json::json!({"RawUpgrades":[{"ItemType":"/Lotus/Upgrades/Mods/Randomized/RawRifleRandomMod","ItemCount":4}]});
        let mut r = normalize(&input);
        assert_eq!(r[0].quantity, 4);
        r[0].tradeable = true;
        assert!(validate(&r).is_err());
    }
    #[test]
    fn upgrade_instances_ignore_item_count_but_raw_stacks_preserve_it() {
        let input = serde_json::json!({
            "Upgrades":[
                {"ItemType":"/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare","ItemId":"a","ItemCount":0,"UpgradeFingerprint":"broken"},
                {"ItemType":"/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare","ItemId":"b","ItemCount":99,"UpgradeFingerprint":"broken"},
                {"ItemType":"/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare","ItemId":"c","UpgradeFingerprint":"broken"}
            ],
            "RawUpgrades":[{"ItemType":"/Lotus/Upgrades/Mods/Randomized/RawRifleRandomMod","ItemCount":4}]
        });
        let rows = normalize(&input);
        assert_eq!(rows.len(), 4);
        assert_eq!(rows.iter().map(|r| r.quantity).collect::<Vec<_>>(), vec![1,1,1,4]);
        validate(&rows).unwrap();
    }
    #[test]
    fn raw_stack_counts_must_be_explicit_positive_integers() {
        for count in [Value::Null, serde_json::json!("0"), serde_json::json!("bad"),
            serde_json::json!(-1), serde_json::json!(1.5), serde_json::json!(true),
            serde_json::json!(0), serde_json::json!(1_000_000_001u64)] {
            let mut entry = serde_json::json!({"ItemType":"/Lotus/Upgrades/Mods/Randomized/RawRifleRandomMod"});
            if !count.is_null() { entry["ItemCount"] = count; }
            let rows = normalize(&serde_json::json!({"RawUpgrades":[entry]}));
            assert_eq!(rows.len(), 1);
            assert_eq!(validate(&rows).unwrap_err(), "ERR::RIVEN_QUANTITY_INVALID");
        }
        for (count, expected) in [
            (serde_json::json!(1), 1),
            (serde_json::json!(4), 4),
            (serde_json::json!("4"), 4),
            (serde_json::json!(1_000_000_000u64), 1_000_000_000),
        ] {
            let rows = normalize(&serde_json::json!({"RawUpgrades":[{
                "ItemType":"/Lotus/Upgrades/Mods/Randomized/RawRifleRandomMod", "ItemCount":count
            }]}));
            assert_eq!(rows[0].quantity, expected);
            validate(&rows).unwrap();
        }
    }
    #[test]
    fn empty_item_ids_become_preveiled_and_accumulate_quantities() {
        let input = serde_json::json!({
            "Upgrades": [
                {"ItemType":"/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare","ItemId":"","UpgradeFingerprint":"broken"},
                {"ItemType":"/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare","ItemId":{"$oid":""},"UpgradeFingerprint":"broken"}
            ],
            "RawUpgrades": [
                {"ItemType":"/Lotus/Upgrades/Mods/Randomized/RawRifleRandomMod","ItemId":"","ItemCount":"3"},
                {"ItemType":"/Lotus/Upgrades/Mods/Randomized/RawRifleRandomMod","ItemId":{"$oid":""},"ItemCount":4}
            ]
        });
        let rows = normalize(&input);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].id, "/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare%%PREVEILED");
        assert_eq!(rows[0].quantity, 2);
        assert_eq!(rows[1].id, "/Lotus/Upgrades/Mods/Randomized/RawRifleRandomMod%%PREVEILED");
        assert_eq!(rows[1].quantity, 7);
        validate(&rows).unwrap();
    }
    #[test]
    fn zero_raw_stack_is_never_masked_and_distinct_upgrades_keep_entries() {
        let masked_zero = serde_json::json!({
            "RawUpgrades": [
                {"ItemType":"/Lotus/Upgrades/Mods/Randomized/RawRifleRandomMod","ItemCount":0},
                {"ItemType":"/Lotus/Upgrades/Mods/Randomized/RawRifleRandomMod","ItemCount":4}
            ]
        });
        let rows = normalize(&masked_zero);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].quantity, 0);
        assert_eq!(validate(&rows).unwrap_err(), "ERR::RIVEN_QUANTITY_INVALID");

        let distinct_upgrades = serde_json::json!({
            "Upgrades": [
                {"ItemType":"/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare","UpgradeFingerprint":"{\"lvl\":0}"},
                {"ItemType":"/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare","UpgradeFingerprint":"{\"lvl\":8}"}
            ]
        });
        let urows = normalize(&distinct_upgrades);
        assert_eq!(urows.len(), 2);
        assert_eq!(urows[0].rank, 0);
        assert_eq!(urows[1].rank, 8);
    }
    #[test]
    fn known_fingerprint_decodes_current_rank_and_name() {
        let cat: Value =
            serde_json::from_str(include_str!("../../public/riven-catalog.json")).unwrap();
        let w = cat["weapons"]
            .as_array()
            .unwrap()
            .iter()
            .find(|w| w["name"] == "Soma")
            .unwrap();
        let fp = serde_json::json!({"compat":w["id"],"lvlReq":12,"lvl":0,"rerolls":5,"pol":"AP_ATTACK","buffs":[{"Tag":"WeaponCritChanceMod","Value":536870910},{"Tag":"WeaponCritDamageMod","Value":0}],"curses":[]});
        let input = serde_json::json!({"Upgrades":[{"ItemType":w["rivenUID"],"ItemId":{"$oid":"test-card"},"UpgradeFingerprint":fp.to_string()}]});
        let r = normalize(&input);
        assert_eq!(r.len(), 1);
        assert!(r[0].tradeable, "{:?}", r[0].blocked_reason);
        assert_eq!(r[0].name, "Critatis");
        assert_eq!(r[0].attributes.len(), 2);
        assert_eq!(r[0].attributes[0].roll_quality, Some(0.5));
        let ranges=r[0].attributes[0].ranges_by_rank.as_ref().unwrap();
        assert_eq!(ranges.len(),9);
        assert!(ranges[0][0]<=r[0].attributes[0].value && ranges[0][1]>=r[0].attributes[0].value);
        assert_eq!(r[0].attributes[1].roll_quality, Some(0.0));
        assert_eq!(r[0].weapon_slug.as_deref(), Some("soma"));
        assert_eq!(r[0].rerolls, 5);
        assert_eq!(r[0].weapon_previews[0].weapon_name, "Soma");
        let prime=r[0].weapon_previews.iter().find(|p|p.weapon_name=="Soma Prime").unwrap();
        assert_ne!(prime.attributes[0].value,r[0].attributes[0].value);
        assert_eq!(prime.attributes[0].roll_quality,r[0].attributes[0].roll_quality);
        assert_eq!(prime.attributes[0].values_by_rank.as_ref().unwrap().len(),9);
        validate(&r).unwrap();
        let expected = (90.0
            * cat["types"][w["rivenUID"].as_str().unwrap()]["rivenStats"]["WeaponCritChanceMod"]
                ["baseValue"]
                .as_f64()
                .unwrap()
            * w["omegaAtt"].as_f64().unwrap()
            * 0.99
            * 100.0
            / 9.0
            * 10.0)
            .round_ties_even()
            / 10.0;
        assert_eq!(r[0].attributes[0].value, expected);
        let mut bad = r.clone();
        bad[0].attributes[0].slug = "unknown_attribute".into();
        assert!(validate(&bad).is_err());
    }

    #[test]
    fn riven_name_guards_empty_tags_and_short_stat_lists() {
        assert_eq!(format_riven_name(&mut []), "");
        assert_eq!(format_riven_name(&mut [(10, "crita", "cron")]), "Crita");
        assert_eq!(format_riven_name(&mut [(10, "", "cron")]), "Cron");
        assert_eq!(format_riven_name(&mut [(10, "", "")]), "");
        assert_eq!(format_riven_name(&mut [(20, "", ""), (10, "", "")]), "");
        assert_eq!(
            format_riven_name(&mut [(30, "", ""), (20, "", ""), (10, "", "")]),
            ""
        );
        assert_eq!(
            format_riven_name(&mut [(10, "visi", "tis"), (20, "crita", "cron")]),
            "Critatis"
        );
        assert_eq!(
            format_riven_name(&mut [
                (30, "crita", "cron"),
                (20, "visi", "ata"),
                (10, "sati", "tis")
            ]),
            "Crita-visitis"
        );

        let synthetic_cat = RivenCatalog {
            types: HashMap::new(),
            weapons: vec![WeaponEntry {
                id: Some("/Lotus/Weapons/TestGun".into()),
                name: Some("TestGun".into()),
                category: Some("Rifle".into()),
                slug: Some("test_gun".into()),
                omega_att: Some(1.0),
            }],
            weapons_by_id: HashMap::from([("/Lotus/Weapons/TestGun".into(), 0)]),
            weapon_slugs: HashSet::from(["test_gun".into()]),
            attribute_slugs: HashSet::from(["critical_chance".into(), "critical_damage".into()]),
            multipliers: HashMap::from([
                ((1, 0), MultiplierEntry { good: 1.0, bad: 0.0 }),
                ((2, 0), MultiplierEntry { good: 0.99, bad: 0.0 }),
            ]),
            weapons_by_variant_key: HashMap::new(),
        };
        let empty_tag_type = serde_json::json!({
            "rivenStats": {
                "StatA": {
                    "baseValue": 1.0,
                    "localizationString": "+|val|% Crit",
                    "slug": "critical_chance",
                    "name": "Critical Chance",
                    "prefixTag": "",
                    "suffixTag": ""
                },
                "StatB": {
                    "baseValue": 1.0,
                    "localizationString": "+|val|% Crit Damage",
                    "slug": "critical_damage",
                    "name": "Critical Damage"
                }
            }
        });
        let make_riven = || OwnedRiven {
            id: "r1".into(),
            quantity: 1,
            veiled: false,
            tradeable: false,
            blocked_reason: None,
            category: Some("rifle".into()),
            weapon_name: None,
            weapon_slug: None,
            name: String::new(),
            rank: 0,
            max_rank: 8,
            mastery_level: 10,
            rerolls: 0,
            polarity: "madurai".into(),
            attributes: vec![],
            weapon_previews: vec![],
            challenge: None,
        };

        let fp_one_stat = serde_json::json!({
            "compat": "/Lotus/Weapons/TestGun",
            "lvlReq": 10,
            "lvl": 0,
            "rerolls": 0,
            "pol": "AP_ATTACK",
            "buffs": [{"Tag": "StatA", "Value": 536870910}],
            "curses": []
        });
        let mut r1 = make_riven();
        decode_base(&fp_one_stat, None, &empty_tag_type, &synthetic_cat, &mut r1).unwrap();
        assert_eq!(r1.name, "");
        assert_eq!(r1.attributes.len(), 1);

        let fp_two_empty = serde_json::json!({
            "compat": "/Lotus/Weapons/TestGun",
            "lvlReq": 10,
            "lvl": 0,
            "rerolls": 0,
            "pol": "AP_ATTACK",
            "buffs": [
                {"Tag": "StatA", "Value": 536870910},
                {"Tag": "StatB", "Value": 100}
            ],
            "curses": []
        });
        let mut r2 = make_riven();
        decode_base(&fp_two_empty, None, &empty_tag_type, &synthetic_cat, &mut r2).unwrap();
        assert_eq!(r2.name, "");
        assert_eq!(r2.attributes.len(), 2);
    }

    #[test]
    fn real_cache_riven_aggregate_if_present() {
        let Some(local) = std::env::var_os("LOCALAPPDATA") else {
            return;
        };
        let path = std::path::PathBuf::from(local).join("AlecaFrame/lastData.dat");
        if !path.exists() {
            return;
        }
        let v = crate::inventory_data::read_cache(&path).unwrap();
        let snapshot = crate::inventory_data::from_value(
            &v,
            &crate::collection::catalog().unwrap(),
            None,
            "cache",
            "2026-10-23T00:00:00Z",
        )
        .unwrap();
        let r = snapshot.rivens.unwrap();
        validate(&r).unwrap();
        let mut blocked = std::collections::BTreeMap::new();
        for x in &r {
            if let Some(reason) = &x.blocked_reason {
                *blocked.entry(reason).or_insert(0) += 1;
            }
        }
        eprintln!(
            "riven aggregate: total={}, revealed={}, ready={}, blocked={:?}",
            r.len(),
            r.iter().filter(|r| !r.veiled).count(),
            r.iter().filter(|r| r.tradeable).count(),
            blocked
        );
    }

    #[test]
    fn riven_variant_previews_match_multiword_variants_and_exclude_separate_riven_families() {
        let cat: Value =
            serde_json::from_str(include_str!("../../public/riven-catalog.json")).unwrap();
        let weapons = cat["weapons"].as_array().unwrap();

        let arca = weapons.iter().find(|w| w["name"] == "Arca Plasmor").unwrap();
        let fp_arca = serde_json::json!({
            "compat": arca["id"], "lvlReq": 12, "lvl": 8, "rerolls": 0, "pol": "AP_ATTACK",
            "buffs": [{"Tag": "WeaponCritChanceMod", "Value": 536870910}, {"Tag": "WeaponCritDamageMod", "Value": 536870910}],
            "curses": []
        });
        let r_arca = normalize(&serde_json::json!({"Upgrades":[{"ItemType":arca["rivenUID"],"ItemId":"a","UpgradeFingerprint":fp_arca.to_string()}]}));
        assert!(r_arca[0].weapon_previews.iter().any(|p| p.weapon_name == "Tenet Arca Plasmor"));

        let cernos = weapons.iter().find(|w| w["name"] == "Cernos").unwrap();
        let fp_cernos = serde_json::json!({
            "compat": cernos["id"], "lvlReq": 12, "lvl": 8, "rerolls": 0, "pol": "AP_ATTACK",
            "buffs": [{"Tag": "WeaponCritChanceMod", "Value": 536870910}, {"Tag": "WeaponCritDamageMod", "Value": 536870910}],
            "curses": []
        });
        let r_cernos = normalize(&serde_json::json!({"Upgrades":[{"ItemType":cernos["rivenUID"],"ItemId":"c","UpgradeFingerprint":fp_cernos.to_string()}]}));
        assert!(r_cernos[0].weapon_previews.iter().any(|p| p.weapon_name == "Cernos Prime"));
        assert!(!r_cernos[0].weapon_previews.iter().any(|p| p.weapon_name == "Proboscis Cernos" || p.weapon_name == "Mutalist Cernos"));
    }

    #[test]
    fn unveiled_archwing_and_companion_rivens_preserve_category() {
        let cat: Value =
            serde_json::from_str(include_str!("../../public/riven-catalog.json")).unwrap();
        let weapons = cat["weapons"].as_array().unwrap();

        let larkspur = weapons.iter().find(|w| w["name"] == "Larkspur").unwrap();
        let fp_arch = serde_json::json!({
            "compat": larkspur["id"], "lvlReq": 12, "lvl": 8, "rerolls": 0, "pol": "AP_ATTACK",
            "buffs": [{"Tag": "WeaponCritChanceMod", "Value": 536870910}, {"Tag": "WeaponCritDamageMod", "Value": 536870910}],
            "curses": []
        });
        let r_arch = normalize(&serde_json::json!({"Upgrades":[{"ItemType":larkspur["rivenUID"],"ItemId":"arch1","UpgradeFingerprint":fp_arch.to_string()}]}));
        assert_eq!(r_arch[0].category.as_deref(), Some("arch"));
        assert!(validate(&r_arch).is_ok());

        let verglas = weapons.iter().find(|w| w["name"] == "Verglas").unwrap();
        let fp_comp = serde_json::json!({
            "compat": verglas["id"], "lvlReq": 12, "lvl": 8, "rerolls": 0, "pol": "AP_ATTACK",
            "buffs": [{"Tag": "WeaponCritChanceMod", "Value": 536870910}, {"Tag": "WeaponCritDamageMod", "Value": 536870910}],
            "curses": []
        });
        let r_comp = normalize(&serde_json::json!({"Upgrades":[{"ItemType":verglas["rivenUID"],"ItemId":"comp1","UpgradeFingerprint":fp_comp.to_string()}]}));
        assert_eq!(r_comp[0].category.as_deref(), Some("companion weapon"));
        assert!(validate(&r_comp).is_ok());
    }

    #[test]
    fn out_of_range_riven_is_quarantined_without_aborting_inventory_validation() {
        let cat: Value =
            serde_json::from_str(include_str!("../../public/riven-catalog.json")).unwrap();
        let soma = cat["weapons"]
            .as_array()
            .unwrap()
            .iter()
            .find(|w| w["name"] == "Soma")
            .unwrap();
        let fp = serde_json::json!({
            "compat": soma["id"], "lvlReq": 20, "lvl": 9, "rerolls": 0, "pol": "AP_ATTACK",
            "buffs": [
                {"Tag": "WeaponCritChanceMod", "Value": 536870910},
                {"Tag": "WeaponCritDamageMod", "Value": 536870910}
            ],
            "curses": []
        });
        let rows = normalize(&serde_json::json!({
            "Upgrades": [{
                "ItemType": soma["rivenUID"],
                "ItemId": "r-future",
                "UpgradeFingerprint": fp.to_string()
            }]
        }));
        assert!(!rows[0].tradeable);
        assert_eq!(
            rows[0].blocked_reason.as_deref(),
            Some("ERR::RIVEN_FIELDS_INVALID")
        );
        assert!(validate(&rows).is_ok());

        let mut insane_rank = rows.clone();
        insane_rank[0].rank = 65;
        assert_eq!(
            validate(&insane_rank).unwrap_err(),
            "ERR::RIVEN_INVENTORY_INVALID"
        );

        let mut insane_mr = rows.clone();
        insane_mr[0].mastery_level = 101;
        assert_eq!(
            validate(&insane_mr).unwrap_err(),
            "ERR::RIVEN_INVENTORY_INVALID"
        );

        let mut unquarantined = rows.clone();
        unquarantined[0].blocked_reason = None;
        assert_eq!(
            validate(&unquarantined).unwrap_err(),
            "ERR::RIVEN_INVENTORY_INVALID"
        );
    }

    #[test]
    fn corufell_resolves_to_melee_and_preveiled_uses_canonical_english() {
        assert_eq!(
            resolved_weapon_category(
                "/Lotus/Weapons/Tenno/Archwing/Melee/ExaltedArchScythe/ExaltedAWScytheWeapon",
                Some("Melee"),
                Some("melee"),
            )
            .as_deref(),
            Some("melee")
        );
        assert_eq!(
            resolved_weapon_category(
                "/Lotus/Weapons/Tenno/Archwing/Primary/ArchwingRifle",
                Some("Arch-Gun"),
                Some("arch"),
            )
            .as_deref(),
            Some("arch")
        );
        let raw = veiled_challenge(&Value::Null, &Value::Null, true);
        assert_eq!(raw.id, "PREVEILED_ID");
        assert!(raw.group.is_ascii());
        assert!(raw.description.is_ascii());
    }
}
