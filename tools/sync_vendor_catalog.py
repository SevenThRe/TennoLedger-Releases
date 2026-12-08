"""Sync and enrich desktop/public/vendor-catalog.json with official Warframe assets.

Pulls official item names (EN/ZH) and icon paths from Warframe Public Export
datasets (browse.wf/warframe-public-export-plus), fills missing vendor items
(Prime Resurgence MegaPrimeVault bundles, Baro Boosters & Void Surplus, Teshin
blueprints & Relic Packs, Glyphs, Color Palettes, Ship Scenes), repairs entries
missing images or using generic Blueprint placeholders, and downloads official
artwork locally into desktop/public/reference/artwork/ for offline reliability.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sqlite3
import tempfile
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
PUBLIC_DIR = ROOT / "desktop" / "public"
ARTWORK_DIR = PUBLIC_DIR / "reference" / "artwork"
VENDOR_CATALOG_PATH = PUBLIC_DIR / "vendor-catalog.json"
CATALOG_PATH = PUBLIC_DIR / "catalog.json"

EXPORT_BASE = "https://browse.wf/warframe-public-export-plus/"
BROWSE_WF_ORIGIN = "https://browse.wf"
USER_AGENT = "TennoLedger/1.0"
GENERIC_BLUEPRINT_IMAGE = "/reference/artwork/7103cbbb3146baadbd3ca506.png"

EXPORT_FILES = (
    "ExportBundles.json",
    "ExportBoosters.json",
    "ExportBoosterPacks.json",
    "ExportCustoms.json",
    "ExportFlavour.json",
    "ExportGear.json",
    "ExportResources.json",
    "ExportRecipes.json",
    "ExportSentinels.json",
    "ExportWeapons.json",
    "ExportWarframes.json",
    "dict.en.json",
    "dict.zh.json",
)

# Official Warframe assets for newest packs not yet indexed in browse.wf ExportBundles.
CURATED_VENDOR_OVERRIDES: dict[str, dict[str, str]] = {
    "/Lotus/Types/Packages/MegaPrimeVault/MPVSevagothPrimeSinglePack": {
        "name": "Sevagoth Prime Pack",
        "zh": "Sevagoth Prime 组合包",
        "category": "bundle",
        "iconUrl": "https://browse.wf/Lotus/Interface/Icons/StoreIcons/Primes/SevagothPrime.png",
    },
    "/Lotus/Types/Packages/MegaPrimeVault/MPVSevagothHydroidPrimeDualPack": {
        "name": "Sevagoth & Hydroid Prime Dual Pack",
        "zh": "Sevagoth 和 Hydroid Prime 双重组合包",
        "category": "bundle",
        "iconUrl": "https://browse.wf/Lotus/Interface/Icons/StoreIcons/MarketBundles/MegaPrimeVault/Hydroid.png",
    },
    "/Lotus/Types/Packages/MegaPrimeVault/MPVNavicPrimeSentAccessories": {
        "name": "Navic Prime Sentinel Accessories",
        "zh": "星航 Prime 守护配件",
        "category": "bundle",
        "iconUrl": "https://wiki.warframe.com/images/NavicPrimeSentinelAccessories.jpg",
    },
    "/Lotus/Types/Packages/OpulaArmourBundle": {
        "name": "Opula Armor Bundle",
        "zh": "缤纷护甲组合包",
        "category": "bundle",
        "iconUrl": "https://wiki.warframe.com/images/OpulaArmorBundle.png",
    },
    "/Lotus/Types/BoosterPacks/RandomSyndicateProjectionPack": {
        "name": "Relic Pack",
        "zh": "遗物组合包",
        "category": "other",
        "iconUrl": "https://browse.wf/Lotus/Interface/Icons/StoreIcons/Pickups/VoidProjectionRandom.png",
    },
    "/Lotus/Types/BoosterPacks/BaroTreasureBox": {
        "name": "Void Surplus",
        "zh": "虚空余货",
        "category": "other",
        "iconUrl": "https://browse.wf/Lotus/Interface/Icons/StoreIcons/Objects/BaroTreasureBox.png",
    },
}

# Explicit Teshin/Steel Path & utility recipes that previously had generic Blueprint art.
EXPLICIT_RECIPE_BLUEPRINTS = (
    "/Lotus/Types/Recipes/OperatorArmour/HardMode/OperatorTeshinArmsBlueprint",
    "/Lotus/Types/Recipes/OperatorArmour/HardMode/OperatorTeshinBodyBlueprint",
    "/Lotus/Types/Recipes/OperatorArmour/HardMode/OperatorTeshinHeadBlueprint",
    "/Lotus/Types/Recipes/OperatorArmour/HardMode/OperatorTeshinLegsBlueprint",
    "/Lotus/Types/Recipes/Components/FormaStanceBlueprint",
    "/Lotus/Types/Recipes/Components/WeaponUtilityUnlockerBlueprint",
    "/Lotus/Types/Recipes/Components/UtilityUnlockerBlueprint",
)

BARO_LOCALIZE_KEYWORDS = (
    "prisma",
    "mara",
    "kiteer",
    "ki'teer",
    "baro",
    "booster",
    "beacon",
    "pedestal",
    "inaros",
    "luxxum",
    "voidtrader",
    "evilbaro",
    "megaprimevault",
    "primecolorpack",
    "voidprojectionrandom",
    "opula",
    "navic",
)


def strip_first_store_prefix(item_id: str) -> str:
    return item_id.replace("/StoreItems/", "/", 1)


def strip_all_store_prefixes(item_id: str) -> str:
    return item_id.replace("/StoreItems/", "/")


def detect_image_ext(data: bytes) -> str | None:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if data.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    return None


def fetch_bytes(url: str, timeout: int = 45, retries: int = 3) -> bytes:
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read()
        except urllib.error.HTTPError as err:
            if err.code in (404, 410):
                raise
            last_err = err
        except Exception as err:
            last_err = err
        time.sleep(0.8 * (attempt + 1))
    assert last_err is not None
    raise last_err


def ensure_exports(cache_dir: Path) -> dict[str, Any]:
    cache_dir.mkdir(parents=True, exist_ok=True)
    loaded: dict[str, Any] = {}
    for name in EXPORT_FILES:
        dest = cache_dir / name
        if not dest.is_file() or dest.stat().st_size < 100:
            data = fetch_bytes(EXPORT_BASE + name, timeout=90, retries=4)
            tmp = dest.with_suffix(dest.suffix + ".tmp")
            tmp.write_bytes(data)
            os.replace(tmp, dest)
        loaded[name] = json.loads(dest.read_text(encoding="utf-8"))
    return loaded


def local_image_exists(image_path: str) -> bool:
    if not image_path or not image_path.startswith("/"):
        return False
    return (PUBLIC_DIR / image_path.lstrip("/")).is_file()


def infer_category(item_id: str, source_file: str) -> str:
    if source_file == "ExportBundles.json" or "/Packages/" in item_id:
        return "bundle"
    if (
        source_file in ("ExportFlavour.json", "ExportCustoms.json")
        or "/Skins/" in item_id
        or "/ShipScenes/" in item_id
        or "/ShipDecos/" in item_id
        or "/AvatarImages/" in item_id
        or "/ColourPicker" in item_id
    ):
        return "cosmetic"
    if "/Mods/" in item_id:
        return "mod"
    if "/Resources/" in item_id or source_file == "ExportResources.json":
        return "resource"
    return "other"


def icon_to_url(icon: str | None) -> str:
    if not icon:
        return ""
    if icon.startswith("http://") or icon.startswith("https://"):
        return icon
    if icon.startswith("/"):
        return BROWSE_WF_ORIGIN + icon
    return ""


def collect_live_db_vendor_ids() -> set[str]:
    ids: set[str] = set()
    appdata = os.environ.get("APPDATA")
    if not appdata:
        return ids
    for app_dir in ("org.myframe.desktop.pre", "org.myframe.desktop"):
        db_path = Path(appdata) / app_dir / "myframe.sqlite3"
        if not db_path.is_file():
            continue
        con = None
        try:
            uri = f"file:{db_path.resolve().as_posix()}?mode=ro"
            con = sqlite3.connect(uri, uri=True)
            cur = con.cursor()
            row = cur.execute("SELECT payload FROM world_cache WHERE key='status'").fetchone()
            if row and row[0]:
                world = json.loads(row[0])
                for trader in world.get("primeVaultTraders") or world.get("PrimeVaultTraders") or []:
                    for sec in ("Manifest", "EvergreenManifest"):
                        for offer in trader.get(sec) or []:
                            if offer.get("ItemType"):
                                ids.add(offer["ItemType"])
                                ids.add(strip_first_store_prefix(offer["ItemType"]))
                                ids.add(strip_all_store_prefixes(offer["ItemType"]))
                for trader in world.get("voidTraders") or world.get("VoidTraders") or []:
                    for offer in trader.get("Manifest") or []:
                        if offer.get("ItemType"):
                            ids.add(offer["ItemType"])
                            ids.add(strip_first_store_prefix(offer["ItemType"]))
                            ids.add(strip_all_store_prefixes(offer["ItemType"]))
            acct_row = cur.execute("SELECT payload FROM account_collections LIMIT 1").fetchone()
            if acct_row and acct_row[0]:
                acct = json.loads(acct_row[0])
                for vendor in acct.get("vendors") or []:
                    for offer in vendor.get("offers") or []:
                        if offer.get("itemId"):
                            oid = offer["itemId"]
                            ids.add(oid)
                            ids.add(strip_first_store_prefix(oid))
                            ids.add(strip_all_store_prefixes(oid))
        except Exception:
            pass
        finally:
            if con is not None:
                con.close()
    return ids


def download_artwork(url: str, fallback_url: str = "") -> str | None:
    digest = hashlib.sha256(url.encode("utf-8")).hexdigest()[:24]
    for ext in (".png", ".jpg", ".webp"):
        existing = ARTWORK_DIR / f"{digest}{ext}"
        if existing.is_file() and existing.stat().st_size > 100:
            return f"/reference/artwork/{existing.name}"

    for candidate in (url, fallback_url):
        if not candidate:
            continue
        try:
            data = fetch_bytes(candidate, timeout=30, retries=3)
            ext = detect_image_ext(data)
            if not ext:
                continue
            dest = ARTWORK_DIR / f"{digest}{ext}"
            tmp_path: Path | None = None
            try:
                with tempfile.NamedTemporaryFile(
                    dir=ARTWORK_DIR,
                    prefix=f".{digest}-",
                    suffix=".tmp",
                    delete=False,
                ) as tmp_fh:
                    tmp_path = Path(tmp_fh.name)
                    tmp_fh.write(data)
                os.replace(tmp_path, dest)
                tmp_path = None
                return f"/reference/artwork/{dest.name}"
            finally:
                if tmp_path is not None:
                    tmp_path.unlink(missing_ok=True)
        except Exception:
            continue
    return None


def main() -> None:
    parser = argparse.ArgumentParser(description="Enrich vendor-catalog.json with official Warframe artwork")
    parser.add_argument(
        "--cache-dir",
        type=Path,
        default=ROOT / "builds" / "wf-export-cache",
        help="Directory to cache Warframe Public Export JSON files",
    )
    parser.add_argument("--workers", type=int, default=12)
    parser.add_argument(
        "--include-local-db",
        action="store_true",
        help="Opt in to reading local APPDATA myframe.sqlite3 read-only for extra vendor IDs",
    )
    args = parser.parse_args()

    ARTWORK_DIR.mkdir(parents=True, exist_ok=True)
    exports = ensure_exports(args.cache_dir)
    dict_en: dict[str, str] = exports["dict.en.json"]
    dict_zh: dict[str, str] = exports["dict.zh.json"]

    def text_en(key: str | None) -> str:
        return dict_en.get(key, key or "").strip() if key else ""

    def text_zh(key: str | None) -> str:
        return dict_zh.get(key, "").strip() if key else ""

    # Build unified Public Export lookup across all datasets.
    pe_index: dict[str, tuple[str, dict[str, Any]]] = {}
    for fn in (
        "ExportBundles.json",
        "ExportBoosters.json",
        "ExportBoosterPacks.json",
        "ExportFlavour.json",
        "ExportCustoms.json",
        "ExportResources.json",
        "ExportGear.json",
        "ExportSentinels.json",
        "ExportWeapons.json",
        "ExportWarframes.json",
        "ExportRecipes.json",
    ):
        data = exports[fn]
        if not isinstance(data, dict):
            continue
        for key, value in data.items():
            if not isinstance(value, dict):
                continue
            for variant in (key, strip_first_store_prefix(key), strip_all_store_prefixes(key)):
                pe_index.setdefault(variant, (fn, value))

    vendor_doc = json.loads(VENDOR_CATALOG_PATH.read_text(encoding="utf-8"))
    vendor_items: list[dict[str, Any]] = vendor_doc["items"]
    by_id: dict[str, dict[str, Any]] = {item["id"]: item for item in vendor_items}
    catalog_by_id: dict[str, dict[str, Any]] = {
        item["id"]: item for item in json.loads(CATALOG_PATH.read_text(encoding="utf-8"))["items"]
    }

    added_count = 0
    updated_count = 0
    localize_targets: dict[str, tuple[str, str]] = {}

    def upsert_item(
        item_id: str,
        name: str,
        zh: str,
        category: str,
        icon_url: str,
        *,
        localize: bool = False,
        force_replace_generic: bool = False,
    ) -> None:
        nonlocal added_count, updated_count
        existing = by_id.get(item_id)
        if existing is None:
            entry: dict[str, Any] = {
                "id": item_id,
                "name": name or item_id.split("/")[-1],
                "zh": zh,
                "image": icon_url,
                "imageUrl": icon_url,
                "category": category,
            }
            by_id[item_id] = entry
            vendor_items.append(entry)
            added_count += 1
            if localize and icon_url:
                localize_targets[item_id] = (icon_url, "")
            return

        changed = False
        if name and (not existing.get("name") or existing["name"] in ("Blueprint",) or existing["name"].lower() == item_id.split("/")[-1].lower()):
            if existing.get("name") != name:
                existing["name"] = name
                changed = True
        if zh and not existing.get("zh"):
            existing["zh"] = zh
            changed = True
        if icon_url:
            cur_img = existing.get("image") or ""
            cur_url = existing.get("imageUrl") or ""
            should_replace = (
                not cur_img
                or (force_replace_generic and cur_img == GENERIC_BLUEPRINT_IMAGE)
                or (cur_img.startswith("/reference/") and not local_image_exists(cur_img))
                or (cur_img.startswith("https://cdn.alecaframe.com/") and icon_url.startswith(BROWSE_WF_ORIGIN))
            )
            if should_replace:
                existing["image"] = icon_url
                existing["imageUrl"] = icon_url
                changed = True
            elif not cur_url:
                existing["imageUrl"] = icon_url
                changed = True
            if localize and (not local_image_exists(existing.get("image") or "") or (force_replace_generic and existing.get("image") == GENERIC_BLUEPRINT_IMAGE)):
                localize_targets[item_id] = (icon_url, cur_url if cur_url != icon_url else "")
        if changed:
            updated_count += 1

    # 1. Sync ExportBundles (MegaPrimeVault, PrimeColorPack, Boosters, etc.)
    for raw_key, entry in exports["ExportBundles.json"].items():
        icon_url = icon_to_url(entry.get("icon"))
        if not icon_url:
            continue
        en_name = text_en(entry.get("name"))
        zh_name = text_zh(entry.get("name"))
        norm_id = strip_first_store_prefix(raw_key)
        is_priority = any(k in norm_id.lower() for k in ("megaprimevault", "primecolorpack", "booster"))
        upsert_item(norm_id, en_name, zh_name, "bundle", icon_url, localize=is_priority)
        if raw_key != norm_id and "Booster" in raw_key:
            upsert_item(raw_key, en_name, zh_name, "bundle", icon_url, localize=True)

    # 2. Sync ExportBoosters & ExportBoosterPacks (Boosters, Void Surplus, Relic Packs, Arcane Packs)
    for fn in ("ExportBoosters.json", "ExportBoosterPacks.json"):
        for raw_key, entry in exports[fn].items():
            icon_url = icon_to_url(entry.get("icon"))
            if not icon_url:
                continue
            en_name = text_en(entry.get("name"))
            zh_name = text_zh(entry.get("name"))
            for variant in {raw_key, strip_first_store_prefix(raw_key)}:
                upsert_item(variant, en_name, zh_name, "other", icon_url, localize=True)

    # 3. Sync ExportFlavour (Glyphs, Color Palettes, Ship Scenes)
    for raw_key, entry in exports["ExportFlavour.json"].items():
        icon_url = icon_to_url(entry.get("icon"))
        if not icon_url:
            continue
        en_name = text_en(entry.get("name"))
        zh_name = text_zh(entry.get("name"))
        norm_id = strip_all_store_prefixes(raw_key)
        is_priority = (
            "/ShipScenes/" in raw_key
            or "Twitch" in raw_key
            or "PrimeDay" in raw_key
            or "Switch2" in raw_key
            or "Baro" in raw_key
            or "KiTeer" in raw_key
        )
        upsert_item(raw_key, en_name, zh_name, "cosmetic", icon_url, localize=is_priority)
        if norm_id != raw_key:
            upsert_item(norm_id, en_name, zh_name, "cosmetic", icon_url, localize=is_priority)

    # 4. Apply curated overrides for newest packs not yet in browse.wf ExportBundles
    for item_id, spec in CURATED_VENDOR_OVERRIDES.items():
        upsert_item(
            item_id,
            spec["name"],
            spec["zh"],
            spec["category"],
            spec["iconUrl"],
            localize=True,
            force_replace_generic=True,
        )

    # 5. Repair explicit Teshin / utility blueprints using their ExportRecipes resultType artwork & names
    recipes: dict[str, dict[str, Any]] = exports["ExportRecipes.json"]
    for bp_id in EXPLICIT_RECIPE_BLUEPRINTS:
        rec = recipes.get(bp_id)
        if not rec:
            continue
        res_id = rec.get("resultType")
        if not res_id or res_id not in pe_index:
            continue
        _, res = pe_index[res_id]
        res_en = text_en(res.get("name"))
        res_zh = text_zh(res.get("name"))
        icon_url = icon_to_url(res.get("icon"))
        if not icon_url:
            continue
        upsert_item(
            bp_id,
            f"{res_en} Blueprint" if res_en and not res_en.endswith("Blueprint") else res_en,
            f"{res_zh} 蓝图" if res_zh and not res_zh.endswith("蓝图") else res_zh,
            "component",
            icon_url,
            localize=True,
            force_replace_generic=True,
        )

    # 6. Repair every remaining no-image or missing-local-image entry in vendor-catalog.json
    live_ids = collect_live_db_vendor_ids() if args.include_local_db else set()
    riven_and_fuser_fallbacks: dict[str, tuple[str, str, str]] = {
        "/Lotus/StoreItems/Upgrades/Mods/Fusers/LegendaryModFuser": ("Legendary Core", "传说核心", "/reference/ui/LegendaryIcon.png"),
        "/Lotus/StoreItems/Upgrades/Mods/FusionBundles/RareFusionBundle": ("Endo Bundle", "内融核心组合包", "/reference/ui/endo.png"),
        "/Lotus/StoreItems/Upgrades/Mods/Randomized/RawMeleeRandomMod": ("Melee Riven Mod", "近战裂罅 Mod", "/reference/ui/rivenIcon.png"),
        "/Lotus/StoreItems/Upgrades/Mods/Randomized/RawModularMeleeRandomMod": ("Zaw Riven Mod", "Zaw 裂罅 Mod", "/reference/ui/rivenIcon.png"),
        "/Lotus/StoreItems/Upgrades/Mods/Randomized/RawModularPistolRandomMod": ("Kitgun Riven Mod", "组合枪裂罅 Mod", "/reference/ui/rivenIcon.png"),
        "/Lotus/StoreItems/Upgrades/Mods/Randomized/RawPistolRandomMod": ("Pistol Riven Mod", "手枪裂罅 Mod", "/reference/ui/rivenIcon.png"),
        "/Lotus/StoreItems/Upgrades/Mods/Randomized/RawRifleRandomMod": ("Rifle Riven Mod", "步枪裂罅 Mod", "/reference/ui/rivenIcon.png"),
        "/Lotus/StoreItems/Upgrades/Mods/Randomized/RawShotgunRandomMod": ("Shotgun Riven Mod", "霰弹枪裂罅 Mod", "/reference/ui/rivenIcon.png"),
    }
    for fb_id, (fb_en, fb_zh, fb_img) in riven_and_fuser_fallbacks.items():
        if fb_id in by_id:
            entry = by_id[fb_id]
            entry["name"] = fb_en
            entry["zh"] = fb_zh
            entry["image"] = fb_img
            entry["category"] = "other"
            updated_count += 1
    for item in list(vendor_items):
        item_id = item["id"]
        cur_img = item.get("image") or ""
        cur_url = item.get("imageUrl") or ""
        is_missing_art = (not cur_img and not cur_url) or (
            cur_img.startswith("/reference/") and not local_image_exists(cur_img)
        )
        # Try matching in Public Export or catalog.json
        pe_match = (
            pe_index.get(item_id)
            or pe_index.get(strip_first_store_prefix(item_id))
            or pe_index.get(strip_all_store_prefixes(item_id))
        )
        if pe_match:
            fn, rec = pe_match
            en_name = text_en(rec.get("name"))
            zh_name = text_zh(rec.get("name"))
            icon_url = icon_to_url(rec.get("icon"))
            if not icon_url and fn == "ExportRecipes.json" and rec.get("resultType") in pe_index:
                _, res = pe_index[rec["resultType"]]
                icon_url = icon_to_url(res.get("icon"))
                if not en_name:
                    res_en = text_en(res.get("name"))
                    en_name = f"{res_en} Blueprint" if res_en else ""
                if not zh_name:
                    res_zh = text_zh(res.get("name"))
                    zh_name = f"{res_zh} 蓝图" if res_zh else ""
            if is_missing_art or not item.get("zh"):
                upsert_item(
                    item_id,
                    en_name,
                    zh_name,
                    item.get("category") or infer_category(item_id, fn),
                    icon_url,
                    localize=(not cur_img and not cur_url) or item_id in live_ids,
                )

        # Also copy valid local image from catalog.json if vendor entry has none
        stripped_id = strip_all_store_prefixes(item_id)
        cat_match = catalog_by_id.get(item_id) or catalog_by_id.get(stripped_id)
        if cat_match:
            if not item.get("zh") and cat_match.get("zh"):
                item["zh"] = cat_match["zh"]
                updated_count += 1
            if (not item.get("image") or not local_image_exists(item.get("image") or "")) and local_image_exists(cat_match.get("image") or ""):
                item["image"] = cat_match["image"]
                if not item.get("imageUrl") and cat_match.get("imageUrl"):
                    item["imageUrl"] = cat_match["imageUrl"]
                updated_count += 1

        # Queue localization for live vendor offers (Resurgence, Baro, Teshin) & Baro keywords
        if item.get("category") == "mod":
            continue
        txt = f"{item_id} {item.get('name', '')}".lower()
        needs_local = (
            item_id in live_ids
            or strip_all_store_prefixes(item_id) in live_ids
            or any(kw in txt for kw in BARO_LOCALIZE_KEYWORDS)
        )
        if needs_local and not local_image_exists(item.get("image") or ""):
            primary_url = item.get("image") if str(item.get("image") or "").startswith("http") else (item.get("imageUrl") or "")
            fallback_url = item.get("imageUrl") if item.get("imageUrl") != primary_url else ""
            if primary_url:
                localize_targets.setdefault(item_id, (primary_url, fallback_url))

    # Deduplicate download URLs so shared icons download once
    url_to_items: dict[tuple[str, str], list[str]] = {}
    for item_id, pair in localize_targets.items():
        url_to_items.setdefault(pair, []).append(item_id)

    print(f"Downloading/verifying {len(url_to_items)} unique vendor artwork icons ({len(localize_targets)} catalog entries)...")
    downloaded = 0
    failed_urls: list[str] = []

    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        future_map = {
            pool.submit(download_artwork, primary, fallback): (primary, fallback)
            for (primary, fallback) in url_to_items
        }
        for fut in as_completed(future_map):
            pair = future_map[fut]
            local_path = fut.result()
            if local_path:
                downloaded += 1
                for item_id in url_to_items[pair]:
                    entry = by_id[item_id]
                    entry["image"] = local_path
                    if not entry.get("imageUrl"):
                        entry["imageUrl"] = pair[0]
            else:
                failed_urls.append(pair[0])

    # Sort items deterministically by id and save atomically
    vendor_doc["items"] = sorted(by_id.values(), key=lambda x: x["id"])
    tmp_out = VENDOR_CATALOG_PATH.with_suffix(".json.tmp")
    tmp_out.write_text(json.dumps(vendor_doc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    os.replace(tmp_out, VENDOR_CATALOG_PATH)

    print(
        json.dumps(
            {
                "totalItems": len(vendor_doc["items"]),
                "added": added_count,
                "updated": updated_count,
                "localizedUniqueIcons": downloaded,
                "failedDownloads": len(failed_urls),
                "sampleFailed": failed_urls[:10],
            },
            ensure_ascii=False,
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
