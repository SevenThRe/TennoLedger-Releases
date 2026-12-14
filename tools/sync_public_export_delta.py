"""Merge missing official Warframe PublicExport entries and artwork into desktop/public/*.json.

Reads index_en.txt.lzma / index_zh.txt.lzma from origin.warframe.com/PublicExport/,
fetches active manifests from content.warframe.com/PublicExport/Manifest/,
downloads missing item & resource PNG artwork from content.warframe.com/PublicExport/,
syncs WFM v2 Prime sets and AlecaFrame seed prices, and updates every derived index
in desktop/public/ idempotently.
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
import io
import json
import lzma
import os
import re
import time
import urllib.request
from pathlib import Path

try:
    from PIL import Image
except ImportError:
    Image = None

ORIGIN_PUBLIC_EXPORT = "https://origin.warframe.com/PublicExport/"
MANIFEST_PUBLIC_EXPORT = "https://content.warframe.com/PublicExport/Manifest/"
CDN_PUBLIC_EXPORT = "https://content.warframe.com/PublicExport"
WFM_V2_SET_URL = "https://api.warframe.market/v2/item/{slug}/set"
WFM_ASSET_BASE = "https://warframe.market/static/assets/"
ALECAFRAME_PRICES_URL = "https://api.alecaframe.com/prices/priceData"
USER_AGENT = "TennoLedger public-export-sync"

ROOT = Path(__file__).resolve().parents[1]
PUBLIC_DIR = ROOT / "desktop" / "public"
ARTWORK_DIR = PUBLIC_DIR / "reference" / "artwork"
MARKET_CATALOG_FIXTURE = ROOT / "desktop" / "tests" / "fixtures" / "market-catalog.json"

GENERIC_BLUEPRINT_ARTWORK = "/reference/artwork/7103cbbb3146baadbd3ca506.png"
GENERIC_PRIME_PART_ARTWORK = {
    "Helmet": "/reference/artwork/75e3d9767c5eb6c759d61898.png",
    "Chassis": "/reference/artwork/4f65d78cf25c5553c3ac1b26.png",
    "Systems": "/reference/artwork/a791e7b6e6f7c7c6354e72da.png",
    "Handle": "/reference/artwork/a475824332b5cd17c3789c9d.png",
    "Blade": "/reference/artwork/e5a747144e19ab6991eedb1a.png",
    "Barrel": "/reference/artwork/e5a747144e19ab6991eedb1a.png",
    "Receiver": "/reference/artwork/f22b1b84cffd1b090080fdc3.png",
    "Stock": "/reference/artwork/f22b1b84cffd1b090080fdc3.png",
}

TAG_RE = re.compile(r"<[^>]+>")
WS_RE = re.compile(r"\s+")
SPACE_RE = re.compile(r"[ \t]+")
BLANK_LINES_RE = re.compile(r"\n{3,}")
DUP_PREFIX_RE = re.compile(r"^(\S+(?:\s+Prime)?)\s+\1(?=\s)")

SMALL_WORDS = frozenset({"of", "the", "and", "in", "for", "to", "a", "an", "on"})
UPPER_ACRONYMS = frozenset({"II", "III", "IV", "V", "VI", "CD", "ALU", "DNA"})

# Non-equipment Deimos conservation & quest amp placeholders that must never appear in catalog/mastery.
CLEANUP_NON_EQUIPMENT_PREFIXES = (
    "/Lotus/Types/Items/Deimos/WoundedInfested",
    "/Lotus/Weapons/Sentients/OperatorAmplifiers/SentTrainingAmplifier/SentAmpTrainingChassis",
    "/Lotus/Weapons/Sentients/OperatorAmplifiers/SentTrainingAmplifier/SentAmpTrainingGrip",
    "/Lotus/Weapons/Sentients/OperatorAmplifiers/SentTrainingAmplifier/OperatorTrainingAmpWeapon",
)

# Validated U45 collectible resources to add to catalog.json and resource-index.json.
U45_RESOURCE_PREFIXES = (
    "/Lotus/Types/Gameplay/TauFornax/Resources/",
    "/Lotus/Types/Gameplay/TauHighMoon/Pickups/",
    "/Lotus/Types/Gameplay/TauPerita/Resources/",
)
U45_RESOURCE_EXACT = frozenset({
    "/Lotus/Types/Gameplay/Events/RoadToTauEvent/RoadToTauEventResource",
    "/Lotus/Types/Gameplay/Zariman/Resources/EntropicKuvaItem",
    "/Lotus/Types/Items/MiscItems/RivenSplicer",
})
U45_RESOURCE_EXCLUDE = frozenset({
    "/Lotus/Types/Gameplay/TauFornax/Resources/TauFornaxDogTagBase",
    "/Lotus/Types/Gameplay/TauHighMoon/Pickups/HMSyndicateMedallionBase",
    "/Lotus/Types/JadeShadowsPart2Mission/Gameplay/Resources/HunhowTrinketMiscItem",
    "/Lotus/Types/TauFornax/Quest/OneMillionChipsItem",
})

U45_BUILD_EQUIPMENT_IDS = (
    "/Lotus/Powersuits/Brysko/Brysko",
    "/Lotus/Powersuits/PaxDuviricus/KullervoPrime",
    "/Lotus/Weapons/Tenno/LongGuns/PrimeRauta/PrimeRauta",
    "/Lotus/Weapons/Tenno/Melee/Swords/PrimeVitrica/PrimeVitrica",
    "/Lotus/Weapons/Sentients/SentBryskoShotgun/SentBryskoShotgunPlayer",
    "/Lotus/Weapons/Sentients/SentEntBryskoFists/SentEntBryskoFistWeaponPlayer",
    "/Lotus/Weapons/Sentients/SentEntTonfa/SentEntTonfaWeapon",
)

U45_PRIME_SET_SLUGS = (
    "kullervo_prime_set",
    "rauta_prime_set",
    "vitrica_prime_set",
)

POLARITY_MAP = {
    "AP_ATTACK": "madurai",
    "AP_DEFENSE": "vazarin",
    "AP_TACTIC": "naramon",
    "AP_POWER": "zenurik",
    "AP_PRECEPT": "penjaga",
    "AP_WARD": "unairu",
    "AP_UMBRA": "umbra",
    "AP_UNIVERSAL": "universal",
    "AP_ANY": "aura",
}

RARITY_MAP = {
    "COMMON": "Common",
    "UNCOMMON": "Uncommon",
    "RARE": "Rare",
    "LEGENDARY": "Legendary",
}

RARITY_MULTIPLIER = {
    "Common": 1,
    "Uncommon": 2,
    "Rare": 3,
    "Legendary": 4,
}

REFINEMENT_BY_SUFFIX = {
    "Bronze": ("Intact", {"COMMON": 25.33, "UNCOMMON": 11.0, "RARE": 2.0}),
    "Silver": ("Exceptional", {"COMMON": 23.33, "UNCOMMON": 13.0, "RARE": 4.0}),
    "Gold": ("Flawless", {"COMMON": 20.0, "UNCOMMON": 17.0, "RARE": 6.0}),
    "Platinum": ("Radiant", {"COMMON": 16.67, "UNCOMMON": 20.0, "RARE": 10.0}),
}

DUCAT_BY_RARITY = {
    "COMMON": 15,
    "UNCOMMON": 45,
    "RARE": 100,
}

ARCANE_CATEGORY_BY_PATH = (
    ("/OperatorArmour/", "Operator Arcane"),
    ("/OperatorAmplifier/", "Amp Arcane"),
    ("/ModularMelee/", "Zaw Arcane"),
    ("/ModularPistol/", "Kitgun Arcane"),
    ("/Primary/", "Primary Arcane"),
    ("/Secondary/", "Secondary Arcane"),
    ("/Melee/", "Melee Arcane"),
    ("/Bow/", "Bow Arcane"),
    ("/Shotgun/", "Shotgun Arcane"),
)


def fetch_bytes(url: str, timeout: int = 45, accept_json: bool = False) -> bytes:
    last_err: Exception | None = None
    headers = {"User-Agent": USER_AGENT, "Accept-Encoding": "gzip"}
    if accept_json:
        headers["Language"] = "en"
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read()
                if resp.headers.get("Content-Encoding") == "gzip" or raw[:2] == b"\x1f\x8b":
                    import gzip
                    raw = gzip.decompress(raw)
                return raw
        except Exception as err:
            last_err = err
            time.sleep(0.8 * (attempt + 1))
    raise RuntimeError(f"Failed to fetch {url}: {last_err}")


def fetch_index(lang: str) -> dict[str, str]:
    raw = fetch_bytes(f"{ORIGIN_PUBLIC_EXPORT}index_{lang}.txt.lzma")
    props = raw[:5]
    lc = props[0] % 9
    rem = props[0] // 9
    lp = rem % 5
    pb = rem // 5
    dict_size = int.from_bytes(props[1:5], "little")
    dec = lzma.LZMADecompressor(
        format=lzma.FORMAT_RAW,
        filters=[{"id": lzma.FILTER_LZMA1, "lc": lc, "lp": lp, "pb": pb, "dict_size": dict_size}],
    )
    text = dec.decompress(raw[13:]).decode("utf-8", errors="replace")
    out: dict[str, str] = {}
    for line in text.splitlines():
        line = line.strip()
        if "!" in line:
            out[line.split("!", 1)[0]] = line
    return out


def fetch_manifest(filename: str) -> dict:
    raw_text = fetch_bytes(MANIFEST_PUBLIC_EXPORT + filename).decode("utf-8", errors="replace")
    try:
        return json.loads(raw_text)
    except json.JSONDecodeError:
        return json.loads(raw_text.replace("\r\n", "\\n").replace("\n", "\\n"))


def clean_label(value: object) -> str:
    if not isinstance(value, str):
        return ""
    stripped = WS_RE.sub(" ", TAG_RE.sub(" ", value)).strip()
    return DUP_PREFIX_RE.sub(r"\1", stripped).strip()


def clean_description(value: object) -> str:
    if not isinstance(value, str) or not value:
        return ""
    text = TAG_RE.sub("", value).replace("\r\n", "\n").replace("\r", "\n")
    lines = [SPACE_RE.sub(" ", line).strip() for line in text.split("\n")]
    return BLANK_LINES_RE.sub("\n\n", "\n".join(lines)).strip()


def normalize_en_name(raw: str) -> str:
    cleaned = clean_label(raw)
    if not cleaned:
        return ""
    is_all_caps = len(cleaned) > 3 and cleaned.isupper()
    words = cleaned.split(" ")
    formatted: list[str] = []
    for idx, word in enumerate(words):
        lower = word.lower()
        upper = word.upper()
        if upper in UPPER_ACRONYMS:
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


def to_slug(name: str) -> str:
    slug = name.lower().replace("&", "and")
    slug = re.sub(r"[^a-z0-9]+", "_", slug)
    return slug.strip("_")


def is_valid_image_bytes(data: bytes) -> bool:
    if len(data) < 24:
        return False
    return (
        data.startswith(b"\x89PNG\r\n\x1a\n")
        or data.startswith(b"\xff\xd8\xff")
        or (data[:4] == b"RIFF" and data[8:12] == b"WEBP")
    )


def normalize_image_ext(path_or_url: str) -> str:
    base = path_or_url.split("!", 1)[0]
    ext = Path(base).suffix.lower() or ".png"
    if ext == ".jpeg":
        return ".jpg"
    if ext not in (".png", ".jpg", ".webp"):
        return ".png"
    return ext


def compact_image_bytes(data: bytes, target_ext: str) -> bytes:
    if Image is None or target_ext.lower() != ".png" or not data.startswith(b"\x89PNG\r\n\x1a\n"):
        return data
    try:
        with Image.open(io.BytesIO(data)) as img:
            w, h = img.size
            if max(w, h) > 256:
                img = img.convert("RGBA")
                img.thumbnail((256, 256), Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            img.save(buf, format="PNG", optimize=True, compress_level=9)
            out = buf.getvalue()
            if is_valid_image_bytes(out) and len(out) < len(data):
                return out
    except Exception:
        pass
    return data


def is_cleanup_non_equipment(uid: str) -> bool:
    return any(uid.startswith(prefix) for prefix in CLEANUP_NON_EQUIPMENT_PREFIXES)


def is_u45_resource_id(uid: str) -> bool:
    if uid in U45_RESOURCE_EXCLUDE:
        return False
    return uid in U45_RESOURCE_EXACT or any(uid.startswith(prefix) for prefix in U45_RESOURCE_PREFIXES)


def infer_resource_drops(uid: str, desc_en: str) -> list[dict]:
    if uid.startswith("/Lotus/Types/Gameplay/TauFornax/"):
        return [{"location": "Tau / Fornax", "chance": None}]
    if uid.startswith("/Lotus/Types/Gameplay/TauPerita/"):
        return [{"location": "Tau / Perita", "chance": None}]
    if uid.startswith("/Lotus/Types/Gameplay/TauHighMoon/"):
        return [{"location": "Tau / High Moon", "chance": None}]
    if uid == "/Lotus/Types/Gameplay/Events/RoadToTauEvent/RoadToTauEventResource":
        return [{"location": "Road to Tau Event", "chance": None}]
    if uid == "/Lotus/Types/Gameplay/Zariman/Resources/EntropicKuvaItem":
        return [{"location": "Zariman / Entropic Eximus", "chance": None}]
    if uid == "/Lotus/Types/Items/MiscItems/RivenSplicer":
        return [{"location": "Yuvan Peak / The Icebind", "chance": None}]
    for line in reversed(desc_en.splitlines()):
        stripped = line.strip()
        if stripped.startswith(("Location:", "Acquired from ", "Obtained from ", "Obtained by ")):
            return [{"location": stripped, "chance": None}]
    return [{"location": "Tau / Missions", "chance": None}]


def map_weapon_category(entry: dict) -> str | None:
    prod = entry.get("productCategory")
    uid = entry.get("uniqueName", "")
    if prod == "LongGuns":
        return "archgun" if "/Archwing/" in uid else "primary"
    if prod == "Pistols":
        return "secondary"
    if prod == "Melee":
        return "archmelee" if "/Archwing/" in uid else "melee"
    if prod == "SpaceGuns":
        return "archgun"
    if prod == "SpaceMelee":
        return "archmelee"
    if prod == "SentinelWeapons":
        return "sentinelweapon"
    return None


def map_arcane_category(uid: str, name: str) -> str:
    lower_name = name.lower()
    if lower_name.startswith("primary "):
        return "Primary Arcane"
    if lower_name.startswith("secondary "):
        return "Secondary Arcane"
    if lower_name.startswith("melee "):
        return "Melee Arcane"
    if lower_name.startswith("shotgun "):
        return "Shotgun Arcane"
    if lower_name.startswith("magus "):
        return "Operator Arcane"
    if lower_name.startswith("virtuos ") or lower_name.startswith("eternal "):
        return "Amp Arcane"
    if lower_name.startswith("exodia "):
        return "Zaw Arcane"
    if lower_name.startswith("pax "):
        return "Kitgun Arcane"
    for prefix, cat in ARCANE_CATEGORY_BY_PATH:
        if prefix in uid:
            return cat
    return "Warframe Arcane"


def map_mod_planner_category(up: dict) -> str:
    uid = up.get("uniqueName", "")
    mtype = str(up.get("type") or "").upper()
    compat = str(up.get("compatName") or "").lower()
    if "/Sets/" in uid:
        return "Mod Set Mod"
    if "/Kubrow/" in uid or "/Sentinel/" in uid or "/Companion/" in uid or "claws" in compat or "companion" in compat:
        return "Companion Mod"
    if mtype == "AURA" or compat == "aura":
        return "Aura"
    if mtype == "PARAZON" or compat == "parazon":
        return "Parazon Mod"
    if mtype == "ARCH-GUN" or compat == "archgun":
        return "Arch-Gun Mod"
    if mtype == "ARCH-MELEE" or compat == "archmelee":
        return "Arch-Melee Mod"
    if mtype == "ARCHWING":
        return "Archwing Mod"
    if mtype == "WARFRAME":
        return "Warframe Mod"
    if compat == "shotgun":
        return "Shotgun Mod"
    if mtype == "PRIMARY":
        return "Primary Mod"
    if mtype == "SECONDARY":
        return "Secondary Mod"
    if mtype == "MELEE":
        return "Melee Mod"
    return "Warframe Mod"


def generic_fallback_image(uid: str) -> str | None:
    if not uid.startswith("/Lotus/Types/Recipes/"):
        return None
    if uid.endswith("Blueprint"):
        if "Helmet" in uid:
            return GENERIC_PRIME_PART_ARTWORK["Helmet"]
        if "Chassis" in uid:
            return GENERIC_PRIME_PART_ARTWORK["Chassis"]
        if "Systems" in uid:
            return GENERIC_PRIME_PART_ARTWORK["Systems"]
        return GENERIC_BLUEPRINT_ARTWORK
    for suffix, rel_path in GENERIC_PRIME_PART_ARTWORK.items():
        if suffix in uid:
            return rel_path
    return GENERIC_BLUEPRINT_ARTWORK


def read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, data: dict, compact: bool = False) -> None:
    if compact:
        text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    else:
        text = json.dumps(data, ensure_ascii=False, indent=2)
    tmp_path = path.with_suffix(".json.tmp")
    tmp_path.write_text(text, encoding="utf-8")
    os.replace(tmp_path, path)


def download_artwork(url: str, dest: Path) -> None:
    raw = fetch_bytes(url, timeout=45)
    if not is_valid_image_bytes(raw):
        raise ValueError(f"Invalid image header for {url}: {raw[:12]!r}")
    compact = compact_image_bytes(raw, dest.suffix)
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".tmp")
    tmp.write_bytes(compact)
    os.replace(tmp, dest)


def sync_all() -> dict:
    idx_en = fetch_index("en")
    idx_zh = fetch_index("zh")

    wf_en = fetch_manifest(idx_en["ExportWarframes_en.json"]).get("ExportWarframes", [])
    wf_zh = {r["uniqueName"]: r for r in fetch_manifest(idx_zh["ExportWarframes_zh.json"]).get("ExportWarframes", []) if isinstance(r, dict)}
    wp_en = fetch_manifest(idx_en["ExportWeapons_en.json"]).get("ExportWeapons", [])
    wp_zh = {r["uniqueName"]: r for r in fetch_manifest(idx_zh["ExportWeapons_zh.json"]).get("ExportWeapons", []) if isinstance(r, dict)}
    sn_en = fetch_manifest(idx_en["ExportSentinels_en.json"]).get("ExportSentinels", [])
    sn_zh = {r["uniqueName"]: r for r in fetch_manifest(idx_zh["ExportSentinels_zh.json"]).get("ExportSentinels", []) if isinstance(r, dict)}
    ra_en = fetch_manifest(idx_en["ExportRelicArcane_en.json"]).get("ExportRelicArcane", [])
    ra_zh = {r["uniqueName"]: r for r in fetch_manifest(idx_zh["ExportRelicArcane_zh.json"]).get("ExportRelicArcane", []) if isinstance(r, dict)}
    up_en = fetch_manifest(idx_en["ExportUpgrades_en.json"]).get("ExportUpgrades", [])
    up_zh = {r["uniqueName"]: r for r in fetch_manifest(idx_zh["ExportUpgrades_zh.json"]).get("ExportUpgrades", []) if isinstance(r, dict)}
    rec_en = fetch_manifest(idx_en["ExportRecipes_en.json"]).get("ExportRecipes", [])
    res_en = {r["uniqueName"]: r for r in fetch_manifest(idx_en["ExportResources_en.json"]).get("ExportResources", []) if isinstance(r, dict)}
    res_zh = {r["uniqueName"]: r for r in fetch_manifest(idx_zh["ExportResources_zh.json"]).get("ExportResources", []) if isinstance(r, dict)}
    manifest_rows = fetch_manifest(idx_en["ExportManifest.json"]).get("Manifest", [])

    tex_by_id = {
        r["uniqueName"]: f"{CDN_PUBLIC_EXPORT}{r['textureLocation']}"
        for r in manifest_rows
        if isinstance(r, dict) and isinstance(r.get("uniqueName"), str) and isinstance(r.get("textureLocation"), str)
    }

    wf_en_by_id = {r["uniqueName"]: r for r in wf_en if isinstance(r, dict) and r.get("uniqueName")}
    wp_en_by_id = {r["uniqueName"]: r for r in wp_en if isinstance(r, dict) and r.get("uniqueName")}
    sn_en_by_id = {r["uniqueName"]: r for r in sn_en if isinstance(r, dict) and r.get("uniqueName")}
    up_en_by_id = {r["uniqueName"]: r for r in up_en if isinstance(r, dict) and r.get("uniqueName")}
    ra_en_by_id = {r["uniqueName"]: r for r in ra_en if isinstance(r, dict) and r.get("uniqueName")}

    recipe_by_result: dict[str, dict] = {}
    for r in rec_en:
        res_id = r.get("resultType")
        if isinstance(res_id, str) and res_id.startswith("/Lotus/") and res_id not in recipe_by_result:
            recipe_by_result[res_id] = r

    # 1. Clean up and sync catalog.json
    cat_doc = read_json(PUBLIC_DIR / "catalog.json")
    raw_items: list[dict] = cat_doc["items"]
    cat_items: list[dict] = [it for it in raw_items if not is_cleanup_non_equipment(it["id"])]
    removed_leaked = len(raw_items) - len(cat_items)
    cat_doc["items"] = cat_items

    # Trim any previously added trailing spaces on names/zh
    for it in cat_items:
        if isinstance(it.get("name"), str) and it["name"] != it["name"].strip():
            it["name"] = normalize_en_name(it["name"])
        if isinstance(it.get("zh"), str) and it["zh"] != it["zh"].strip():
            it["zh"] = clean_label(it["zh"])

    cat_by_id: dict[str, dict] = {it["id"]: it for it in cat_items}
    cat_ids = set(cat_by_id)
    added_catalog = 0
    newly_added_catalog_items: list[dict] = []
    new_world_rewards: dict[str, dict[str, str]] = {}

    def register_item(item: dict) -> None:
        nonlocal added_catalog
        uid = item["id"]
        if uid in cat_ids:
            return
        cat_ids.add(uid)
        cat_items.append(item)
        cat_by_id[uid] = item
        newly_added_catalog_items.append(item)
        added_catalog += 1
        new_world_rewards[uid] = {"en": item["name"], "zh": item["zh"] or item["name"]}

    needed_subitems: set[str] = set()

    def attach_recipe(uid: str, item_obj: dict) -> None:
        rec = recipe_by_result.get(uid)
        if not rec:
            return
        bp_id = rec.get("uniqueName")
        parts: list[dict] = []
        if isinstance(bp_id, str) and bp_id.startswith("/Lotus/"):
            parts.append({"itemId": bp_id, "quantity": 1, "reusable": False})
            needed_subitems.add(bp_id)
        for ing in rec.get("ingredients", []):
            iid = ing.get("ItemType")
            if isinstance(iid, str) and iid.startswith("/Lotus/"):
                qty = int(ing.get("ItemCount") or 1)
                parts.append({"itemId": iid, "quantity": qty, "reusable": False})
                needed_subitems.add(iid)
        item_obj["displayParts"] = [{"itemId": p["itemId"], "quantity": p["quantity"]} for p in parts]
        item_obj["recipe"] = {
            "output": int(rec.get("num") or 1),
            "credits": int(rec.get("buildPrice") or 0),
            "seconds": int(rec.get("buildTime") or 0),
            "parts": parts,
        }

    # Ensure starter Mote Prism and its blueprint stay registered as amp / component
    mote_id = "/Lotus/Weapons/Sentients/OperatorAmplifiers/SentTrainingAmplifier/SentAmpTrainingBarrel"
    mote_bp_id = "/Lotus/Weapons/Sentients/OperatorAmplifiers/SentTrainingAmplifier/OperatorTrainingAmpBlueprint"
    ri_pre = read_json(PUBLIC_DIR / "resource-index.json")
    if mote_bp_id not in cat_ids:
        register_item({
            "id": mote_bp_id,
            "name": "Mote Prism Blueprint",
            "zh": "微尘棱镜 蓝图",
            "category": "component",
            "prime": False,
            "masteryReq": 0,
            "maxRank": 0,
            "xpPerRank": 0,
            "vaulted": None,
            "image": GENERIC_BLUEPRINT_ARTWORK,
            "imageUrl": "https://cdn.alecaframe.com/warframeData/custom/imgRemote/Blueprint.png",
        })
    if mote_id not in cat_ids:
        mote_recipe = (ri_pre.get("recipes") or {}).get(mote_id) or {
            "output": 1,
            "credits": 1000,
            "seconds": 600,
            "parts": [{"itemId": mote_bp_id, "quantity": 1, "reusable": False}],
        }
        mote_parts = mote_recipe.get("parts") or []
        mote_obj: dict = {
            "id": mote_id,
            "name": "Mote Prism",
            "zh": "微尘棱镜",
            "category": "amp",
            "prime": False,
            "masteryReq": 0,
            "maxRank": 30,
            "xpPerRank": 100,
            "vaulted": None,
            "recipe": {
                "output": int(mote_recipe.get("output") or 1),
                "credits": int(mote_recipe.get("credits") or 1000),
                "seconds": int(mote_recipe.get("seconds") or 600),
                "parts": mote_parts,
            },
            "displayParts": [{"itemId": p["itemId"], "quantity": p["quantity"]} for p in mote_parts],
        }
        if mote_id in tex_by_id:
            mote_obj["imageUrl"] = tex_by_id[mote_id]
        register_item(mote_obj)

    # Warframes
    for w in wf_en:
        uid = w.get("uniqueName", "")
        if not uid.startswith("/Lotus/") or uid in cat_ids or w.get("productCategory") != "Suits":
            continue
        name = normalize_en_name(w.get("name") or "")
        if not name:
            continue
        zh = clean_label(wf_zh.get(uid, {}).get("name")) or name
        is_prime = "Prime" in name
        obj: dict = {
            "id": uid,
            "name": name,
            "zh": zh,
            "category": "warframe",
            "prime": is_prime,
            "masteryReq": int(w.get("masteryReq") or 0),
            "maxRank": 30,
            "xpPerRank": 200,
            "vaulted": False if is_prime else None,
        }
        if uid in tex_by_id:
            obj["imageUrl"] = tex_by_id[uid]
        attach_recipe(uid, obj)
        register_item(obj)

    # Weapons (exclude Deimos conservation creatures & training amp placeholders)
    for w in wp_en:
        uid = w.get("uniqueName", "")
        if not uid.startswith("/Lotus/") or uid in cat_ids or is_cleanup_non_equipment(uid):
            continue
        if w.get("codexSecret") is True and uid not in recipe_by_result:
            continue
        category = map_weapon_category(w)
        if not category:
            continue
        if uid.endswith("TnDoppelgangerGrimoire"):
            continue
        name = normalize_en_name(w.get("name") or "")
        if not name:
            continue
        zh = clean_label(wp_zh.get(uid, {}).get("name")) or name
        is_prime = "Prime" in name
        obj = {
            "id": uid,
            "name": name,
            "zh": zh,
            "category": category,
            "prime": is_prime,
            "masteryReq": int(w.get("masteryReq") or 0),
            "maxRank": int(w.get("maxLevelCap") or 30),
            "xpPerRank": 100,
            "vaulted": False if is_prime else None,
        }
        if uid in tex_by_id:
            obj["imageUrl"] = tex_by_id[uid]
        attach_recipe(uid, obj)
        register_item(obj)

    # Sentinels / Pets (e.g. Laika)
    for s in sn_en:
        uid = s.get("uniqueName", "")
        if not uid.startswith("/Lotus/") or uid in cat_ids:
            continue
        if uid != "/Lotus/Powersuits/Brysko/Hound/BryskoHoundSuit" and s.get("productCategory") != "Sentinels":
            continue
        name = normalize_en_name(s.get("name") or "")
        if not name:
            continue
        zh = clean_label(sn_zh.get(uid, {}).get("name")) or name
        is_prime = "Prime" in name
        cat_name = "pet" if "Hound" in uid else "sentinel"
        obj = {
            "id": uid,
            "name": name,
            "zh": zh,
            "category": cat_name,
            "prime": is_prime,
            "masteryReq": int(s.get("masteryReq") or 0),
            "maxRank": 30,
            "xpPerRank": 200,
            "vaulted": False if is_prime else None,
        }
        if uid in tex_by_id:
            obj["imageUrl"] = tex_by_id[uid]
        attach_recipe(uid, obj)
        register_item(obj)

    # Components / Blueprints / U45 Resources
    for eq_id in U45_BUILD_EQUIPMENT_IDS:
        eq = cat_by_id.get(eq_id)
        if eq and not eq.get("recipe") and eq_id in recipe_by_result:
            attach_recipe(eq_id, eq)
        for part in (cat_by_id.get(eq_id, {}).get("recipe", {}) or {}).get("parts", []):
            needed_subitems.add(part["itemId"])

    for uid, r in res_en.items():
        if is_u45_resource_id(uid) or (
            any(p in uid for p in ("KullervoPrime", "Brysko", "VitricaPrime", "RautaPrime", "SentEntTonfa", "SentEntBrysko", "SentBryskoShotgun"))
            and ("/Resources/" in uid or "/WeaponParts/" in uid or "/WarframeRecipes/" in uid)
        ):
            needed_subitems.add(uid)

    for sub_id in list(needed_subitems):
        rec = recipe_by_result.get(sub_id)
        if rec:
            if isinstance(rec.get("uniqueName"), str):
                needed_subitems.add(rec["uniqueName"])
            for ing in rec.get("ingredients", []):
                if isinstance(ing.get("ItemType"), str):
                    needed_subitems.add(ing["ItemType"])

    for sub_id in sorted(needed_subitems):
        if sub_id in cat_ids or not sub_id.startswith("/Lotus/") or sub_id in U45_RESOURCE_EXCLUDE:
            continue
        if sub_id in res_en:
            r = res_en[sub_id]
            name = normalize_en_name(r.get("name") or "")
            if not name:
                continue
            zh = clean_label(res_zh.get(sub_id, {}).get("name")) or name
            is_res = is_u45_resource_id(sub_id) or "/Resources/" in sub_id or "/MiscItems/" in sub_id or "/Pickups/" in sub_id
            obj = {
                "id": sub_id,
                "name": name,
                "zh": zh,
                "category": "resource" if is_res else "component",
                "prime": "Prime" in name,
                "masteryReq": 0,
                "maxRank": 0,
                "xpPerRank": 0,
                "vaulted": None,
            }
            if sub_id in tex_by_id:
                obj["imageUrl"] = tex_by_id[sub_id]
            if sub_id in recipe_by_result:
                attach_recipe(sub_id, obj)
            register_item(obj)
        elif sub_id.endswith("Blueprint"):
            res_target = None
            for r in rec_en:
                if r.get("uniqueName") == sub_id:
                    res_target = r.get("resultType")
                    break
            target_en = ""
            target_zh = ""
            if res_target in res_en:
                target_en = normalize_en_name(res_en[res_target].get("name") or "")
                target_zh = clean_label(res_zh.get(res_target, {}).get("name"))
            else:
                for row in [*wf_en, *wp_en]:
                    if row.get("uniqueName") == res_target:
                        target_en = normalize_en_name(row.get("name") or "")
                        break
                if res_target in wf_zh:
                    target_zh = clean_label(wf_zh[res_target].get("name"))
                elif res_target in wp_zh:
                    target_zh = clean_label(wp_zh[res_target].get("name"))
            name = f"{target_en} Blueprint".strip() if target_en else "Blueprint"
            zh = f"{target_zh} 蓝图".strip() if target_zh else "蓝图"
            obj = {
                "id": sub_id,
                "name": name,
                "zh": zh,
                "category": "component",
                "prime": "Prime" in name,
                "masteryReq": 0,
                "maxRank": 0,
                "xpPerRank": 0,
                "vaulted": None,
            }
            if sub_id in tex_by_id:
                obj["imageUrl"] = tex_by_id[sub_id]
            register_item(obj)

    # Mods
    for u in up_en:
        uid = u.get("uniqueName", "")
        if not uid.startswith("/Lotus/") or uid in cat_ids:
            continue
        name = normalize_en_name(u.get("name") or "")
        if not name:
            continue
        zh = clean_label(up_zh.get(uid, {}).get("name")) or name
        level_stats = []
        for st in u.get("levelStats", []) or []:
            if isinstance(st, dict):
                cleaned = [clean_label(s) for s in st.get("stats", []) if clean_label(s)]
                level_stats.append({"stats": cleaned})
        mod_obj = {
            "rarity": RARITY_MAP.get(str(u.get("rarity", "")), "Common"),
            "polarity": POLARITY_MAP.get(str(u.get("polarity", "")), "universal"),
            "baseDrain": int(u.get("baseDrain") or 0),
            "fusionLimit": int(u.get("fusionLimit") or 0),
            "compatName": clean_label(u.get("compatName") or u.get("type") or ""),
            "levelStats": level_stats,
        }
        obj = {
            "id": uid,
            "name": name,
            "zh": zh,
            "category": "mod",
            "prime": "Primed " in name,
            "masteryReq": 0,
            "maxRank": 0,
            "xpPerRank": 0,
            "vaulted": None,
            "mod": mod_obj,
        }
        if uid in tex_by_id:
            obj["imageUrl"] = tex_by_id[uid]
        register_item(obj)

    # Arcanes (exclude internal Steadfast ability listeners)
    for r in ra_en:
        uid = r.get("uniqueName", "")
        if not uid.startswith("/Lotus/") or "/Projections/" in uid or uid in cat_ids:
            continue
        if "NoCostCastChanceAbility" in uid and uid.endswith("Listener"):
            continue
        name = normalize_en_name(r.get("name") or "")
        if not name:
            continue
        zh = clean_label(ra_zh.get(uid, {}).get("name")) or name
        stats = r.get("levelStats") or []
        max_rank = max(0, len(stats) - 1) if stats else 5
        obj = {
            "id": uid,
            "name": name,
            "zh": zh,
            "category": "arcane",
            "prime": False,
            "masteryReq": 0,
            "maxRank": 0,
            "xpPerRank": 0,
            "vaulted": None,
            "arcane": {
                "maximumRank": max_rank,
                "category": map_arcane_category(uid, name),
            },
        }
        if uid in tex_by_id:
            obj["imageUrl"] = tex_by_id[uid]
        register_item(obj)

    # Download missing artwork PNGs for all catalog items
    download_jobs: dict[Path, str] = {}
    fallback_assigned = 0
    for it in cat_items:
        uid = it["id"]
        rel_img = it.get("image")
        has_assigned_path = isinstance(rel_img, str) and bool(rel_img.strip())
        if has_assigned_path:
            if not is_u45_resource_id(uid):
                continue
            disk_file = PUBLIC_DIR / rel_img.lstrip("/")
            if disk_file.is_file() and is_valid_image_bytes(disk_file.read_bytes()):
                continue

        cdn_url = tex_by_id.get(uid) or it.get("imageUrl")
        if isinstance(cdn_url, str) and cdn_url.startswith("http"):
            ext = normalize_image_ext(cdn_url)
            stem = hashlib.sha256(cdn_url.encode("utf-8")).hexdigest()[:24]
            rel_img = f"/reference/artwork/{stem}{ext}"
            dest = PUBLIC_DIR / rel_img.lstrip("/")
            it["image"] = rel_img
            it["imageUrl"] = cdn_url
            if not (dest.is_file() and is_valid_image_bytes(dest.read_bytes())):
                download_jobs.setdefault(dest, cdn_url)
        else:
            fb = generic_fallback_image(uid)
            if fb and (PUBLIC_DIR / fb.lstrip("/")).is_file():
                it["image"] = fb
                fallback_assigned += 1

    downloaded_art = 0
    if download_jobs:
        with ThreadPoolExecutor(max_workers=8) as pool:
            futs = {pool.submit(download_artwork, url, dest): (dest, url) for dest, url in download_jobs.items()}
            for fut in as_completed(futs):
                dest, url = futs[fut]
                fut.result()
                downloaded_art += 1

    write_json(PUBLIC_DIR / "catalog.json", cat_doc, compact=True)

    # 2. Sync relic-catalog.json
    relic_doc = read_json(PUBLIC_DIR / "relic-catalog.json")
    relic_items: list[dict] = relic_doc["items"]
    existing_relic_ids = {r["id"] for r in relic_items}
    existing_reward_meta: dict[str, dict] = {}
    for rel in relic_items:
        for rw in rel.get("rewards", []):
            if isinstance(rw, dict) and rw.get("id") and rw["id"] not in existing_reward_meta:
                existing_reward_meta[rw["id"]] = rw

    added_relics = 0
    for r in ra_en:
        uid = r.get("uniqueName", "")
        if "/Projections/" not in uid or uid in existing_relic_ids:
            continue
        raw_name = normalize_en_name(r.get("name") or "")
        if not raw_name:
            continue
        base = re.sub(r"\s+Relic$", "", raw_name).strip()
        era = base.split()[0] if base.split() else "Lith"
        suffix = next((s for s in REFINEMENT_BY_SUFFIX if uid.endswith(s)), None)
        if suffix:
            refinement, chances = REFINEMENT_BY_SUFFIX[suffix]
        else:
            refinement, chances = ("Intact", {"COMMON": 25.33, "UNCOMMON": 11.0, "RARE": 2.0})
        is_eterna = uid == "/Lotus/Types/Game/Projections/T5VoidProjectionImmortalOmniA"
        rewards_out = []
        raw_rewards = r.get("relicRewards") or []
        for rw in raw_rewards:
            rw_id = rw.get("rewardName", "")
            if rw_id.startswith("/Lotus/StoreItems/"):
                rw_id = "/Lotus/" + rw_id[len("/Lotus/StoreItems/"):]
            rarity = str(rw.get("rarity", "COMMON")).upper()
            chance = round(100.0 / len(raw_rewards), 2) if (is_eterna and raw_rewards) else chances.get(rarity, 11.0)
            known_rw = existing_reward_meta.get(rw_id)
            if known_rw:
                rw_name = known_rw["name"]
                ducats = known_rw.get("ducats")
                rw_slug = known_rw.get("marketSlug")
            else:
                c_item = cat_by_id.get(rw_id)
                if c_item:
                    rw_name = c_item["name"]
                elif rw_id in res_en:
                    rw_name = normalize_en_name(res_en[rw_id].get("name") or "") or rw_id.rsplit("/", 1)[-1]
                else:
                    rw_name = rw_id.rsplit("/", 1)[-1]
                if "FormaBlueprint" in rw_id:
                    ducats = 0
                elif era == "Requiem" or "/Upgrades/Mods/" in rw_id:
                    ducats = None
                else:
                    ducats = DUCAT_BY_RARITY.get(rarity, 15)
                rw_slug = to_slug(rw_name) if rw_name else None
            rewards_out.append({
                "id": rw_id,
                "name": rw_name,
                "chance": chance,
                "ducats": ducats,
                "marketSlug": rw_slug,
            })
        relic_items.append({
            "id": uid,
            "name": f"{base} {refinement}",
            "base": base,
            "era": era,
            "refinement": refinement,
            "vaulted": False,
            "marketSlug": to_slug(f"{base} Relic"),
            "drops": [],
            "rewards": rewards_out,
        })
        existing_relic_ids.add(uid)
        added_relics += 1

    write_json(PUBLIC_DIR / "relic-catalog.json", relic_doc, compact=True)

    # 3. Sync mastery-account-sources.json (and purge leaked non-equipment keys)
    mas_doc = read_json(PUBLIC_DIR / "mastery-account-sources.json")
    equip_map: dict[str, dict] = mas_doc.setdefault("equipment", {})
    for k in list(equip_map):
        if is_cleanup_non_equipment(k):
            del equip_map[k]
    known_nodes: list[str] = mas_doc.setdefault("knownNodes", [])
    known_node_set = set(known_nodes)
    added_mastery_equip = 0
    for item in newly_added_catalog_items:
        if item.get("xpPerRank", 0) > 0 and item.get("maxRank", 0) > 0 and item["id"] not in equip_map:
            equip_map[item["id"]] = {"xpPerRank": item["xpPerRank"], "maxRank": item["maxRank"]}
            added_mastery_equip += 1
    wn_doc = read_json(PUBLIC_DIR / "world-nodes.json")
    added_known_nodes = 0
    for nid in sorted(wn_doc.get("nodes", {})):
        if nid.startswith("TauNode") and nid not in known_node_set:
            known_nodes.append(nid)
            known_node_set.add(nid)
            added_known_nodes += 1
    write_json(PUBLIC_DIR / "mastery-account-sources.json", mas_doc, compact=True)

    # 4. Sync riven-catalog.json
    rc_doc = read_json(PUBLIC_DIR / "riven-catalog.json")
    rc_weapons: list[dict] = rc_doc["weapons"]
    rc_ids = {w.get("id") for w in rc_weapons if w.get("id")}
    added_rivens = 0
    riven_uid_by_cat = {
        "primary": "/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare",
        "secondary": "/Lotus/Upgrades/Mods/Randomized/LotusPistolRandomModRare",
        "melee": "/Lotus/Upgrades/Mods/Randomized/PlayerMeleeWeaponRandomModRare",
        "archgun": "/Lotus/Upgrades/Mods/Randomized/LotusArchgunRandomModRare",
    }
    for w in wp_en:
        uid = w.get("uniqueName", "")
        if not uid.startswith("/Lotus/") or uid in rc_ids or uid.endswith("TnDoppelgangerGrimoire") or is_cleanup_non_equipment(uid):
            continue
        cat_name = map_weapon_category(w)
        omega = w.get("omegaAttenuation")
        if cat_name not in riven_uid_by_cat or not isinstance(omega, (int, float)):
            continue
        name = normalize_en_name(w.get("name") or "")
        if not name:
            continue
        riven_uid = (
            "/Lotus/Upgrades/Mods/Randomized/LotusShotgunRandomModRare"
            if ("Shotgun" in uid or "Rauta" in uid)
            else riven_uid_by_cat[cat_name]
        )
        rc_weapons.append({
            "omegaAtt": float(omega),
            "name": name,
            "rivenUID": riven_uid,
            "goodRolls": {"goodAttrs": [], "acceptedBadAttrs": []},
            "id": uid,
            "slug": None,
            "category": None,
        })
        rc_ids.add(uid)
        added_rivens += 1
    write_json(PUBLIC_DIR / "riven-catalog.json", rc_doc, compact=True)

    # 5. Sync syndicate-catalog.json
    syn_doc = read_json(PUBLIC_DIR / "syndicate-catalog.json")
    syn_items: list[dict] = syn_doc["items"]
    syn_tags = {s["tag"] for s in syn_items}
    standard_titles = [
        {"level": 5, "minStanding": 240000, "maxStanding": 372000},
        {"level": 4, "minStanding": 141000, "maxStanding": 240000},
        {"level": 3, "minStanding": 71000, "maxStanding": 141000},
        {"level": 2, "minStanding": 27000, "maxStanding": 71000},
        {"level": 1, "minStanding": 5000, "maxStanding": 27000},
    ]
    added_syndicates = 0
    for tag, zh_name, en_name, daily_key, img_path in [
        ("TauFornaxSyndicate", "熔城联盟", "Fornax Alliance", "DailyAffiliationTauFornax", "/syndicates/TauFornaxSyndicate.png"),
        ("HighMoonSyndicate", "斩月", "Cleaving Glaive", "DailyAffiliationHighMoon", "/reference/ui/standing.svg"),
    ]:
        if tag not in syn_tags:
            syn_items.append({
                "tag": tag,
                "zh": zh_name,
                "name": en_name,
                "image": img_path,
                "dailyKey": daily_key,
                "group": "openWorld",
                "weekly": False,
                "titles": standard_titles,
            })
            syn_tags.add(tag)
            added_syndicates += 1
        else:
            for existing in syn_items:
                if existing.get("tag") == tag and existing.get("image") == "/reference/ui/standing.svg" and img_path != "/reference/ui/standing.svg":
                    existing["image"] = img_path
    write_json(PUBLIC_DIR / "syndicate-catalog.json", syn_doc, compact=False)

    # 6. Sync world-rewards.json
    wr_doc = read_json(PUBLIC_DIR / "world-rewards.json")
    for k in list(wr_doc):
        if is_cleanup_non_equipment(k):
            del wr_doc[k]
    added_rewards = 0
    for uid, pair in new_world_rewards.items():
        if uid not in wr_doc:
            wr_doc[uid] = pair
            added_rewards += 1
    write_json(PUBLIC_DIR / "world-rewards.json", wr_doc, compact=True)

    # 7. Sync resource-index.json (resources, descriptions, dropSources, and U45 equipment/component recipes)
    ri_doc = read_json(PUBLIC_DIR / "resource-index.json")
    ri_ids: set[str] = set(ri_doc.get("ids", []))
    ri_res_ids: set[str] = set(ri_doc.get("resourceIds", []))
    ri_bp_ids: set[str] = set(ri_doc.get("blueprintIds", []))
    ri_goal_ids: set[str] = set(ri_doc.get("goalIds", []))
    ri_items_by_id: dict[str, dict] = {it["id"]: it for it in ri_doc.get("items", []) if isinstance(it, dict) and "id" in it}
    ri_recipes: dict[str, dict] = ri_doc.setdefault("recipes", {})
    ri_pending: dict[str, dict] = ri_doc.setdefault("pendingRecipeOutputs", {})
    ri_desc_en: dict[str, str] = ri_doc.setdefault("descriptions", {})
    ri_desc_zh: dict[str, str] = ri_doc.setdefault("descriptionsZh", {})
    ri_drops: dict[str, list[dict]] = ri_doc.setdefault("dropSources", {})

    added_ri_resources = 0
    for uid, r_en in sorted(res_en.items()):
        if not is_u45_resource_id(uid):
            continue
        cat_entry = cat_by_id.get(uid)
        if not cat_entry or not cat_entry.get("image"):
            continue
        desc_en = clean_description(r_en.get("description")) or f"{cat_entry['name']} recovered in Tau."
        desc_zh = clean_description(res_zh.get(uid, {}).get("description")) or desc_en
        drops = ri_drops.get(uid) or infer_resource_drops(uid, desc_en)

        if uid not in ri_ids:
            added_ri_resources += 1
        ri_ids.add(uid)
        ri_res_ids.add(uid)
        ri_desc_en[uid] = desc_en
        ri_desc_zh[uid] = desc_zh
        ri_drops[uid] = drops
        ri_items_by_id[uid] = {
            "id": uid,
            "name": cat_entry["name"],
            "zh": cat_entry["zh"],
            "category": "resource",
            "image": cat_entry["image"],
            "imageUrl": cat_entry.get("imageUrl", ""),
            "detail": {
                "description": desc_en,
                "wiki": "",
                "stats": {},
                "components": [],
                "drops": [],
            },
        }

    # Add U45 equipment + component crafting recipes to resource-index.json
    added_ri_recipes = 0
    ri_recipe_queue: list[str] = list(U45_BUILD_EQUIPMENT_IDS)
    seen_ri_targets: set[str] = set()
    while ri_recipe_queue:
        target_id = ri_recipe_queue.pop(0)
        if target_id in seen_ri_targets:
            continue
        seen_ri_targets.add(target_id)
        rec = recipe_by_result.get(target_id)
        if not rec:
            continue
        bp_id = rec.get("uniqueName")
        parts: list[dict] = []
        if isinstance(bp_id, str) and bp_id.startswith("/Lotus/"):
            ri_bp_ids.add(bp_id)
            ri_pending.setdefault(bp_id, {
                "itemId": target_id,
                "output": int(rec.get("num") or 1),
                "reusable": not bool(rec.get("consumeOnUse", True)),
            })
            parts.append({"itemId": bp_id, "quantity": 1, "reusable": False})
        for ing in rec.get("ingredients", []):
            iid = ing.get("ItemType")
            if not isinstance(iid, str) or not iid.startswith("/Lotus/"):
                continue
            parts.append({
                "itemId": iid,
                "quantity": int(ing.get("ItemCount") or 1),
                "reusable": False,
            })
            if iid in recipe_by_result:
                ri_recipe_queue.append(iid)
        if target_id not in ri_recipes:
            added_ri_recipes += 1
        ri_recipes[target_id] = {
            "output": int(rec.get("num") or 1),
            "credits": int(rec.get("buildPrice") or 0),
            "parts": parts,
        }
        ri_goal_ids.add(target_id)

    ri_doc["ids"] = sorted(ri_ids)
    ri_doc["resourceIds"] = sorted(ri_res_ids)
    ri_doc["blueprintIds"] = sorted(ri_bp_ids)
    ri_doc["goalIds"] = sorted(ri_goal_ids)
    ri_doc["items"] = [ri_items_by_id[k] for k in sorted(ri_items_by_id)]
    write_json(PUBLIC_DIR / "resource-index.json", ri_doc, compact=True)

    # 8. Sync item-details.json & item-details-zh.json
    det_doc = read_json(PUBLIC_DIR / "item-details.json")
    det_items: dict[str, dict] = det_doc.setdefault("items", {})
    det_zh_doc = read_json(PUBLIC_DIR / "item-details-zh.json")
    det_zh_items: dict[str, dict] = det_zh_doc.setdefault("items", {})
    added_details = 0
    added_details_zh = 0

    for uid, cat_it in cat_by_id.items():
        if uid in det_items and uid in det_zh_items:
            continue
        if uid in wf_en_by_id:
            we = wf_en_by_id[uid]
            wz = wf_zh.get(uid, {})
            if uid not in det_items:
                det_items[uid] = {
                    "description": clean_description(we.get("description")),
                    "wiki": "",
                    "stats": {
                        k: we[k]
                        for k in ("health", "shield", "armor", "power", "sprintSpeed")
                        if isinstance(we.get(k), (int, float))
                    },
                    "passive": clean_description(we.get("passiveDescription")),
                    "abilities": [
                        {
                            "name": clean_label(ab.get("abilityName")),
                            "description": clean_description(ab.get("description")),
                            "image": "",
                        }
                        for ab in (we.get("abilities") or [])
                        if isinstance(ab, dict) and ab.get("abilityName")
                    ],
                    "drops": [],
                    "components": [],
                }
                added_details += 1
            if uid not in det_zh_items:
                det_zh_items[uid] = {
                    "description": clean_description(wz.get("description")),
                    "passive": clean_description(wz.get("passiveDescription")),
                    "abilities": [
                        {
                            "name": clean_label(ab.get("abilityName")),
                            "description": clean_description(ab.get("description")),
                        }
                        for ab in (wz.get("abilities") or [])
                        if isinstance(ab, dict) and ab.get("abilityName")
                    ],
                }
                added_details_zh += 1
        elif uid in wp_en_by_id:
            we = wp_en_by_id[uid]
            wz = wp_zh.get(uid, {})
            if uid not in det_items:
                stat_keys = (
                    "totalDamage",
                    "criticalChance",
                    "criticalMultiplier",
                    "procChance",
                    "fireRate",
                    "magazineSize",
                    "reloadTime",
                    "multishot",
                    "masteryReq",
                    "omegaAttenuation",
                )
                det_items[uid] = {
                    "description": clean_description(we.get("description")),
                    "wiki": "",
                    "stats": {k: we[k] for k in stat_keys if isinstance(we.get(k), (int, float))},
                    "passive": "",
                    "abilities": [],
                    "drops": [],
                    "components": [],
                }
                added_details += 1
            if uid not in det_zh_items and wz.get("description"):
                det_zh_items[uid] = {"description": clean_description(wz.get("description"))}
                added_details_zh += 1
        elif uid in sn_en_by_id:
            se = sn_en_by_id[uid]
            sz = sn_zh.get(uid, {})
            if uid not in det_items:
                det_items[uid] = {
                    "description": clean_description(se.get("description")),
                    "wiki": "",
                    "stats": {k: se[k] for k in ("health", "shield", "armor") if isinstance(se.get(k), (int, float))},
                    "passive": "",
                    "abilities": [],
                    "drops": [],
                    "components": [],
                }
                added_details += 1
            if uid not in det_zh_items and sz.get("description"):
                det_zh_items[uid] = {"description": clean_description(sz.get("description"))}
                added_details_zh += 1
        elif uid in res_en and (is_u45_resource_id(uid) or uid in ri_ids):
            re_row = res_en[uid]
            rz_row = res_zh.get(uid, {})
            if uid not in det_items:
                drops_out = [
                    {"location": d["location"], "type": cat_it["name"], "chance": d.get("chance"), "rarity": "Common"}
                    for d in ri_drops.get(uid, [])
                ]
                det_items[uid] = {
                    "description": clean_description(re_row.get("description")),
                    "wiki": "",
                    "stats": {},
                    "passive": "",
                    "abilities": [],
                    "drops": drops_out,
                    "components": [],
                }
                added_details += 1
            if uid not in det_zh_items and rz_row.get("description"):
                det_zh_items[uid] = {"description": clean_description(rz_row.get("description"))}
                added_details_zh += 1

    write_json(PUBLIC_DIR / "item-details.json", det_doc, compact=True)
    write_json(PUBLIC_DIR / "item-details-zh.json", det_zh_doc, compact=True)

    # 9. Sync inventory-sets.json, desktop/tests/fixtures/market-catalog.json, inventory-tradables.json, sale-crafting-index.json
    sets_doc = read_json(PUBLIC_DIR / "inventory-sets.json")
    sets_list: list[dict] = sets_doc.setdefault("sets", [])
    existing_set_slugs = {s["slug"] for s in sets_list if isinstance(s, dict) and s.get("slug")}

    mc_doc = read_json(MARKET_CATALOG_FIXTURE)
    mc_data: list[dict] = mc_doc.setdefault("data", [])
    mc_by_id = {x["id"]: x for x in mc_data if isinstance(x, dict) and x.get("id")}

    trad_doc = read_json(PUBLIC_DIR / "inventory-tradables.json")
    sci_doc = read_json(PUBLIC_DIR / "sale-crafting-index.json")
    sci_ducats: dict[str, int] = sci_doc.setdefault("ducats", {})

    wfm_parts_for_mastery: dict[str, list[dict]] = {}
    wfm_part_slugs: dict[str, str] = {}
    added_sets = 0
    added_market_catalog = 0
    added_tradables = 0

    for set_slug in U45_PRIME_SET_SLUGS:
        url = WFM_V2_SET_URL.format(slug=set_slug)
        raw_bytes = fetch_bytes(url, timeout=20, accept_json=True)
        payload = json.loads(raw_bytes.decode("utf-8"))
        wfm_items = payload.get("data", {}).get("items", [])
        root_item = next((it for it in wfm_items if it.get("slug") == set_slug or it.get("setRoot")), None)
        if not root_item:
            raise RuntimeError(f"Missing set root in WFM response for {set_slug}")
        part_items = [it for it in wfm_items if it.get("slug") != set_slug and not it.get("setRoot")]

        for w_it in wfm_items:
            wid = w_it.get("id")
            if wid and wid not in mc_by_id:
                mc_data.append(w_it)
                mc_by_id[wid] = w_it
                added_market_catalog += 1
            gref = w_it.get("gameRef")
            wslug = w_it.get("slug")
            if gref and wslug and not w_it.get("setRoot") and wslug != set_slug:
                wfm_part_slugs[gref] = wslug
                if trad_doc.get(gref) != wslug:
                    trad_doc[gref] = wslug
                    added_tradables += 1
                duc = w_it.get("ducats")
                if isinstance(duc, int):
                    sci_ducats[gref] = duc

        parent_id = root_item["gameRef"]
        wfm_parts_for_mastery[parent_id] = [
            {
                "itemId": p["gameRef"],
                "quantity": int(p.get("quantityInSet") or 1),
            }
            for p in part_items
            if p.get("gameRef")
        ]

        if set_slug not in existing_set_slugs:
            en_meta = (root_item.get("i18n") or {}).get("en") or {}
            thumb = en_meta.get("thumb") or en_meta.get("icon") or ""
            set_entry = {
                "id": root_item["id"],
                "slug": set_slug,
                "parentId": parent_id,
                "name": en_meta.get("name") or set_slug,
                "parts": [
                    {
                        "itemId": p["gameRef"],
                        "quantity": int(p.get("quantityInSet") or 1),
                        "slug": p["slug"],
                        "ducats": p.get("ducats"),
                        "marketId": p["id"],
                        "name": ((p.get("i18n") or {}).get("en") or {}).get("name") or p["slug"],
                        "imageUrl": (
                            f"{WFM_ASSET_BASE}{((p.get('i18n') or {}).get('en') or {}).get('thumb', '')}"
                            if ((p.get("i18n") or {}).get("en") or {}).get("thumb")
                            else ""
                        ),
                        "countPolicy": "count",
                    }
                    for p in part_items
                ],
                "unverifiedReason": None,
                "compositionSource": "wfm-v2-set",
                "evidence": {
                    "url": url,
                    "fetchedAt": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime()),
                    "sha256": hashlib.sha256(raw_bytes).hexdigest(),
                    "status": 200,
                },
                "imageUrl": f"{WFM_ASSET_BASE}{thumb}" if thumb else "",
            }
            sets_list.append(set_entry)
            existing_set_slugs.add(set_slug)
            added_sets += 1

    coverage = sets_doc.setdefault("coverage", {})
    unverified_cnt = len(coverage.get("unverified") or [])
    coverage["total"] = len(sets_list)
    coverage["verified"] = len(sets_list) - unverified_cnt
    coverage["official"] = coverage["verified"]
    write_json(PUBLIC_DIR / "inventory-sets.json", sets_doc, compact=True)
    write_json(MARKET_CATALOG_FIXTURE, mc_doc, compact=True)

    # Sync intact relics into inventory-tradables.json
    for rel in relic_items:
        rid = rel.get("id", "")
        rslug = rel.get("marketSlug")
        if rel.get("refinement") != "Intact" or rid.endswith(("Bronze", "Silver", "Gold", "Platinum")):
            continue
        if rid and rslug and rid not in trad_doc:
            trad_doc[rid] = rslug
            added_tradables += 1
    write_json(PUBLIC_DIR / "inventory-tradables.json", trad_doc, compact=True)

    # Sync sale-crafting-index.json recursive recipes for U45 buildable equipment
    sci_recipes: list[dict] = sci_doc.setdefault("recipes", [])
    sci_by_id = {r["id"]: r for r in sci_recipes if isinstance(r, dict) and "id" in r}

    def build_sci_components(item_id: str, visited: set[str]) -> list[dict]:
        if item_id in visited:
            return []
        rec = recipe_by_result.get(item_id)
        if not rec:
            return []
        next_visited = visited | {item_id}
        comps: list[dict] = []
        bp_id = rec.get("uniqueName")
        if isinstance(bp_id, str) and bp_id.startswith("/Lotus/"):
            comps.append({
                "id": bp_id,
                "needed": 1,
                "output": 0,
                "kind": "blueprint",
                "components": [],
            })
        for ing in rec.get("ingredients", []):
            iid = ing.get("ItemType")
            if not isinstance(iid, str) or not iid.startswith("/Lotus/"):
                continue
            qty = int(ing.get("ItemCount") or 1)
            sub_rec = recipe_by_result.get(iid)
            comps.append({
                "id": iid,
                "needed": qty,
                "output": int(sub_rec.get("num") or 1) if sub_rec else 0,
                "kind": "other",
                "components": build_sci_components(iid, next_visited) if sub_rec else [],
            })
        return comps

    added_sci_recipes = 0
    for eq_id in U45_BUILD_EQUIPMENT_IDS:
        if eq_id in sci_by_id or eq_id not in recipe_by_result:
            continue
        cat_it = cat_by_id.get(eq_id, {})
        entry = {
            "id": eq_id,
            "name": cat_it.get("name") or eq_id.rsplit("/", 1)[-1],
            "components": build_sci_components(eq_id, set()),
        }
        sci_recipes.append(entry)
        sci_by_id[eq_id] = entry
        added_sci_recipes += 1
    write_json(PUBLIC_DIR / "sale-crafting-index.json", sci_doc, compact=True)

    # 10. Sync mastery-sources.json
    ms_doc = read_json(PUBLIC_DIR / "mastery-sources.json")
    ms_items: dict[str, dict] = ms_doc.setdefault("items", {})
    ms_slugs: dict[str, str] = ms_doc.setdefault("marketSlugs", {})
    ms_relic_names: dict[str, str] = ms_doc.setdefault("relicNames", {})

    # Index relic drops per reward itemId (chance normalized to 0..1)
    drops_by_reward: dict[str, list[dict]] = {}
    for rel in relic_items:
        rid = rel.get("id")
        rslug = rel.get("marketSlug")
        rname = rel.get("name")
        if rid and rname:
            ms_relic_names.setdefault(rid, rname)
        if rid and rslug:
            ms_slugs.setdefault(rid, rslug)
        for rw in rel.get("rewards", []):
            rwid = rw.get("id")
            if not rwid:
                continue
            ch = rw.get("chance")
            norm_ch = round(float(ch) / 100.0, 4) if isinstance(ch, (int, float)) else 0.0
            norm_ch = max(0.0, min(1.0, norm_ch))
            drops_by_reward.setdefault(rwid, []).append({
                "relicId": rid,
                "chance": norm_ch,
            })

    for gref, wslug in wfm_part_slugs.items():
        ms_slugs[gref] = wslug

    added_mastery_sources = 0
    for eq_id, parts in wfm_parts_for_mastery.items():
        rec = recipe_by_result.get(eq_id)
        # Map crafted Warframe component IDs (e.g. KullervoPrimeHelmetComponent) back to their blueprint drop ID
        bp_by_component: dict[str, str] = {}
        if rec:
            for ing in rec.get("ingredients", []):
                iid = ing.get("ItemType", "")
                sub_rec = recipe_by_result.get(iid)
                if sub_rec and isinstance(sub_rec.get("uniqueName"), str):
                    bp_by_component[sub_rec["uniqueName"]] = iid

        built_parts = []
        for p in parts:
            pid = p["itemId"]
            part_entry: dict = {
                "itemId": pid,
                "quantity": p["quantity"],
                "drops": drops_by_reward.get(pid, []),
            }
            if pid in bp_by_component:
                part_entry["ownedItemId"] = bp_by_component[pid]
            built_parts.append(part_entry)
        if eq_id not in ms_items:
            added_mastery_sources += 1
        ms_items[eq_id] = {"parts": built_parts}

    write_json(PUBLIC_DIR / "mastery-sources.json", ms_doc, compact=True)

    # 11. Sync mod-planner-index.json
    mp_doc = read_json(PUBLIC_DIR / "mod-planner-index.json")
    mp_items: list[dict] = mp_doc.setdefault("items", [])
    mp_ids = {m["id"] for m in mp_items if isinstance(m, dict) and "id" in m}
    existing_obtainable_zh: set[str] = set()
    for m in mp_items:
        if not m.get("hidden") and not any(x in m["id"] for x in ("/Beginner/", "/Expert/", "/Intermediate/", "/PvP/", "DisablePassive")):
            c = cat_by_id.get(m["id"])
            if c:
                existing_obtainable_zh.add(c.get("zh") or c.get("name"))

    added_mod_planner = 0
    for u in up_en:
        uid = u.get("uniqueName", "")
        if not uid.startswith("/Lotus/") or uid in mp_ids or "/Upgrades/Mods/Randomized/" in uid:
            continue
        cat_it = cat_by_id.get(uid)
        if not cat_it:
            continue
        zh_label = cat_it.get("zh") or cat_it.get("name")
        if zh_label in existing_obtainable_zh:
            continue
        rarity = RARITY_MAP.get(str(u.get("rarity", "")), "Common")
        max_rank = int(u.get("fusionLimit") or 0)
        supported = max_rank > 0 and rarity in RARITY_MULTIPLIER
        rarity_mult = RARITY_MULTIPLIER.get(rarity, 0) if supported else 0

        uz = up_zh.get(uid, {})
        en_levels = u.get("levelStats") or []
        zh_levels = uz.get("levelStats") or []
        levels_out = []
        for idx in range(len(en_levels)):
            en_stats = [clean_label(s) for s in (en_levels[idx].get("stats") or []) if clean_label(s)]
            zh_stats = (
                [clean_label(s) for s in (zh_levels[idx].get("stats") or []) if clean_label(s)]
                if idx < len(zh_levels) and isinstance(zh_levels[idx], dict)
                else en_stats
            )
            levels_out.append({
                "rank": idx,
                "text": " ".join(en_stats),
                "textZh": " ".join(zh_stats),
            })

        mp_items.append({
            "id": uid,
            "category": map_mod_planner_category(u),
            "rarity": rarity,
            "maximumRank": max_rank,
            "rarityMultiplier": rarity_mult,
            "upgradeSupported": supported,
            "hidden": False,
            "description": clean_description(u.get("description")),
            "levels": levels_out,
            "sources": [],
        })
        mp_ids.add(uid)
        existing_obtainable_zh.add(zh_label)
        added_mod_planner += 1

    write_json(PUBLIC_DIR / "mod-planner-index.json", mp_doc, compact=True)

    # 12. Sync riven-capture-catalog.json
    rcc_doc = read_json(PUBLIC_DIR / "riven-capture-catalog.json")
    rcc_weapons: list[dict] = rcc_doc.setdefault("weapons", [])
    rcc_ids = {w["id"] for w in rcc_weapons if isinstance(w, dict) and w.get("id")}
    added_riven_capture = 0
    for rw in rc_weapons:
        wid = rw.get("id")
        if not wid or wid in rcc_ids:
            continue
        wname = normalize_en_name(rw.get("name") or "")
        wzh = (cat_by_id.get(wid) or {}).get("zh") or clean_label((wp_zh.get(wid) or {}).get("name")) or wname
        aliases: list[str] = []
        for candidate in (wname, wzh):
            norm = re.sub(r"[^a-z0-9\u4e00-\u9fff]+", "", candidate.lower())
            if norm and norm not in aliases:
                aliases.append(norm)
        rcc_weapons.append({
            "id": wid,
            "name": wname,
            "zh": wzh,
            "aliases": aliases,
        })
        rcc_ids.add(wid)
        added_riven_capture += 1
    write_json(PUBLIC_DIR / "riven-capture-catalog.json", rcc_doc, compact=True)

    # 13. Sync world-rewards.json (ensure all resource IDs are also present)
    wr_doc = read_json(PUBLIC_DIR / "world-rewards.json")
    for uid in sorted(ri_ids):
        c_it = cat_by_id.get(uid)
        if c_it and uid not in wr_doc:
            wr_doc[uid] = {"en": c_it["name"], "zh": c_it["zh"] or c_it["name"]}
            added_rewards += 1
    write_json(PUBLIC_DIR / "world-rewards.json", wr_doc, compact=True)

    # 14. Seed missing relic reward & Prime set prices into market-prices.json and wm-prices.json
    seed_by_slug: dict[str, tuple[str, str]] = {}
    for rel in relic_items:
        for rw in rel.get("rewards", []):
            slug = rw.get("marketSlug")
            rid = rw.get("id")
            if slug and rid and slug not in seed_by_slug:
                seed_by_slug[slug] = (rid, rw.get("name") or slug)
    for s in sets_list:
        slug = s.get("slug")
        pid = s.get("parentId")
        if slug and pid and slug not in seed_by_slug:
            seed_by_slug[slug] = (pid, s.get("name") or slug)

    def seed_price_file(filename: str) -> int:
        doc = read_json(PUBLIC_DIR / filename)
        rows = doc.get("rows", [])
        have = {r.get("slug") for r in rows if isinstance(r, dict)}
        missing_slugs = sorted(sl for sl in seed_by_slug if sl not in have)
        if not missing_slugs:
            return 0
        added = 0
        for start in range(0, len(missing_slugs), 150):
            batch = missing_slugs[start:start + 150]
            req = urllib.request.Request(
                ALECAFRAME_PRICES_URL,
                data=json.dumps(batch).encode("utf-8"),
                headers={"Content-Type": "application/json", "User-Agent": USER_AGENT},
            )
            with urllib.request.urlopen(req, timeout=20) as resp:
                quotes = json.loads(resp.read().decode("utf-8"))
            for slug, quote in zip(batch, quotes):
                if not isinstance(quote, dict):
                    continue
                unit_price = quote.get("post") or quote.get("minR0") or quote.get("insta") or 0
                if not isinstance(unit_price, (int, float)) or unit_price <= 0:
                    continue
                rid, fallback_name = seed_by_slug[slug]
                c_item = cat_by_id.get(rid, {})
                en_name = c_item.get("name") or fallback_name
                if slug.endswith("_set"):
                    en_name = fallback_name
                    zh_base = c_item.get("zh") or c_item.get("name") or fallback_name
                    zh_name = zh_base if zh_base.endswith(("套装", "一套")) else f"{zh_base} 一套"
                else:
                    if en_name in ("Blueprint", "Neuroptics", "Chassis", "Systems", "Blade", "Handle", "Barrel", "Receiver", "Stock"):
                        en_name = fallback_name
                    zh_name = c_item.get("zh") or en_name
                vol = int(quote.get("volume") or 0)
                rows.append({
                    "slug": slug,
                    "i18n": {
                        "en": {"name": en_name},
                        "zh-hans": {"name": zh_name},
                    },
                    "unitPrice": unit_price,
                    "volume": vol,
                    "totalValue": round(unit_price * vol, 2),
                    "gameRef": rid,
                })
                added += 1
        if added > 0:
            write_json(PUBLIC_DIR / filename, doc, compact=True)
        return added

    added_market_prices = seed_price_file("market-prices.json")
    added_wm_prices = seed_price_file("wm-prices.json")

    missing_cat_images = sum(
        1 for it in cat_items
        if not isinstance(it.get("image"), str) or not it["image"].strip()
    )
    missing_ri_disk_images = sum(
        1 for it in ri_doc.get("items", [])
        if not isinstance(it.get("image"), str) or not (PUBLIC_DIR / it["image"].lstrip("/")).is_file()
    )

    return {
        "removedLeaked": removed_leaked,
        "addedCatalog": added_catalog,
        "downloadedArt": downloaded_art,
        "fallbackArt": fallback_assigned,
        "missingCatalogImages": missing_cat_images,
        "missingResourceIndexDiskImages": missing_ri_disk_images,
        "addedRelics": added_relics,
        "addedMasteryEquip": added_mastery_equip,
        "addedKnownNodes": added_known_nodes,
        "addedRivens": added_rivens,
        "addedSyndicates": added_syndicates,
        "addedWorldRewards": added_rewards,
        "addedResourceIndexItems": added_ri_resources,
        "addedResourceIndexRecipes": added_ri_recipes,
        "addedItemDetails": added_details,
        "addedItemDetailsZh": added_details_zh,
        "addedInventorySets": added_sets,
        "addedMarketCatalogFixture": added_market_catalog,
        "addedTradables": added_tradables,
        "addedSaleCrafting": added_sci_recipes,
        "addedMasterySources": added_mastery_sources,
        "addedModPlanner": added_mod_planner,
        "addedRivenCapture": added_riven_capture,
        "addedMarketPrices": added_market_prices,
        "addedWmPrices": added_wm_prices,
    }


if __name__ == "__main__":
    print(json.dumps(sync_all(), indent=2))
