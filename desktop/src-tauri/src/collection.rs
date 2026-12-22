#[path = "catalog_cache.rs"]
pub mod catalog_cache;
#[path = "loose_mod_inventory.rs"]
pub mod loose_mod_inventory;
#[path = "archon_inventory.rs"]
pub mod archon_inventory;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;
#[path = "vendor_data.rs"]
pub mod vendor_data;
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Part {
    pub item_id: String,
    pub quantity: u64,
    #[serde(default)]
    pub reusable: bool,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Recipe {
    pub output: u64,
    pub credits: u64,
    pub seconds: u64,
    pub parts: Vec<Part>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: String,
    pub name: String,
    pub zh: String,
    pub category: String,
    pub prime: bool,
    pub mastery_req: u32,
    pub max_rank: u32,
    pub xp_per_rank: u32,
    pub vaulted: Option<bool>,
    pub recipe: Option<Recipe>,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Catalog {
    pub items: Vec<Item>,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerProfile {
    pub name: Option<String>,
    pub platinum: Option<u64>,
    pub endo: Option<u64>,
    pub ducats: Option<u64>,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyndicateStanding {
    pub tag: String,
    pub rank: Option<i32>,
    pub standing: Option<i64>,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StandingSnapshot {
    pub captured_at: String,
    pub affiliations: Vec<SyndicateStanding>,
    pub daily_remaining: BTreeMap<String, u64>,
}
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeriodicCompletion {
    pub tag: String,
    pub completed_at: String,
}
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EndlessXpProgress {
    pub category: String,
    pub earn: u64,
    pub claim: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expiry: Option<String>,
    pub tier_count: u32,
    pub completed_tiers: u32,
}
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimarisDailyTask {
    pub scans_required: u32,
    pub reward_standing: u64,
}
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VendorPurchaseRecord {
    pub vendor_type: String,
    pub item_id: String,
    pub num_purchased: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expiry: Option<String>,
}
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityProgressSnapshot {
    pub captured_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub daily_focus_remaining: Option<u64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub completed_sorties: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_sortie_reward_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_sortie_reward_at: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub completed_lite_sorties: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_lite_sortie_reward_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_lite_sortie_reward_at: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub periodic_completions: Vec<PeriodicCompletion>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub entrati_vault_count: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub entrati_vault_reset_at: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub conquest_completed: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub endless_xp: Vec<EndlessXpProgress>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub calendar_season: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub calendar_completed_day: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub calendar_completed_challenge_day: Option<i32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub completed_season_challenges: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub completed_season_challenge_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub simaris_daily_available: Option<SimarisDailyTask>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub recent_vendor_purchases: Vec<VendorPurchaseRecord>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub quests_known: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub completed_quests: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub steel_path_unlocked: Option<bool>,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VendorPrice { pub item_id: String, pub quantity: u64 }
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VendorOffer {
    pub item_id: String,
    pub expiry: String,
    pub quantity: u64,
    pub prices: Vec<VendorPrice>,
    pub purchase_limit: Option<u64>,
    pub element: Option<String>,
    pub bonus_percent: Option<f64>,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VendorSnapshot {
    pub id: String,
    pub captured_at: String,
    pub expiry: Option<String>,
    pub offers: Vec<VendorOffer>,
    pub error: Option<String>,
}
#[derive(Clone, Default, Serialize, Deserialize)]
pub struct MasteryProgress {
    pub current: u32,
    pub max: u32,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MasteryAccount {
    #[serde(default)]
    pub coverage: Option<crate::account_mastery::MasteryCoverage>,
    pub total_xp: Option<u64>,
    #[serde(default)]
    pub ranks_complete: bool,
    pub star_normal: Option<MasteryProgress>,
    pub star_steel: Option<MasteryProgress>,
    pub junctions: Option<MasteryProgress>,
    pub steel_junctions: Option<MasteryProgress>,
    pub railjack: Option<MasteryProgress>,
    pub duviri: Option<MasteryProgress>,
}
pub const PROGENITOR_ELEMENTS: &[&str] = &[
    "Impact",
    "Heat",
    "Cold",
    "Electricity",
    "Toxin",
    "Magnetic",
    "Radiation",
];
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgenitorBonus {
    pub element: String,
    pub percent: f64,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingRecipeEntry {
    pub item_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub completion_at: Option<String>,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    #[serde(default, skip_serializing_if="Option::is_none")]
    pub account_scope: Option<String>,
    /// Blueprint IDs for in-progress and finished-but-unclaimed crafts; None means unknown.
    #[serde(default)]
    pub pending_recipes: Option<BTreeMap<String, u64>>,
    /// Individual Foundry jobs with optional completion timestamps; None means unavailable.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pending_recipe_entries: Option<Vec<PendingRecipeEntry>>,
    #[serde(default)]
    pub standing: Option<StandingSnapshot>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub activity: Option<ActivityProgressSnapshot>,
    #[serde(default)]
    pub vendors: Option<Vec<VendorSnapshot>>,
    /// None: older/incomplete capture. Null per item: fingerprint could not be decoded.
    #[serde(default)]
    pub upgrade_counts_by_rank: Option<BTreeMap<String, Option<BTreeMap<u32, u64>>>>,
    #[serde(default)]
    pub loose_unranked_mods: Option<loose_mod_inventory::LooseMods>,
    #[serde(default)]
    pub unranked_equipment_counts: Option<BTreeMap<String,Option<u64>>>,
    #[serde(default)]
    pub rivens: Option<Vec<crate::riven_inventory::OwnedRiven>>,
    pub schema_version: u32,
    pub captured_at: String,
    pub source: String,
    pub complete: bool,
    /// Missing owned categories, retained so optional gaps are never treated as zero.
    #[serde(default)]
    pub missing_owned_groups: Vec<String>,
    pub mastery_rank: Option<u32>,
    pub credits: Option<u64>,
    #[serde(default)]
    pub player_profile: Option<PlayerProfile>,
    #[serde(default)]
    pub mastery_account: Option<MasteryAccount>,
    pub counts: BTreeMap<String, u64>,
    pub ranks: BTreeMap<String, u32>,
    #[serde(default)]
    pub favorites: BTreeSet<String>,
    #[serde(default)]
    pub prime_resurgence: Option<BTreeSet<String>>,
    #[serde(default)]
    pub helminth: Option<BTreeSet<String>>,
    #[serde(default)]
    pub archon_shards: Option<BTreeSet<String>>,
    #[serde(default)]
    pub archon_shard_frames: Option<Vec<archon_inventory::ShardFrame>>,
    #[serde(default)]
    pub incarnon: Option<BTreeSet<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub progenitor_bonuses: Option<BTreeMap<String, Vec<ProgenitorBonus>>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mod_used_by: Option<BTreeMap<String, Vec<String>>>,
}
/// Owned inventory arrays Warframe's API omits until the account acquires an item in that group.
pub const OPTIONAL_PROGRESSION_OWNED_GROUPS: &[&str] = &[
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
    "FusionTreasures",
    "LevelKeys",
    "FlavourItems",
    "WeaponSkins",
];
impl Snapshot {
    pub fn inventory_available(&self) -> bool {
        self.complete
            || (!self.missing_owned_groups.is_empty()
                && self
                    .missing_owned_groups
                    .iter()
                    .all(|g| OPTIONAL_PROGRESSION_OWNED_GROUPS.contains(&g.as_str())))
    }
}
pub fn catalog() -> Result<Catalog, String> {
    catalog_cache::load_catalog()
}
pub fn catalog_arc() -> Result<Arc<Catalog>, String> {
    catalog_cache::load_catalog_arc()
}
pub fn parse(input: &str) -> Result<Snapshot, String> {
    if input.len() > 10 * 1024 * 1024 {
        return Err(crate::i18n_error::code("COLLECTION_FILE_TOO_LARGE"));
    }
    let s: Snapshot = serde_json::from_str(input).map_err(|e| e.to_string())?;
    let max_ranks = catalog_cache::load_catalog_max_ranks_arc()?;
    validate_with_max_ranks(&s, |id| max_ranks.get(id).copied())?;
    Ok(s)
}
pub fn validate(s: &Snapshot, c: &Catalog) -> Result<(), String> {
    if s.ranks.is_empty() {
        return validate_with_max_ranks(s, |_| None);
    }
    if let Some(max_ranks) = catalog_cache::cached_max_ranks_for(c) {
        return validate_with_max_ranks(s, |id| max_ranks.get(id).copied());
    }
    let map: std::collections::HashMap<&str, u32> =
        c.items.iter().map(|i| (i.id.as_str(), i.max_rank)).collect();
    validate_with_max_ranks(s, |id| map.get(id).copied())
}
fn validate_with_max_ranks(
    s: &Snapshot,
    max_rank_of: impl Fn(&str) -> Option<u32>,
) -> Result<(), String> {
    if s.account_scope.as_deref().is_some_and(|scope|!crate::account_scope::valid(scope)){return Err(crate::i18n_error::code("ACCOUNT_SCOPE_INVALID"));}
    if let Some(frames) = &s.archon_shard_frames { archon_inventory::validate(frames)?; }
    if s.pending_recipes.as_ref().is_some_and(|rows| rows.len() > 10000 || rows.iter().any(|(id, count)| !id.starts_with("/Lotus/") || id.len() > 512 || *count == 0 || *count > 10000)) {
        return Err(crate::i18n_error::code("COLLECTION_FOUNDRY_INVALID"));
    }
    if s.pending_recipe_entries.as_ref().is_some_and(|rows| {
        rows.len() > 10000
            || rows.iter().any(|entry| {
                !entry.item_type.starts_with("/Lotus/")
                    || entry.item_type.len() > 512
                    || entry
                        .completion_at
                        .as_deref()
                        .is_some_and(|dt| chrono::DateTime::parse_from_rfc3339(dt).is_err())
            })
    }) {
        return Err(crate::i18n_error::code("COLLECTION_FOUNDRY_INVALID"));
    }
    if let Some(standing) = &s.standing {
        if chrono::DateTime::parse_from_rfc3339(&standing.captured_at).is_err()
            || standing.affiliations.len() > 256 || standing.daily_remaining.len() > 32
            || standing.affiliations.iter().any(|a| a.tag.is_empty() || a.tag.len() > 128 || !a.tag.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'_') || a.rank.is_some_and(|r| !(-2..=10000).contains(&r)) || a.standing.is_some_and(|n| !(-1_000_000..=1_000_000_000).contains(&n)))
            || standing.daily_remaining.iter().any(|(k,n)| !k.starts_with("DailyAffiliation") || k.len()>64 || *n>1_000_000) { return Err(crate::i18n_error::code("COLLECTION_SYNDICATE_INVALID")); }
    }
    if let Some(activity) = &s.activity {
        let bad_tag = |t: &str, max_len: usize| {
            t.trim().is_empty() || t.len() > max_len || t.chars().any(char::is_control)
        };
        if chrono::DateTime::parse_from_rfc3339(&activity.captured_at).is_err()
            || activity.completed_sorties.len() > 128
            || activity.completed_sorties.iter().any(|t| bad_tag(t, 128))
            || activity.completed_lite_sorties.len() > 128
            || activity.completed_lite_sorties.iter().any(|t| bad_tag(t, 128))
            || activity.last_sortie_reward_id.as_deref().is_some_and(|t| bad_tag(t, 128))
            || activity.last_lite_sortie_reward_id.as_deref().is_some_and(|t| bad_tag(t, 128))
            || activity
                .last_sortie_reward_at
                .as_deref()
                .is_some_and(|dt| chrono::DateTime::parse_from_rfc3339(dt).is_err())
            || activity
                .last_lite_sortie_reward_at
                .as_deref()
                .is_some_and(|dt| chrono::DateTime::parse_from_rfc3339(dt).is_err())
            || activity.completed_quests.len() > 512
            || activity.completed_quests.iter().any(|q| bad_tag(q, 256))
            || activity.completed_season_challenge_ids.len() > 512
            || activity.completed_season_challenge_ids.iter().any(|id| bad_tag(id, 64))
        {
            return Err(crate::i18n_error::code("COLLECTION_MASTERY_INVALID"));
        }
    }
    if let Some(vendors) = &s.vendors {
        if vendors.len()>4 || vendors.iter().any(|v| !matches!(v.id.as_str(),"tenet"|"coda"|"teshin"|"acrithis") || chrono::DateTime::parse_from_rfc3339(&v.captured_at).is_err() || v.expiry.as_ref().is_some_and(|d|chrono::DateTime::parse_from_rfc3339(d).is_err()) || v.offers.len()>256 || v.offers.iter().any(|o| !o.item_id.starts_with("/Lotus/") || o.item_id.len()>512 || chrono::DateTime::parse_from_rfc3339(&o.expiry).is_err() || o.quantity>1_000_000 || o.prices.len()>8 || o.prices.iter().any(|p|!p.item_id.starts_with("/Lotus/")||p.item_id.len()>512||p.quantity>1_000_000) || o.bonus_percent.is_some_and(|p|!p.is_finite()|| !(0.0..=100.0).contains(&p)))) { return Err(crate::i18n_error::code("COLLECTION_VENDOR_INVALID")); }
    }
    if let Some(r) = &s.rivens {
        crate::riven_inventory::validate(r)?;
    }
    if s.schema_version != 1
        || s.source.trim().is_empty()
        || chrono::DateTime::parse_from_rfc3339(&s.captured_at).is_err()
    {
        return Err(crate::i18n_error::code("COLLECTION_HEADER_INVALID"));
    }
    if s.counts.values().any(|n| *n > 1_000_000_000)
        || s.ranks.values().any(|n| *n > 100)
        || s.mastery_rank.is_some_and(|n| n > 100)
    {
        return Err(crate::i18n_error::code("COLLECTION_COUNTS_INVALID"));
    }
    if s.credits.is_some_and(|n| n > 1_000_000_000_000) {
        return Err(crate::i18n_error::code("COLLECTION_CREDITS_INVALID"));
    }
    if let Some(items)=&s.unranked_equipment_counts {if items.len()>100000||items.iter().any(|(id,n)|!id.starts_with("/Lotus/")||id.len()>512||n.is_some_and(|n|n>1_000_000_000)){return Err(crate::i18n_error::code("COLLECTION_UNRANKED_INVALID"));}}
    if let Some(items) = &s.loose_unranked_mods { loose_mod_inventory::validate(items)?; }
    if let Some(used_by) = &s.mod_used_by { loose_mod_inventory::validate_used_by(used_by)?; }
    if let Some(bonuses) = &s.progenitor_bonuses {
        if bonuses.len() > 10_000
            || bonuses.iter().any(|(id, rows)| {
                !id.starts_with("/Lotus/")
                    || id.len() > 512
                    || rows.len() > 100
                    || rows.iter().any(|b| {
                        !PROGENITOR_ELEMENTS.contains(&b.element.as_str())
                            || !b.percent.is_finite()
                            || !(25.0..=60.0).contains(&b.percent)
                    })
            })
        {
            return Err(crate::i18n_error::code("COLLECTION_PROGENITOR_INVALID"));
        }
    }
    if let Some(items) = &s.upgrade_counts_by_rank {
        for (id, ranks) in items {
            if !id.starts_with("/Lotus/") || id.len() > 512
                || ranks.as_ref().is_some_and(|r| r.iter().any(|(rank, count)| *rank > 100 || *count > 1_000_000_000)) {
                return Err(crate::i18n_error::code("COLLECTION_MOD_RANKS_INVALID"));
            }
        }
    }
    if let Some(p) = &s.player_profile {
        if p.name.as_ref().is_some_and(|n| {
            n.trim().is_empty() || n.chars().count() > 128 || n.chars().any(char::is_control)
        }) || [p.platinum, p.endo, p.ducats]
            .into_iter()
            .flatten()
            .any(|n| n > 1_000_000_000_000)
        {
            return Err(crate::i18n_error::code("COLLECTION_PROFILE_INVALID"));
        }
    }
    if let Some(a) = &s.mastery_account {
        if a.total_xp.is_some_and(|n| n > 1_000_000_000)
            || [
                &a.star_normal,
                &a.star_steel,
                &a.junctions,
                &a.steel_junctions,
                &a.railjack,
                &a.duviri,
            ]
            .into_iter()
            .flatten()
            .any(|p| p.max == 0 || p.max > 1_000_000 || p.current > p.max)
            || a.railjack.as_ref().is_some_and(|p| p.max != 50)
            || a.duviri.as_ref().is_some_and(|p| p.max != 40)
        {
            return Err(crate::i18n_error::code("COLLECTION_MASTERY_INVALID"));
        }
    }
    for (id, r) in &s.ranks {
        if let Some(max_rank) = max_rank_of(id.as_str()) {
            if *r > max_rank {
                return Err(crate::i18n_error::with_params("COLLECTION_MASTERY_RANK_EXCEEDED", serde_json::json!({ "id": id })));
            }
        }
    }
    Ok(())
}
pub fn count(s: &Snapshot, id: &str) -> Option<u64> {
    s.counts
        .get(id)
        .copied()
        .or(if s.inventory_available() { Some(0) } else { None })
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Need {
    pub item_id: String,
    pub needed: u64,
    pub owned: Option<u64>,
    pub missing: Option<u64>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub needs: Vec<Need>,
    pub credits: u64,
    pub credits_known: bool,
    pub enough_mastery: Option<bool>,
    pub ready: Option<bool>,
    pub materials_ready: Option<bool>,
}
pub fn plan_item(i: &Item, s: &Snapshot, quantity: u64) -> Result<Plan, String> {
    if quantity == 0 || quantity > 1000 {
        return Err(crate::i18n_error::code("FOUNDRY_BATCH_INVALID"));
    }
    let r = i.recipe.as_ref().ok_or_else(|| crate::i18n_error::code("FOUNDRY_NO_RECIPE"))?;
    if r.output == 0 {
        return Err(crate::i18n_error::code("FOUNDRY_YIELD_INVALID"));
    }
    let batches = quantity.div_ceil(r.output);
    let mut amounts = BTreeMap::<String, u64>::new();
    for p in &r.parts {
        let n = if p.reusable {
            p.quantity
        } else {
            p.quantity.checked_mul(batches).ok_or_else(|| crate::i18n_error::code("FOUNDRY_OVERFLOW"))?
        };
        let v = amounts.entry(p.item_id.clone()).or_default();
        *v = if p.reusable {
            (*v).max(n)
        } else {
            v.checked_add(n).ok_or_else(|| crate::i18n_error::code("FOUNDRY_OVERFLOW"))?
        };
    }
    let needs: Vec<_> = amounts
        .into_iter()
        .map(|(item_id, needed)| {
            let owned = count(s, &item_id);
            Need {
                item_id,
                needed,
                owned,
                missing: owned.map(|v| needed.saturating_sub(v)),
            }
        })
        .collect();
    let credits = r.credits.checked_mul(batches).ok_or_else(|| crate::i18n_error::code("FOUNDRY_CREDITS_OVERFLOW"))?;
    let enough_mastery = s.mastery_rank.map(|m| m >= i.mastery_req);
    let credit_ok = s.credits.map(|n| n >= credits);
    let ready = if needs.iter().any(|n| n.missing.is_some_and(|n| n > 0))
        || enough_mastery == Some(false)
        || credit_ok == Some(false)
    {
        Some(false)
    } else if needs.iter().all(|n| n.missing == Some(0))
        && enough_mastery == Some(true)
        && credit_ok == Some(true)
    {
        Some(true)
    } else {
        None
    };
    let materials_ready = if needs.iter().any(|n| n.missing.is_some_and(|v| v > 0)) {
        Some(false)
    } else if needs.iter().all(|n| n.missing == Some(0)) {
        Some(true)
    } else {
        None
    };
    Ok(Plan {
        needs,
        credits,
        credits_known: s.credits.is_some(),
        enough_mastery,
        ready,
        materials_ready,
    })
}
pub fn plan(c: &Catalog, s: &Snapshot, id: &str, quantity: u64) -> Result<Plan, String> {
    if quantity == 0 || quantity > 1000 {
        return Err(crate::i18n_error::code("FOUNDRY_BATCH_INVALID"));
    }
    let i = c.items.iter().find(|i| i.id == id).ok_or_else(|| crate::i18n_error::code("CATALOG_ITEM_NOT_FOUND"))?;
    plan_item(i, s, quantity)
}
pub fn crafting_readiness_map(
    c: &Catalog,
    s: &Snapshot,
) -> Result<BTreeMap<String, Option<bool>>, String> {
    let mut result = BTreeMap::new();
    for item in &c.items {
        if item.recipe.is_some() {
            result.insert(item.id.clone(), plan_item(item, s, 1)?.materials_ready);
        }
    }
    Ok(result)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy_snapshot_does_not_claim_complete_mastery() {
        let s = parse(r#"{"schemaVersion":1,"capturedAt":"2026-10-23T00:00:00Z","source":"legacy","complete":true,"masteryRank":12,"credits":8000,"counts":{},"ranks":{}}"#).unwrap();
        assert!(s.complete);
        assert!(s.mastery_account.is_none());
        assert!(s.player_profile.is_none());
        let roundtrip: Snapshot =
            serde_json::from_str(&serde_json::to_string(&s).unwrap()).unwrap();
        assert!(roundtrip.mastery_account.is_none());
    }
    #[test]
    fn account_progress_and_profile_bounds() {
        let mut s = Snapshot {
            schema_version: 1,
            captured_at: "2026-10-23T00:00:00Z".into(),
            source: "test".into(),
            mastery_account: Some(MasteryAccount::default()),
            ..Default::default()
        };
        assert!(validate(&s, &c()).is_ok());
        for (current, max) in [(1, 0), (51, 50), (0, 1_000_001)] {
            s.mastery_account.as_mut().unwrap().star_normal =
                Some(MasteryProgress { current, max });
            assert!(validate(&s, &c()).is_err());
        }
        s.mastery_account.as_mut().unwrap().star_normal = None;
        s.mastery_account.as_mut().unwrap().junctions = Some(MasteryProgress { current: 14, max: 14 });
        assert!(validate(&s, &c()).is_ok());
        s.mastery_account.as_mut().unwrap().junctions = Some(MasteryProgress { current: 14, max: 13 });
        assert!(validate(&s, &c()).is_err());
        s.mastery_account.as_mut().unwrap().junctions = None;
        s.mastery_account = Some(MasteryAccount {
            total_xp: Some(1_000_000_001),
            ..Default::default()
        });
        assert!(validate(&s, &c()).is_err());
        s.mastery_account = None;
        for name in ["", "   ", "Tenno\nname"] {
            s.player_profile = Some(PlayerProfile {
                name: Some(name.into()),
                ..Default::default()
            });
            assert!(validate(&s, &c()).is_err());
        }
    }
    #[test]
    fn snapshot_rejects_invalid_and_preserves_unknown_ids() {
        let mut s = Snapshot {
            schema_version: 1,
            captured_at: "2026-10-23T00:00:00Z".into(),
            source: "test".into(),
            ..Default::default()
        };
        s.counts.insert("future-item".into(), 2);
        assert!(validate(&s, &c()).is_ok());
        s.ranks.insert("a".into(), 31);
        assert!(validate(&s, &c()).is_err());
        s.ranks.clear();
        s.schema_version = 2;
        assert!(validate(&s, &c()).is_err());
    }
    fn c() -> Catalog {
        Catalog {
            items: vec![Item {
                id: "a".into(),
                name: "A".into(),
                zh: "甲".into(),
                category: "weapon".into(),
                prime: false,
                mastery_req: 2,
                max_rank: 30,
                xp_per_rank: 100,
                vaulted: None,
                recipe: Some(Recipe {
                    output: 2,
                    credits: 10,
                    seconds: 60,
                    parts: vec![
                        Part {
                            item_id: "x".into(),
                            quantity: 3,
                            reusable: false,
                        },
                        Part {
                            item_id: "x".into(),
                            quantity: 2,
                            reusable: false,
                        },
                    ],
                }),
            }],
        }
    }
    #[test]
    fn partial_is_unknown() {
        let s = Snapshot::default();
        assert_eq!(count(&s, "x"), None);
        assert_eq!(plan(&c(), &s, "a", 1).unwrap().ready, None);
    }
    #[test]
    fn batches_and_shared_components() {
        let mut s = Snapshot {
            complete: true,
            credits: Some(20),
            mastery_rank: Some(2),
            ..Default::default()
        };
        s.counts.insert("x".into(), 10);
        let p = plan(&c(), &s, "a", 3).unwrap();
        assert_eq!(p.needs[0].needed, 10);
        assert_eq!(p.credits, 20);
        assert_eq!(p.ready, Some(true));
    }
    #[test]
    fn gates_do_not_consume() {
        let s = Snapshot {
            complete: true,
            credits: Some(0),
            mastery_rank: Some(0),
            ..Default::default()
        };
        assert_eq!(plan(&c(), &s, "a", 1).unwrap().ready, Some(false));
        assert!(s.counts.is_empty());
        assert!(plan(&c(), &s, "a", 0).is_err());
    }
    #[test]
    fn materials_ready_is_independent_of_rank_and_credits() {
        let mut s = Snapshot {
            complete: true,
            credits: Some(0),
            mastery_rank: Some(0),
            ..Default::default()
        };
        s.counts.insert("x".into(), 5);
        let p = plan(&c(), &s, "a", 1).unwrap();
        assert_eq!(p.materials_ready, Some(true));
        assert_eq!(p.ready, Some(false));
    }
    #[test]
    fn reusable_direct_parts_are_not_multiplied_by_batches() {
        let mut c = c();
        c.items[0].recipe.as_mut().unwrap().parts = vec![Part {
            item_id: "bp".into(),
            quantity: 1,
            reusable: true,
        }];
        let mut s = Snapshot {
            complete: true,
            ..Default::default()
        };
        s.counts.insert("bp".into(), 1);
        let p = plan(&c, &s, "a", 10).unwrap();
        assert_eq!(p.needs[0].needed, 1);
        assert_eq!(p.materials_ready, Some(true));
    }
    #[test]
    fn bundled_catalog_has_real_recipes() {
        let c = catalog().unwrap();
        assert!(c.items.len() > 1000);
        assert!(c
            .items
            .iter()
            .any(|i| i.recipe.is_some() && i.name == "Ash"));
    }
    #[test]
    fn progenitor_bonuses_and_mod_used_by_validate_and_stay_optional() {
        let legacy = parse(r#"{"schemaVersion":1,"capturedAt":"2026-10-23T00:00:00Z","source":"legacy","complete":true,"masteryRank":12,"credits":8000,"counts":{},"ranks":{}}"#).unwrap();
        assert!(legacy.progenitor_bonuses.is_none());
        assert!(legacy.mod_used_by.is_none());
        let serialized = serde_json::to_string(&legacy).unwrap();
        assert!(!serialized.contains("progenitorBonuses"));
        assert!(!serialized.contains("modUsedBy"));

        let mut s = legacy;
        s.progenitor_bonuses = Some(BTreeMap::from([(
            "/Lotus/Weapons/Grineer/KuvaLich/LongGuns/Bramma/KuvaBramma".into(),
            vec![ProgenitorBonus {
                element: "Toxin".into(),
                percent: 60.0,
            }],
        )]));
        s.mod_used_by = Some(BTreeMap::from([(
            "/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod".into(),
            vec!["/Lotus/Weapons/Grineer/KuvaLich/LongGuns/Bramma/KuvaBramma".into()],
        )]));
        assert!(validate(&s, &c()).is_ok());

        // Invalid element
        s.progenitor_bonuses = Some(BTreeMap::from([(
            "/Lotus/Weapons/Test".into(),
            vec![ProgenitorBonus {
                element: "Void".into(),
                percent: 40.0,
            }],
        )]));
        assert!(validate(&s, &c()).is_err());

        // Out-of-range percent
        for bad_pct in [24.9, 60.1, f64::NAN, f64::INFINITY] {
            s.progenitor_bonuses = Some(BTreeMap::from([(
                "/Lotus/Weapons/Test".into(),
                vec![ProgenitorBonus {
                    element: "Heat".into(),
                    percent: bad_pct,
                }],
            )]));
            assert!(validate(&s, &c()).is_err());
        }

        // Non-Lotus weapon ID
        s.progenitor_bonuses = Some(BTreeMap::from([(
            "5f0000000000000000000001".into(),
            vec![ProgenitorBonus {
                element: "Heat".into(),
                percent: 40.0,
            }],
        )]));
        assert!(validate(&s, &c()).is_err());

        // Invalid mod_used_by ID rejected by snapshot validate
        s.progenitor_bonuses = None;
        s.mod_used_by = Some(BTreeMap::from([(
            "/Lotus/Upgrades/Mods/Test".into(),
            vec!["5f0000000000000000000001".into()],
        )]));
        assert!(validate(&s, &c()).is_err());
    }
    #[test]
    fn crafting_readiness_map_matches_per_item_plan_results() {
        let cat = catalog_arc().unwrap();
        let snap = Snapshot {
            complete: true,
            mastery_rank: Some(20),
            credits: Some(500_000),
            counts: BTreeMap::from([
                ("/Lotus/Types/Items/MiscItems/AlloyPlate".into(), 50_000),
                ("/Lotus/Types/Items/MiscItems/Ferrite".into(), 50_000),
                ("/Lotus/Types/Items/MiscItems/OrokinCell".into(), 50),
            ]),
            ..Default::default()
        };
        let readiness = crafting_readiness_map(&cat, &snap).unwrap();
        let recipe_items: Vec<_> = cat.items.iter().filter(|i| i.recipe.is_some()).collect();
        assert_eq!(readiness.len(), recipe_items.len());
        for item in recipe_items.iter().take(25) {
            let expected = plan(&cat, &snap, &item.id, 1).unwrap().materials_ready;
            assert_eq!(readiness.get(&item.id).copied(), Some(expected));
        }
    }
    #[test]
    fn activity_quest_and_steel_path_fields_validate_and_stay_optional() {
        let legacy = parse(r#"{"schemaVersion":1,"capturedAt":"2026-10-23T00:00:00Z","source":"legacy","complete":true,"counts":{},"ranks":{},"activity":{"capturedAt":"2026-10-23T00:00:00Z"}}"#).unwrap();
        let act = legacy.activity.as_ref().unwrap();
        assert!(!act.quests_known);
        assert!(act.completed_quests.is_empty());
        assert_eq!(act.steel_path_unlocked, None);
        let serialized = serde_json::to_string(&legacy).unwrap();
        assert!(!serialized.contains("questsKnown"));
        assert!(!serialized.contains("completedQuests"));
        assert!(!serialized.contains("steelPathUnlocked"));

        let mut s = legacy;
        s.activity = Some(ActivityProgressSnapshot {
            captured_at: "2026-10-23T00:00:00Z".into(),
            quests_known: true,
            completed_quests: vec!["/Lotus/Types/Keys/DragonQuest/DragonQuestKeyChain".into()],
            steel_path_unlocked: Some(false),
            ..Default::default()
        });
        assert!(validate(&s, &c()).is_ok());

        s.activity.as_mut().unwrap().completed_quests = vec!["bad\nquest".into()];
        assert!(validate(&s, &c()).is_err());

        s.activity.as_mut().unwrap().completed_quests = vec!["x".repeat(257)];
        assert!(validate(&s, &c()).is_err());

        s.activity.as_mut().unwrap().completed_quests = (0..513).map(|i| format!("/Lotus/Quest/{i}")).collect();
        assert!(validate(&s, &c()).is_err());

        s.activity = Some(ActivityProgressSnapshot {
            captured_at: "2026-10-23T00:00:00Z".into(),
            completed_sorties: vec!["6b0d9a8000000000000000bb".into()],
            last_sortie_reward_id: Some("6b0d9a8000000000000000bb".into()),
            last_sortie_reward_at: Some("2026-10-23T00:00:00Z".into()),
            completed_lite_sorties: vec!["6b0c57f10000000000000022".into()],
            last_lite_sortie_reward_id: Some("6b0c57f10000000000000022".into()),
            last_lite_sortie_reward_at: Some("2026-10-23T00:00:00Z".into()),
            ..Default::default()
        });
        assert!(validate(&s, &c()).is_ok());

        s.activity.as_mut().unwrap().last_lite_sortie_reward_at = Some("not-a-timestamp".into());
        assert!(validate(&s, &c()).is_err());
    }
}
