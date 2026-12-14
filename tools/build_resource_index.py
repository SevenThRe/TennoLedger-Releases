"""Build desktop/public/resource-index.json and sync missing resource icons from browse.wf."""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
import io
import json
import os
import re
import time
import urllib.request
from pathlib import Path

try:
    from PIL import Image
except ImportError:
    Image = None

EXPORT_BASE_URL = "https://browse.wf/warframe-public-export-plus/"
ASSET_BASE_URL = "https://browse.wf"
USER_AGENT = "TennoLedger resource-index-builder"
ROOT = Path(__file__).resolve().parents[1]
PUBLIC_DIR = ROOT / "desktop" / "public"
ARTWORK_DIR = PUBLIC_DIR / "reference" / "artwork"
OUTPUT_PATH = PUBLIC_DIR / "resource-index.json"

TAG_RE = re.compile(r"<[^>]*>")
SPACE_RE = re.compile(r"[ \t]+")
BLANK_LINES_RE = re.compile(r"\n{3,}")
GENERIC_BLUEPRINT_ARTWORK = "/reference/artwork/7103cbbb3146baadbd3ca506.png"
GENERIC_BP_LABEL_RE = re.compile(r"^(?:blueprint|蓝图|设计图)$", re.IGNORECASE)

EXCLUDE_EXACT = frozenset({
    "/Lotus/Types/Game/CatbrowPet/CatbrowGeneticSignatureStarterPack",
    "/Lotus/Types/Gameplay/Duviri/Resource/DuviriEndlessItem",
    "/Lotus/Types/Gameplay/Duviri/Resource/DuviriMushroomSeed",
    "/Lotus/Types/Gameplay/EntratiLab/Resources/EntratiLanthornBundle",
    "/Lotus/Types/Items/Deimos/InfestedWyrmBlood",
    "/Lotus/Types/Items/MiscItems/PolymerBundle240TutorialQuest",
    "/Lotus/Types/Items/MiscItems/PolymerBundleRaidTutorial",
    "/Lotus/Types/Items/MiscItems/Salvage1000JunctionReward",
    "/Lotus/Types/Items/MiscItems/Salvage450TutorialQuest",
    "/Lotus/Types/Items/MiscItems/Salvage500JunctionReward",
    "/Lotus/Types/Items/MiscItems/SalvageRaidTutorial",
    "/Lotus/Types/Items/MiscItems/SteelEssence20Pack",
    "/Lotus/Types/Items/MiscItems/1999FixedStickersPack",
    "/Lotus/Types/Items/MiscItems/1999FreeStickersPack",
    "/Lotus/Types/Items/MiscItems/ApartmentPenthouseKey",
    "/Lotus/Types/Items/MiscItems/CustomizationSlotUnlocker",
    "/Lotus/Types/Items/MiscItems/ModSlotUnlocker",
    "/Lotus/Types/Items/MiscItems/DangerRoomKey",
    "/Lotus/Types/Items/MiscItems/DuviriGuidingHandPuzzleUpgrade",
    "/Lotus/Types/Items/MiscItems/InstantSalvageRepairItem",
    "/Lotus/Types/Items/MiscItems/FormaOmega",
    "/Lotus/Types/Items/MiscItems/UmbraEchoes",
    "/Lotus/Types/Gameplay/1999Wf/Quest/LoanerWeaponsItem",
    "/Lotus/Types/Gameplay/EntratiLab/Quest/GargoyleMiscItem",
    "/Lotus/Types/Gameplay/NarmerSorties/ArchonCrystal",
    "/Lotus/Types/Gameplay/NarmerSorties/ArchonCrystalMythic",
    "/Lotus/Types/Game/KubrowPet/KubrowPetCollarItem",
    "/Lotus/Types/Game/KubrowPet/KubrowPetFood",
    "/Lotus/Types/Items/SyndicateDogTags/KelaEventDogTag",
    "/Lotus/Types/Game/Nemesis/KuvaLich/CapturedInfestedLichToken",
    "/Lotus/Types/Game/Nemesis/KuvaLich/CapturedInfestedDJRomToken",
    "/Lotus/Types/Game/Nemesis/KuvaLich/CapturedInfestedDrillBitToken",
    "/Lotus/Types/Game/Nemesis/KuvaLich/CapturedInfestedHardDriveToken",
    "/Lotus/Types/Game/Nemesis/KuvaLich/CapturedInfestedPacketToken",
    "/Lotus/Types/Game/Nemesis/KuvaLich/CapturedInfestedZekeToken",
})

EXCLUDE_PREFIXES = (
    "/Lotus/Types/Recipes/",
    "/Lotus/Types/Gameplay/1999Wf/Gifts/",
    "/Lotus/Types/Gameplay/Duviri/Resource/Fish/DuviriFish",
    "/Lotus/Types/Items/Fish/Duviri/",
    "/Lotus/Types/Items/PhotoBooth/",
    "/Lotus/Types/Items/DangerRoom/",
    "/Lotus/Types/Items/ShipDecos/",
    "/Lotus/Types/Items/ShipFeatureItems/",
    "/Lotus/Types/Items/Ships/",
    "/Lotus/Types/Items/SongItems/",
    "/Lotus/Types/Items/InfestedFoundry/",
    "/Lotus/Types/Items/MiscItems/IncarnonAdapters/",
    "/Lotus/Types/Items/MiscItems/PhotoboothTile",
    "/Lotus/Types/Items/MiscItems/Nora",
    "/Lotus/Types/Items/MiscItems/TNWArchonItem",
    "/Lotus/Types/Items/MiscItems/LibraryScanner",
    "/Lotus/Types/Items/MiscItems/SolarisMiningTool",
    "/Lotus/Types/Items/MiscItems/FocusLens",
    "/Lotus/Upgrades/Focus/",
    "/Lotus/Types/Game/Projections/",
    "/Lotus/Types/Game/SpectreArmies/",
    "/Lotus/Types/PickUps/LoreCards/",
    "/Lotus/Types/StoreItems/",
    "/Lotus/Types/Keys/",
    "/Lotus/Types/Items/SyndicateDogTags/Nora",
)

EXCLUDED_PARENTS = frozenset({
    "/Lotus/Types/Items/Fish/FishItem",
    "/Lotus/Types/Items/ShipDecorationLayerItem",
    "/Lotus/Types/Items/MiscItems/WarframeComponentItem",
    "/Lotus/Types/Items/MiscItems/ArchwingComponentItem",
    "/Lotus/Types/Items/MiscItems/ShipComponentItem",
})

EXTRA_GEAR_IDS = (
    "/Lotus/Types/Game/FishBait/Infested/InfestedFishBaitA",
    "/Lotus/Types/Game/FishBait/Infested/OrokinFishBaitA",
    "/Lotus/Types/Restoratives/Consumable/RazorbackCipher",
)

SMALL_WORDS = frozenset({"of", "the", "and", "in", "for", "to", "a", "an", "on"})
UPPER_ACRONYMS = frozenset({"II", "III", "IV", "V", "VI", "CD", "ALU", "DNA"})
EXACT_CASED_TOKENS = {
    "on-lyne": "On-lyne",
}

SYNDICATE_BOUNTY_LOCATIONS = {
    "CetusSyndicate": ("Earth", "Cetus"),
    "SolarisSyndicate": ("Venus", "Orb Vallis"),
    "EntratiSyndicate": ("Deimos", "Cambion Drift"),
    "ZarimanSyndicate": ("Zariman", "Chrysalith"),
    "EntratiLabSyndicate": ("Deimos", "Sanctum Anatomica"),
    "HexSyndicate": ("Höllvania", "Central Mall"),
    "TauFornaxCasino": ("Fornax", "Lastbloom Lounge"),
    "TauFornaxDocks": ("Fornax", "Manifold 90-BF"),
    "TauFornaxJunkyard": ("Fornax", "Elder Rustgarden"),
}

FALLBACK_DESCRIPTIONS = {
    "/Lotus/Types/Gameplay/Eidolon/Resources/SentientShards/SentientShardSynthesizedItem": (
        "A synthesized Eidolon shard awarded in Sanctuary Onslaught. Can be converted into 5,000 Focus.",
        "在圣殿突袭中获得的合成夜灵碎片，可转化为 5,000 专精点数。",
    ),
    "/Lotus/Types/Gameplay/JadeShadows/Resources/BioplasmaItem": (
        "Biological plasma sample recovered from Infested targets.\n\nLocation: Uranus / Quest Missions",
        "从感染者目标身上回收的生物原生质样本。\n\n获取地点：天王星 / 系列任务",
    ),
    "/Lotus/Types/Gameplay/JadeShadows/Resources/JuggernautBehemothItem": (
        "Chitinous pigment tissue harvested from a Juggernaut Behemoth.\n\nLocation: Infested Boss Encounters",
        "从巨兽主宰身上采集的几丁质色素组织。\n\n获取地点：感染者首领遭遇战",
    ),
}


def clean_label(raw: object) -> str:
    if not isinstance(raw, str) or not raw:
        return ""
    text = TAG_RE.sub(" ", raw).replace("\r\n", " ").replace("\r", " ").replace("\n", " ")
    return SPACE_RE.sub(" ", text).strip()


def clean_description(raw: object) -> str:
    if not isinstance(raw, str) or not raw:
        return ""
    text = TAG_RE.sub("", raw).replace("\r\n", "\n").replace("\r", "\n")
    lines = [SPACE_RE.sub(" ", line).strip() for line in text.split("\n")]
    return BLANK_LINES_RE.sub("\n\n", "\n".join(lines)).strip()


def normalize_en_name(item_id: str, en_raw: str, existing_name: str | None) -> str:
    if item_id == "/Lotus/Types/Items/MiscItems/Forma":
        return "Forma"
    is_all_caps = len(en_raw) > 3 and en_raw.isupper()
    words = en_raw.split(" ")
    formatted: list[str] = []
    for idx, word in enumerate(words):
        lower = word.lower()
        upper = word.upper()
        if lower in EXACT_CASED_TOKENS:
            formatted.append(EXACT_CASED_TOKENS[lower])
        elif upper in UPPER_ACRONYMS:
            formatted.append(upper)
        elif idx > 0 and lower in SMALL_WORDS:
            formatted.append(lower)
        elif is_all_caps:
            if "-" in word:
                formatted.append("-".join(seg.capitalize() for seg in word.split("-")))
            else:
                formatted.append(word.capitalize())
        else:
            formatted.append(word)
    return " ".join(formatted)


def normalize_image_ext(path_or_url: str) -> str:
    ext = Path(path_or_url).suffix.lower() or ".png"
    if ext == ".jpeg":
        return ".jpg"
    if ext not in (".png", ".jpg", ".webp"):
        return ".png"
    return ext


def load_export_json(filename: str, cache_dir: Path | None, *, offline: bool = False) -> tuple[dict, bytes]:
    if cache_dir is not None:
        cached = cache_dir / filename
        if cached.is_file():
            raw = cached.read_bytes()
            return json.loads(raw.decode("utf-8")), raw
    if offline:
        raise FileNotFoundError(f"Missing cached export in offline mode: {filename}")
    req = urllib.request.Request(EXPORT_BASE_URL + filename, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=60) as resp:
        raw = resp.read()
    if cache_dir is not None:
        cache_dir.mkdir(parents=True, exist_ok=True)
        (cache_dir / filename).write_bytes(raw)
    return json.loads(raw.decode("utf-8")), raw


def should_include_resource(item_id: str, entry: dict, dict_en: dict, dict_zh: dict) -> bool:
    if item_id in EXCLUDE_EXACT:
        return False
    if entry.get("productCategory") not in ("MiscItems", "FusionTreasures"):
        return False
    if any(item_id.startswith(prefix) for prefix in EXCLUDE_PREFIXES):
        return False
    if entry.get("showInInventory") is False:
        return False
    if "primeSellingPrice" in entry or "dissectionParts" in entry:
        return False
    if entry.get("parentName") in EXCLUDED_PARENTS:
        return False
    if "deco" in entry and entry.get("productCategory") != "FusionTreasures":
        return False
    en = clean_label(dict_en.get(entry.get("name", ""), ""))
    zh = clean_label(dict_zh.get(entry.get("name", ""), ""))
    if not en or not zh:
        return False
    if "[PH]" in en or "[PH]" in zh or en.startswith("/Lotus/") or zh.startswith("/Lotus/") or "|ERA|" in en:
        return False
    return True


def is_valid_image_bytes(data: bytes) -> bool:
    if len(data) < 24:
        return False
    return (
        data.startswith(b"\x89PNG\r\n\x1a\n")
        or data.startswith(b"\xff\xd8\xff")
        or (data[:4] == b"RIFF" and data[8:12] == b"WEBP")
    )


def compact_image_bytes(data: bytes, target_ext: str) -> bytes:
    if Image is None or target_ext.lower() != ".png" or not data.startswith(b"\x89PNG\r\n\x1a\n"):
        return data
    try:
        with Image.open(io.BytesIO(data)) as img:
            w, h = img.size
            resized = img
            if max(w, h) > 256:
                scale = 256.0 / float(max(w, h))
                new_size = (max(1, round(w * scale)), max(1, round(h * scale)))
                resized = img.resize(new_size, Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            resized.save(buf, format="PNG", optimize=True)
            out = buf.getvalue()
            if is_valid_image_bytes(out) and len(out) < len(data):
                return out
    except Exception:
        return data
    return data


def fetch_icon_to_disk(wf_icon: str, dest_path: Path, fallback_url: str = "") -> int:
    candidate_urls = [ASSET_BASE_URL + wf_icon]
    if fallback_url and fallback_url not in candidate_urls:
        candidate_urls.append(fallback_url)
    last_err: Exception | None = None
    for url in candidate_urls:
        for attempt in range(1, 5):
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 " + USER_AGENT, "Connection": "close"})
                with urllib.request.urlopen(req, timeout=30) as resp:
                    raw = resp.read()
                if not is_valid_image_bytes(raw):
                    raise ValueError(f"Invalid image header for {url}")
                compact = compact_image_bytes(raw, dest_path.suffix)
                dest_path.parent.mkdir(parents=True, exist_ok=True)
                tmp = dest_path.with_suffix(dest_path.suffix + f".tmp.{os.getpid()}")
                try:
                    tmp.write_bytes(compact)
                    os.replace(tmp, dest_path)
                finally:
                    tmp.unlink(missing_ok=True)
                return len(compact)
            except urllib.error.HTTPError as exc:
                last_err = exc
                if exc.code == 404:
                    break
                if attempt < 4:
                    time.sleep(1.5 * attempt)
            except Exception as exc:
                last_err = exc
                if attempt < 4:
                    time.sleep(1.5 * attempt)
    raise RuntimeError(f"Failed downloading icon {candidate_urls}: {last_err}")


def fallback_acquisition_drops(item_id: str, entry: dict) -> list[dict]:
    if item_id.startswith("/Lotus/Types/Items/Eidolon/AnimalTag"):
        return [{"location": "Earth/Plains of Eidolon (Conservation)", "chance": None}]
    if item_id.startswith("/Lotus/Types/Items/Solaris/AnimalTag"):
        return [{"location": "Venus/Orb Vallis (Conservation)", "chance": None}]
    if item_id.startswith("/Lotus/Types/Items/Deimos/AnimalTag"):
        return [{"location": "Deimos/Cambion Drift (Conservation)", "chance": None}]
    if item_id.startswith("/Lotus/Types/Items/MushroomJournal/"):
        return [{"location": "Venus/Deepmines (Deepmines Bounty)", "chance": None}]
    if item_id == "/Lotus/Types/Items/MiscItems/MushroomFood":
        return [{"location": "Venus/Deepmines (Deepmines Bounty)", "chance": None}]
    if item_id.startswith("/Lotus/Types/Gameplay/Duviri/Resource/Fish/GenericDuviriFishPart"):
        return [{"location": "Duviri/The Duviri Experience (Maw Feeding)", "chance": None}]
    if item_id.startswith("/Lotus/Types/Gameplay/Eidolon/Resources/SentientShards/"):
        if "Lephantis" in item_id:
            return [{"location": "Earth/Plains of Eidolon (Operation: Plague Star Hemocyte)", "chance": 100}]
        if "Synthesized" in item_id:
            return [{"location": "Sanctuary Onslaught", "chance": None}]
        return [{"location": "Earth/Plains of Eidolon (Eidolon Hunt)", "chance": 100}]
    if item_id.startswith("/Lotus/Types/Items/SyndicateDogTags/"):
        if item_id.endswith("UniversalSyndicateDogTag"):
            return [{"location": "Disruption (Conduit Reward)", "chance": 5}]
        return [{"location": "Syndicate Alert Missions (Medallion Pickup)", "chance": None}]
    if item_id.startswith("/Lotus/Types/Items/FusionTreasures/OroFusexOrnament"):
        return [{"location": "Star Chart Storage Containers & Lockers", "chance": None}]
    if item_id.startswith("/Lotus/Types/Items/FusionTreasures/OroFusex"):
        if item_id.endswith("OroFusexF"):
            return [{"location": "Sorties", "chance": 28}]
        return [
            {"location": "Maroo's Bazaar (Weekly Ayatan Treasure Hunt)", "chance": None},
            {"location": "Arbitrations", "chance": None},
        ]
    if item_id.startswith("/Lotus/Types/Gameplay/NarmerSorties/ArchonCrystal"):
        return [
            {"location": "Archon Hunt (Weekly Finale)", "chance": None},
            {"location": "Deimos/Sanctum Anatomica (Netracells & Deep Archimedea)", "chance": None},
            {"location": "Höllvania/Temporal Archimedea", "chance": None},
        ]
    if item_id == "/Lotus/Types/Items/MiscItems/DistillPoints":
        return [{"location": "Deimos/Sanctum Anatomica (Loid Arcane Dissolution)", "chance": None}]
    if item_id == "/Lotus/Types/Items/MiscItems/CodaWeaponBucks":
        return [{"location": "Höllvania/Earth Proxima (Technocyte Coda Showdown)", "chance": 100}]
    if item_id == "/Lotus/Types/Items/MiscItems/1999ConquestBucks":
        return [{"location": "Höllvania/Temporal Archimedea", "chance": None}]
    if item_id == "/Lotus/Types/Items/MiscItems/KahlCreds":
        return [{"location": "Earth/Drifter's Camp (Break Narmer Weekly Mission)", "chance": None}]
    if item_id == "/Lotus/Types/Items/MiscItems/GranumBucks":
        return [{"location": "Railjack Void Storms", "chance": None}]
    if item_id == "/Lotus/Types/Items/MiscItems/PrimeBucks":
        return [{"location": "Relays (Prime Part Kiosk Exchange)", "chance": None}]
    if item_id == "/Lotus/Types/Items/MiscItems/DagathAbyssItem":
        return [{"location": "Ceres/Abyssal Zone (Exterminate)", "chance": 100}]
    if item_id == "/Lotus/Types/Items/MiscItems/ShrineFragment":
        return [{"location": "Earth/Saya's Visions (Shrine Defense)", "chance": 100}]
    if item_id == "/Lotus/Types/Items/MiscItems/SentientFragmentLootItem":
        return [{"location": "Veil Proxima (Sentient Anomaly Murex)", "chance": 100}]
    if item_id.startswith("/Lotus/Types/Gameplay/Tau/Resources/"):
        return [{"location": "Perita / Tau Missions", "chance": None}]
    if item_id.startswith("/Lotus/Types/Gameplay/Shadowgrapher/"):
        return [{"location": "Vesper Relay / Shadowgrapher Missions", "chance": None}]
    if item_id.startswith("/Lotus/Types/JadeShadowsPart2Mission/"):
        return [{"location": "Eight Claw / Pontis Tower Missions", "chance": None}]
    if item_id.startswith("/Lotus/Types/Gameplay/JadeShadows/"):
        return [{"location": "Uranus/Brutus (Ascension)", "chance": None}]
    return [{"location": "In-Game Missions / Vendor Offerings", "chance": None}]


REWARD_QTY_RE = re.compile(r"^(\d[\d,.]*)\s*[xX×]\s*(.+)$")


def normalize_reward_label(raw: object) -> str | None:
    text = str(raw or "").strip()
    if not text:
        return None
    m = REWARD_QTY_RE.match(text)
    if m:
        return f"{m.group(1)}X {m.group(2).strip()}"
    return text


def dedupe_drops(rows: list[dict]) -> list[dict]:
    seen: set[tuple] = set()
    prelim: list[dict] = []
    for row in rows:
        loc = str(row.get("location") or "").strip()
        if not loc or "undefined" in loc:
            continue
        raw_chance = row.get("chance")
        chance = round(float(raw_chance), 2) if isinstance(raw_chance, (int, float)) else None
        reward = normalize_reward_label(row.get("reward"))
        rotation = str(row.get("rotation") or "").strip() or None
        key = (loc, chance, (reward or "").casefold(), rotation)
        if key in seen:
            continue
        seen.add(key)
        entry: dict[str, object] = {"location": loc, "chance": chance}
        if reward:
            entry["reward"] = reward
        if rotation:
            entry["rotation"] = rotation
        prelim.append(entry)

    rewarded_pairs = {(r["location"], r["chance"]) for r in prelim if r.get("reward")}
    return [
        r for r in prelim
        if r.get("reward") or (r["location"], r["chance"]) not in rewarded_pairs
    ]


def build_bounty_drops(bounty_catalog_path: Path) -> dict[str, list[dict]]:
    if not bounty_catalog_path.is_file():
        return {}
    bounty = json.loads(bounty_catalog_path.read_text(encoding="utf-8"))
    by_item: dict[str, list[dict]] = {}
    for deck in (bounty.get("decks") or {}).values():
        syndicate = deck.get("syndicate", "")
        planet, hub = SYNDICATE_BOUNTY_LOCATIONS.get(syndicate, ("", ""))
        if not planet:
            continue
        tier_en = deck.get("tierLabelEn") or "Bounty"
        min_lv = deck.get("minLevel") or 0
        max_lv = deck.get("maxLevel") or 0
        rot = deck.get("rotation")
        lv_prefix = f"Level {min_lv} - {max_lv} " if min_lv and max_lv else ""
        loc = f"{planet}/{hub} ({lv_prefix}{tier_en})"
        if rot:
            loc += f", Rotation {rot}"
        for rew in deck.get("rewards") or []:
            iid = rew.get("itemId")
            if not isinstance(iid, str) or not iid.startswith("/Lotus/"):
                continue
            qty = int(rew.get("quantity") or 1)
            en_name = str(rew.get("en") or "").strip()
            row: dict[str, object] = {
                "location": loc,
                "chance": rew.get("chance"),
            }
            if qty > 1 and en_name:
                row["reward"] = f"{qty}X {en_name}"
            if rot:
                row["rotation"] = rot
            by_item.setdefault(iid, []).append(row)
    return by_item


def build_fish_dissection_drops(exp_res: dict, dict_en: dict) -> dict[str, list[dict]]:
    by_part: dict[str, list[dict]] = {}
    seen_fish_per_part: set[tuple[str, str]] = set()
    for fish_id, entry in sorted(exp_res.items()):
        if not isinstance(entry, dict):
            continue
        parts = entry.get("dissectionParts")
        if not isinstance(parts, list) or not parts:
            continue
        fish_en = clean_label(dict_en.get(entry.get("name", ""), ""))
        if not fish_en:
            continue
        if "/Eidolon/" in fish_id:
            loc = "Earth/Plains of Eidolon (Fishing)"
        elif "/Solaris/" in fish_id:
            loc = "Venus/Orb Vallis (Fishing)"
        elif "/Deimos/" in fish_id:
            loc = "Deimos/Cambion Drift (Fishing)"
        else:
            continue
        for part_id in parts:
            if not isinstance(part_id, str):
                continue
            pair = (part_id, fish_en)
            if pair in seen_fish_per_part:
                continue
            seen_fish_per_part.add(pair)
            by_part.setdefault(part_id, []).append({
                "location": loc,
                "chance": 100,
                "reward": fish_en,
            })
    return by_part


def main() -> None:
    parser = argparse.ArgumentParser(description="Rebuild desktop/public/resource-index.json and download missing icons")
    parser.add_argument("--cache-dir", type=Path, default=None)
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--workers", type=int, default=6)
    args = parser.parse_args()

    exp_res, raw_res = load_export_json("ExportResources.json", args.cache_dir, offline=args.offline)
    exp_gear, raw_gear = load_export_json("ExportGear.json", args.cache_dir, offline=args.offline)
    exp_rec, raw_rec = load_export_json("ExportRecipes.json", args.cache_dir, offline=args.offline)
    exp_keys, raw_keys = load_export_json("ExportKeys.json", args.cache_dir, offline=args.offline)
    exp_cust, raw_cust = load_export_json("ExportCustoms.json", args.cache_dir, offline=args.offline)
    exp_drones, raw_drones = load_export_json("ExportDrones.json", args.cache_dir, offline=args.offline)
    dict_zh, raw_zh = load_export_json("dict.zh.json", args.cache_dir, offline=args.offline)
    dict_en, raw_en = load_export_json("dict.en.json", args.cache_dir, offline=args.offline)

    source_sha = hashlib.sha256(raw_res + raw_gear + raw_rec + raw_keys + raw_cust + raw_drones).hexdigest()
    lang_sha = hashlib.sha256(raw_zh + raw_en).hexdigest()

    existing_ri = json.loads(OUTPUT_PATH.read_text(encoding="utf-8"))
    catalog = json.loads((PUBLIC_DIR / "catalog.json").read_text(encoding="utf-8"))
    item_details = json.loads((PUBLIC_DIR / "item-details.json").read_text(encoding="utf-8")).get("items", {})
    item_details_zh = json.loads((PUBLIC_DIR / "item-details-zh.json").read_text(encoding="utf-8")).get("items", {})

    cat_by_id = {x["id"]: x for x in catalog.get("items", []) if isinstance(x, dict) and "id" in x}
    old_ri_by_id = {x["id"]: x for x in existing_ri.get("items", []) if isinstance(x, dict) and "id" in x}

    recipes: dict = existing_ri["recipes"]
    goal_ids: list[str] = existing_ri["goalIds"]
    blueprint_ids: list[str] = existing_ri["blueprintIds"]
    pending_outputs: dict = dict(existing_ri.get("pendingRecipeOutputs", {}))
    goal_set = set(goal_ids)

    foundry_export_lookup: dict[str, dict] = {}
    for src_map in (exp_res, exp_gear, exp_keys, exp_cust, exp_drones):
        for k, v in src_map.items():
            if isinstance(v, dict) and k not in foundry_export_lookup:
                foundry_export_lookup[k] = v

    foundry_candidates: dict[str, dict] = {}
    for bp_id, rec in sorted(exp_rec.items()):
        if not isinstance(rec, dict) or "/AbilityOverrides/" in bp_id:
            continue
        res_id = str(rec.get("resultType") or "").strip()
        if not res_id or not res_id.startswith("/Lotus/"):
            continue
        if bp_id not in pending_outputs:
            pending_outputs[bp_id] = {
                "itemId": res_id,
                "output": int(rec.get("num") or 1),
                "reusable": not bool(rec.get("consumeOnUse", True)),
            }
        ev = foundry_export_lookup.get(res_id) or foundry_export_lookup.get(bp_id)
        if not isinstance(ev, dict):
            continue
        en_raw = clean_label(dict_en.get(ev.get("name", ""), ""))
        zh_raw = clean_label(dict_zh.get(ev.get("name", ""), ""))
        if "[PH]" in en_raw or "[PH]" in zh_raw or en_raw.startswith("/Lotus/") or zh_raw.startswith("/Lotus/"):
            continue
        en_name = normalize_en_name(res_id, en_raw, None) if en_raw else ""
        wf_icon = str(ev.get("icon") or "").strip()
        prev_cat = cat_by_id.get(res_id) or {}
        cat_img = str(prev_cat.get("image") or "").strip()
        cat_zh = str(prev_cat.get("zh") or "").strip()
        cat_en = str(prev_cat.get("name") or "").strip()
        needs_img = (not cat_img or cat_img == GENERIC_BLUEPRINT_ARTWORK) and bool(wf_icon)
        needs_name = (
            not prev_cat
            or not cat_zh
            or bool(GENERIC_BP_LABEL_RE.match(cat_zh))
            or not cat_en
            or bool(GENERIC_BP_LABEL_RE.match(cat_en))
        )
        if needs_img or needs_name:
            if en_name or zh_raw or wf_icon:
                foundry_candidates[res_id] = {
                    "en": en_name,
                    "zh": zh_raw,
                    "wf_icon": wf_icon,
                }

    selected_ids: set[str] = set()
    export_lookup: dict[str, dict] = {}
    for k, v in exp_res.items():
        if isinstance(v, dict):
            export_lookup[k] = v
            if should_include_resource(k, v, dict_en, dict_zh):
                selected_ids.add(k)
    for k in EXTRA_GEAR_IDS:
        v = exp_gear.get(k)
        if isinstance(v, dict):
            export_lookup[k] = v
            selected_ids.add(k)

    ids = sorted(selected_ids)
    old_res_in_recipes = set(recipes.keys()) & set(existing_ri.get("resourceIds", []))
    assert old_res_in_recipes.issubset(selected_ids), f"Missing recipe-stop resourceIds: {old_res_in_recipes - selected_ids}"
    resource_ids = sorted(selected_ids | old_res_in_recipes)

    used_in_graph = set(goal_ids) | set(blueprint_ids) | set(recipes.keys()) | set(pending_outputs.keys())
    for rec in recipes.values():
        for part in rec.get("parts", []):
            used_in_graph.add(part["itemId"])
    for out in pending_outputs.values():
        used_in_graph.add(out["itemId"])

    extra_graph_item_ids = sorted(
        k for k in old_ri_by_id
        if k not in selected_ids and k not in cat_by_id and k in used_in_graph
    )

    icon_tasks: list[tuple[str, str, Path, str]] = []
    resolved_images: dict[str, tuple[str, str]] = {}

    for item_id in ids + extra_graph_item_ids:
        prev = cat_by_id.get(item_id) or old_ri_by_id.get(item_id) or {}
        er = export_lookup.get(item_id) or exp_res.get(item_id) or exp_gear.get(item_id) or {}
        wf_icon = str(er.get("icon") or "").strip()
        prev_img = prev.get("image")
        prev_url = str(prev.get("imageUrl") or "").strip()

        if isinstance(prev_img, str) and prev_img.startswith("/reference/artwork/"):
            disk_path = PUBLIC_DIR / prev_img.lstrip("/")
            if disk_path.is_file() and is_valid_image_bytes(disk_path.read_bytes()):
                resolved_images[item_id] = (prev_img, prev_url or (ASSET_BASE_URL + wf_icon if wf_icon else ""))
                continue
            if wf_icon:
                resolved_images[item_id] = (prev_img, prev_url or (ASSET_BASE_URL + wf_icon))
                icon_tasks.append((item_id, wf_icon, disk_path, prev_url))
                continue

        if wf_icon:
            ext = normalize_image_ext(wf_icon)
            canonical_url = ASSET_BASE_URL + wf_icon
            stem = hashlib.sha256(canonical_url.encode("utf-8")).hexdigest()[:24]
            rel_img = f"/reference/artwork/{stem}{ext}"
            disk_path = PUBLIC_DIR / rel_img.lstrip("/")
            resolved_images[item_id] = (rel_img, canonical_url)
            if not (disk_path.is_file() and is_valid_image_bytes(disk_path.read_bytes())):
                icon_tasks.append((item_id, wf_icon, disk_path, prev_url))

    for item_id, meta in foundry_candidates.items():
        if item_id in resolved_images:
            continue
        wf_icon = meta["wf_icon"]
        if not wf_icon:
            continue
        ext = normalize_image_ext(wf_icon)
        canonical_url = ASSET_BASE_URL + wf_icon
        stem = hashlib.sha256(canonical_url.encode("utf-8")).hexdigest()[:24]
        rel_img = f"/reference/artwork/{stem}{ext}"
        disk_path = PUBLIC_DIR / rel_img.lstrip("/")
        resolved_images[item_id] = (rel_img, canonical_url)
        if not (disk_path.is_file() and is_valid_image_bytes(disk_path.read_bytes())):
            icon_tasks.append((item_id, wf_icon, disk_path, ""))

    dedup_icon_tasks: dict[Path, tuple[str, str, str]] = {}
    for item_id, wf_icon, disk_path, fallback_url in icon_tasks:
        dedup_icon_tasks.setdefault(disk_path, (item_id, wf_icon, fallback_url))

    downloaded_count = 0
    failed_foundry_icons: set[Path] = set()
    if dedup_icon_tasks and args.offline:
        for disk_path, (item_id, wf_icon, _fallback_url) in dedup_icon_tasks.items():
            if item_id in foundry_candidates and item_id not in selected_ids:
                failed_foundry_icons.add(disk_path)
            else:
                raise FileNotFoundError(f"Missing artwork in offline mode for {item_id}: {disk_path}")
    elif dedup_icon_tasks:
        with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
            futures = {
                pool.submit(fetch_icon_to_disk, wf_icon, disk_path, fallback_url): (disk_path, item_id, wf_icon)
                for disk_path, (item_id, wf_icon, fallback_url) in dedup_icon_tasks.items()
            }
            for fut in as_completed(futures):
                disk_path, item_id, wf_icon = futures[fut]
                try:
                    fut.result()
                    downloaded_count += 1
                except Exception as exc:
                    if item_id in foundry_candidates and item_id not in selected_ids:
                        failed_foundry_icons.add(disk_path)
                        print(f"WARN skipped foundry icon {item_id} ({wf_icon}): {exc}")
                    else:
                        raise

    bounty_drops = build_bounty_drops(PUBLIC_DIR / "bounty-catalog.json")
    fish_drops = build_fish_dissection_drops(exp_res, dict_en)

    descriptions: dict[str, str] = {
        k: v for k, v in (existing_ri.get("descriptions") or {}).items()
        if k not in EXCLUDE_EXACT and not any(k.startswith(p) for p in EXCLUDE_PREFIXES)
    }
    descriptions_zh: dict[str, str] = {
        k: v for k, v in (existing_ri.get("descriptionsZh") or {}).items()
        if k not in EXCLUDE_EXACT
    }
    drop_sources: dict[str, list[dict]] = {}

    for k, rows in (existing_ri.get("dropSources") or {}).items():
        if k in EXCLUDE_EXACT or not isinstance(rows, list):
            continue
        cleaned = dedupe_drops(rows)
        if cleaned:
            drop_sources[k] = cleaned

    items_out: list[dict] = []
    for item_id in ids:
        er = export_lookup[item_id]
        prev_cat = cat_by_id.get(item_id) or {}
        prev_ri = old_ri_by_id.get(item_id) or {}
        prev_det = item_details.get(item_id) or prev_ri.get("detail") or {}
        prev_det_zh = item_details_zh.get(item_id) or {}

        en_raw = clean_label(dict_en.get(er.get("name", ""), ""))
        zh_name = clean_label(dict_zh.get(er.get("name", ""), ""))
        en_name = normalize_en_name(item_id, en_raw, prev_cat.get("name") or prev_ri.get("name"))

        fb_en, fb_zh = FALLBACK_DESCRIPTIONS.get(item_id, ("", ""))
        desc_en = clean_description(dict_en.get(er.get("description", ""), "")) or clean_description(prev_det.get("description")) or fb_en
        desc_zh = clean_description(dict_zh.get(er.get("description", ""), "")) or clean_description(descriptions_zh.get(item_id) or prev_det_zh.get("description")) or fb_zh

        if desc_en:
            descriptions[item_id] = desc_en
        if desc_zh:
            descriptions_zh[item_id] = desc_zh

        base_drops = list(drop_sources.get(item_id) or []) or list(prev_det.get("drops") or [])
        merged_drops = dedupe_drops(
            base_drops
            + list(bounty_drops.get(item_id) or [])
            + list(fish_drops.get(item_id) or [])
        )
        if not merged_drops:
            merged_drops = fallback_acquisition_drops(item_id, er)
        drop_sources[item_id] = merged_drops

        rel_img, img_url = resolved_images[item_id]
        disk_check = PUBLIC_DIR / rel_img.lstrip("/")
        if not disk_check.is_file() or disk_check.stat().st_size == 0:
            raise RuntimeError(f"Missing artwork on disk for {item_id}: {rel_img}")

        category = "component" if item_id in goal_set else "resource"
        wiki = str(prev_det.get("wiki") or "").strip()

        items_out.append({
            "id": item_id,
            "name": en_name,
            "zh": zh_name,
            "category": category,
            "image": rel_img,
            "imageUrl": img_url,
            "detail": {
                "description": desc_en,
                "wiki": wiki,
                "stats": {},
                "components": [],
                "drops": [],
            },
        })

    for item_id in extra_graph_item_ids:
        prev = old_ri_by_id[item_id]
        entry = dict(prev)
        if item_id in resolved_images:
            entry["image"], entry["imageUrl"] = resolved_images[item_id]
        items_out.append(entry)

    foundry_items_out: dict[str, dict[str, str]] = {}
    for item_id in sorted(foundry_candidates):
        meta = foundry_candidates[item_id]
        entry: dict[str, str] = {}
        if meta["en"]:
            entry["en"] = meta["en"]
        if meta["zh"]:
            entry["zh"] = meta["zh"]
        if item_id in resolved_images:
            rel_img, img_url = resolved_images[item_id]
            disk_path = PUBLIC_DIR / rel_img.lstrip("/")
            if disk_path not in failed_foundry_icons and disk_path.is_file() and disk_path.stat().st_size > 0:
                entry["image"] = rel_img
                if img_url:
                    entry["imageUrl"] = img_url
        if entry:
            foundry_items_out[item_id] = entry

    payload = {
        "schemaVersion": 1,
        "sourceSha256": source_sha,
        "languageSourceSha256": lang_sha,
        "ids": ids,
        "resourceIds": resource_ids,
        "blueprintIds": blueprint_ids,
        "goalIds": goal_ids,
        "items": items_out,
        "recipes": recipes,
        "pendingRecipeOutputs": pending_outputs,
        "foundryItems": foundry_items_out,
        "descriptions": descriptions,
        "descriptionsZh": descriptions_zh,
        "dropSources": drop_sources,
    }

    serialized = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    tmp_out = OUTPUT_PATH.with_suffix(".json.tmp")
    tmp_out.write_text(serialized, encoding="utf-8")
    os.replace(tmp_out, OUTPUT_PATH)

    print(
        f"Wrote {OUTPUT_PATH.relative_to(ROOT).as_posix()}: "
        f"{len(ids)} ids, {len(items_out)} items, {len(recipes)} recipes, "
        f"{len(pending_outputs)} pendingRecipeOutputs, {len(foundry_items_out)} foundryItems, "
        f"{downloaded_count} icons downloaded ({len(serialized):,} bytes)"
    )


if __name__ == "__main__":
    main()
