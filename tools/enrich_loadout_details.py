"""Enrich desktop/public/item-details.json with weapon IPS/innate damage breakdown,
multishot, riven disposition, melee stats, fire modes (behaviours), warframe exalted
weapon links, and ability energy costs from browse.wf warframe-public-export-plus.
"""
from __future__ import annotations

import gzip
import json
import os
import re
import tempfile
import time
import urllib.request
from pathlib import Path

BASE_URL = "https://browse.wf/warframe-public-export-plus/"
USER_AGENT = "TennoLedger loadout-details-enricher"
ROOT = Path(__file__).resolve().parents[1]
ITEM_DETAILS_PATH = ROOT / "desktop" / "public" / "item-details.json"

DAMAGE_SLOT_KEYS = (
    "impact",
    "puncture",
    "slash",
    "heat",
    "cold",
    "electricity",
    "toxin",
    "blast",
    "radiation",
    "gas",
    "magnetic",
    "viral",
    "corrosive",
    "void",
    "tau",
)

DT_KEY_MAP = {
    "DT_IMPACT": "impact",
    "DT_PUNCTURE": "puncture",
    "DT_SLASH": "slash",
    "DT_FIRE": "heat",
    "DT_FREEZE": "cold",
    "DT_ELECTRICITY": "electricity",
    "DT_POISON": "toxin",
    "DT_EXPLOSION": "blast",
    "DT_RADIATION": "radiation",
    "DT_GAS": "gas",
    "DT_MAGNETIC": "magnetic",
    "DT_VIRAL": "viral",
    "DT_CORROSIVE": "corrosive",
    "DT_RADIANT": "void",
    "DT_SENTIENT": "tau",
}

TAG_RE = re.compile(r"<[^>]*>")


def fetch_json(filename: str) -> dict:
    last_err: Exception | None = None
    for attempt in range(4):
        try:
            req = urllib.request.Request(
                BASE_URL + filename,
                headers={"User-Agent": USER_AGENT, "Accept-Encoding": "gzip"},
            )
            with urllib.request.urlopen(req, timeout=45) as resp:
                raw = resp.read()
                if resp.headers.get("Content-Encoding") == "gzip" or raw[:2] == b"\x1f\x8b":
                    raw = gzip.decompress(raw)
                return json.loads(raw.decode("utf-8"))
        except Exception as err:
            last_err = err
            time.sleep(0.8 * (attempt + 1))
    raise RuntimeError(f"Failed to fetch {filename}: {last_err}")


def normalize_id(item_id: str) -> str:
    return item_id.replace("/Lotus/StoreItems/", "/Lotus/")


def clean_label(raw: object) -> str:
    if not isinstance(raw, str):
        return ""
    return TAG_RE.sub("", raw).strip()


def lookup_dict(dictionary: dict, key: object) -> str:
    if not isinstance(key, str) or not key:
        return ""
    val = dictionary.get(key)
    if isinstance(val, str) and val.strip():
        return clean_label(val)
    if not key.startswith("/Lotus/"):
        return clean_label(key)
    return ""


def parse_damage_per_shot(arr: object) -> dict[str, float]:
    if not isinstance(arr, list):
        return {}
    out: dict[str, float] = {}
    for idx, name in enumerate(DAMAGE_SLOT_KEYS):
        if idx >= len(arr):
            break
        val = arr[idx]
        if isinstance(val, (int, float)) and val > 0.001:
            out[name] = round(float(val), 2)
    return out


def extract_dt_map(block: object) -> dict[str, float]:
    if not isinstance(block, dict):
        return {}
    out: dict[str, float] = {}
    for dt_key, canonical in DT_KEY_MAP.items():
        val = block.get(dt_key)
        if isinstance(val, (int, float)) and val > 0.001:
            out[canonical] = round(out.get(canonical, 0.0) + float(val), 2)
    return out


def extract_behaviours(
    raw_behaviours: object,
    dict_en: dict,
    dict_zh: dict,
) -> list[dict]:
    if not isinstance(raw_behaviours, list) or len(raw_behaviours) <= 1:
        return []
    modes: list[dict] = []
    for idx, beh in enumerate(raw_behaviours):
        if not isinstance(beh, dict):
            continue
        state_key = beh.get("stateName")
        name_en = lookup_dict(dict_en, state_key) or f"Mode {idx + 1}"
        name_zh = lookup_dict(dict_zh, state_key) or name_en

        breakdown: dict[str, float] = {}
        proc_chance: float | None = None
        crit_chance: float | None = None
        crit_mult: float | None = None

        candidates = []
        if isinstance(beh.get("impact"), dict):
            candidates.append(beh["impact"])
        proj = beh.get("projectile")
        if isinstance(proj, dict):
            if isinstance(proj.get("attack"), dict):
                candidates.append(proj["attack"])
            if isinstance(proj.get("explosiveAttack"), dict):
                candidates.append(proj["explosiveAttack"])
        if isinstance(beh.get("radial"), dict):
            candidates.append(beh["radial"])

        for cand in candidates:
            dt = extract_dt_map(cand)
            for k, v in dt.items():
                breakdown[k] = round(breakdown.get(k, 0.0) + v, 2)
            if proc_chance is None and isinstance(cand.get("procChance"), (int, float)):
                proc_chance = round(float(cand["procChance"]), 4)
            if crit_chance is None and isinstance(cand.get("critChance"), (int, float)):
                crit_chance = round(float(cand["critChance"]), 4)
            if crit_mult is None and isinstance(cand.get("critMultiplier"), (int, float)):
                crit_mult = round(float(cand["critMultiplier"]), 3)

        total_dmg = round(sum(breakdown.values()), 2)
        if total_dmg <= 0:
            continue

        mode: dict[str, object] = {
            "name": name_en,
            "nameZh": name_zh,
            "totalDamage": total_dmg,
            "damageBreakdown": breakdown,
        }
        if proc_chance is not None:
            mode["procChance"] = proc_chance
        if crit_chance is not None:
            mode["criticalChance"] = crit_chance
        if crit_mult is not None:
            mode["criticalMultiplier"] = crit_mult
        if isinstance(beh.get("fireIterations"), (int, float)) and beh["fireIterations"] > 1:
            mode["burstCount"] = int(beh["fireIterations"])
        if isinstance(beh.get("multishot"), (int, float)) and beh["multishot"] > 0:
            mode["multishot"] = round(float(beh["multishot"]), 2)
        modes.append(mode)

    return modes if len(modes) > 1 else []


def enrich() -> dict[str, int]:
    data = json.loads(ITEM_DETAILS_PATH.read_text(encoding="utf-8"))
    items: dict[str, dict] = data.get("items", {})
    norm_to_keys: dict[str, list[str]] = {}
    for key in items:
        norm_to_keys.setdefault(normalize_id(key), []).append(key)

    weapons = fetch_json("ExportWeapons.json")
    warframes = fetch_json("ExportWarframes.json")
    dict_en = fetch_json("dict.en.json")
    dict_zh = fetch_json("dict.zh.json")

    weapons_enriched = 0
    warframes_enriched = 0
    modes_added = 0

    for raw_key, entry in weapons.items():
        if not isinstance(entry, dict):
            continue
        matched_keys = norm_to_keys.get(normalize_id(raw_key))
        if not matched_keys:
            continue

        breakdown = parse_damage_per_shot(entry.get("damagePerShot"))
        multishot = entry.get("multishot")
        disposition = entry.get("omegaAttenuation")
        trigger = entry.get("trigger")
        modes = extract_behaviours(entry.get("behaviours"), dict_en, dict_zh)

        for key in matched_keys:
            target = items[key]
            stats = target.setdefault("stats", {})
            if not isinstance(stats, dict):
                continue

            changed = False
            if breakdown:
                target["damageBreakdown"] = breakdown
                changed = True
            if isinstance(multishot, (int, float)) and multishot > 0:
                stats["multishot"] = round(float(multishot), 2)
                changed = True
            if isinstance(disposition, (int, float)) and disposition > 0:
                stats["disposition"] = round(float(disposition), 2)
                changed = True
            if isinstance(trigger, str) and trigger.strip():
                target["trigger"] = trigger.strip()
                changed = True
            for melee_key in (
                "range",
                "heavyAttackDamage",
                "slamAttack",
                "windUp",
                "followThrough",
                "comboDuration",
            ):
                val = entry.get(melee_key)
                if isinstance(val, (int, float)) and val > 0:
                    stats[melee_key] = round(float(val), 2)
                    changed = True
            if modes:
                target["fireModes"] = modes
                modes_added += 1
                changed = True

            if changed:
                weapons_enriched += 1

    for raw_key, entry in warframes.items():
        if not isinstance(entry, dict):
            continue
        matched_keys = norm_to_keys.get(normalize_id(raw_key))
        if not matched_keys:
            continue

        exalted = entry.get("exalted")
        raw_abilities = entry.get("abilities")

        for key in matched_keys:
            target = items[key]
            changed = False
            if isinstance(exalted, list) and exalted:
                target["exalted"] = [str(x) for x in exalted if isinstance(x, str)]
                changed = True
            if isinstance(raw_abilities, list) and isinstance(target.get("abilities"), list):
                for idx, ab in enumerate(target["abilities"]):
                    if idx < len(raw_abilities) and isinstance(raw_abilities[idx], dict) and isinstance(ab, dict):
                        cost = raw_abilities[idx].get("energyRequiredToActivate")
                        if isinstance(cost, (int, float)):
                            ab["energyCost"] = int(round(cost))
                            changed = True
            if changed:
                warframes_enriched += 1

    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=ITEM_DETAILS_PATH.parent,
            prefix=".item-details-",
            suffix=".tmp",
            delete=False,
        ) as fh:
            tmp_path = Path(fh.name)
            json.dump(data, fh, ensure_ascii=False, separators=(",", ":"))
        os.replace(tmp_path, ITEM_DETAILS_PATH)
        tmp_path = None
    finally:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)

    return {
        "weaponsEnriched": weapons_enriched,
        "warframesEnriched": warframes_enriched,
        "weaponsWithFireModes": modes_added,
    }


if __name__ == "__main__":
    print(json.dumps(enrich()))
