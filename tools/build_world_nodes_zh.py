"""Update desktop/public/world-nodes.json with official Simplified Chinese node/region names
from browse.wf warframe-public-export-plus (ExportRegions.json + dict.zh.json + dict.en.json).
Preserves existing localized entries when Public Export keeps an English name.
"""
from __future__ import annotations

import gzip
import json
import lzma
import re
import time
import urllib.request
from pathlib import Path

BASE_URL = "https://browse.wf/warframe-public-export-plus/"
ORIGIN_PUBLIC_EXPORT = "https://origin.warframe.com/PublicExport/"
MANIFEST_PUBLIC_EXPORT = "https://content.warframe.com/PublicExport/Manifest/"
USER_AGENT = "TennoLedger world-nodes-zh-builder"
ROOT = Path(__file__).resolve().parents[1]
WORLD_NODES_PATH = ROOT / "desktop" / "public" / "world-nodes.json"
TAG_RE = re.compile(r"<[^>]*>")

OFFICIAL_MISSION_INDEX: dict[int, str] = {
    0: "Assassination",
    1: "Extermination",
    2: "Survival",
    3: "Rescue",
    4: "Sabotage",
    5: "Capture",
    7: "Spy",
    8: "Defense",
    9: "Mobile Defense",
    13: "Interception",
    14: "Hijack",
    15: "Hive",
    17: "Excavation",
    21: "Infested Salvage",
    22: "Arena",
    24: "Pursuit (Archwing)",
    25: "Rush (Archwing)",
    26: "Assault",
    27: "Defection",
    28: "Free Roam",
    31: "Free Roam",
    33: "Disruption",
    34: "Void Flood",
    35: "Void Cascade",
    36: "Void Armageddon",
    38: "Alchemy",
    43: "Descent",
    44: "The Perita Rebellion",
    45: "Relay",
    47: "Racket",
    48: "Convoy",
    49: "Mayhem",
}

OFFICIAL_FACTION_INDEX: dict[int, str] = {
    0: "Grineer",
    1: "Corpus",
    2: "Infested",
    3: "Orokin",
    5: "Sentient",
    7: "The Murmur",
    8: "Scaldra",
    9: "Techrot",
    10: "Dazannah",
    11: "Fornax Drowners",
    12: "Duviri",
}


def fetch_bytes(url: str) -> bytes:
    last_err: Exception | None = None
    for attempt in range(4):
        try:
            req = urllib.request.Request(
                url,
                headers={"User-Agent": USER_AGENT, "Accept-Encoding": "gzip"},
            )
            with urllib.request.urlopen(req, timeout=45) as resp:
                raw = resp.read()
                if resp.headers.get("Content-Encoding") == "gzip" or raw[:2] == b"\x1f\x8b":
                    raw = gzip.decompress(raw)
                return raw
        except Exception as err:
            last_err = err
            time.sleep(0.8 * (attempt + 1))
    raise RuntimeError(f"Failed to fetch {url}: {last_err}")


def fetch_json(filename: str) -> dict:
    raw = fetch_bytes(BASE_URL + filename)
    return json.loads(raw.decode("utf-8"))


def fetch_official_index(lang: str) -> dict[str, str]:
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
            prefix = line.split("!", 1)[0]
            out[prefix] = line
    return out


def fetch_official_manifest(filename: str) -> dict:
    raw_text = fetch_bytes(MANIFEST_PUBLIC_EXPORT + filename).decode("utf-8", errors="replace")
    try:
        return json.loads(raw_text)
    except json.JSONDecodeError:
        return json.loads(raw_text.replace("\r\n", "\\n").replace("\n", "\\n"))


def clean(value: object) -> str:
    if not isinstance(value, str):
        return ""
    return TAG_RE.sub("", value).strip()


def lookup(dictionary: dict, key: object) -> str:
    if not isinstance(key, str) or not key:
        return ""
    val = dictionary.get(key)
    if isinstance(val, str) and val.strip():
        return clean(val)
    if not key.startswith("/Lotus/"):
        return clean(key)
    return ""


def sync_world_nodes() -> tuple[int, int, int]:
    current = json.loads(WORLD_NODES_PATH.read_text(encoding="utf-8"))
    nodes: dict[str, dict] = current.setdefault("nodes", {})
    planets: dict[str, str] = current.setdefault("planets", {})

    # Canonical planet aliases used by Warframe drop tables
    planets.setdefault("Earth Proxima", "地球比邻星域")
    planets.setdefault("Saturn Proxima", "土星比邻星域")
    planets.setdefault("Venus Proxima", "金星比邻星域")
    planets.setdefault("Neptune Proxima", "海王星比邻星域")
    planets.setdefault("Pluto Proxima", "冥王星比邻星域")
    planets.setdefault("Veil Proxima", "面纱比邻星域")
    planets.setdefault("Höllvania", "霍瓦尼亚")
    planets.setdefault("The Perita Rebellion", "佩里塔叛乱")
    planets.setdefault("Dark Refractory, Deimos", "火卫二 · 暗折射室")
    planets.setdefault("FORNAX", "熔城")
    planets.setdefault("Perita", "佩里塔")

    regions = fetch_json("ExportRegions.json")
    dict_en = fetch_json("dict.en.json")
    dict_zh = fetch_json("dict.zh.json")

    updated = 0
    added = 0

    for node_id, entry in regions.items():
        if not isinstance(entry, dict):
            continue
        name_en = lookup(dict_en, entry.get("name"))
        name_zh = lookup(dict_zh, entry.get("name"))
        sys_en = lookup(dict_en, entry.get("systemName"))
        sys_zh = lookup(dict_zh, entry.get("systemName"))
        mission_en = lookup(dict_en, entry.get("missionType")) or clean(entry.get("missionType"))
        faction_en = lookup(dict_en, entry.get("faction")) or clean(entry.get("faction"))

        if not name_en:
            continue
        if node_id.startswith("TauNode") and name_en.isupper():
            name_en = name_en.title()

        if sys_en and sys_zh and sys_zh != sys_en:
            # Keep shorter canonical planet name if already set (e.g. Zariman -> 扎里曼)
            planets.setdefault(sys_en, sys_zh)
            if sys_en.endswith(" Proxima"):
                planets[sys_en] = sys_zh

        existing = nodes.get(node_id)
        raw_next = entry.get("nextNodes")
        next_nodes = [n for n in raw_next if isinstance(n, str) and n] if isinstance(raw_next, list) else []
        min_lv = entry.get("minEnemyLevel")
        max_lv = entry.get("maxEnemyLevel")
        tileset = clean(entry.get("tileset"))
        if existing is None:
            rec = {
                "name": name_en,
                "zh": name_zh or name_en,
                "planet": sys_en,
                "planetZh": planets.get(sys_en, sys_zh or sys_en),
                "missionType": mission_en or "Unknown",
                "faction": faction_en or "Unknown",
            }
            if isinstance(min_lv, int) and min_lv > 0:
                rec["minLevel"] = min_lv
            if isinstance(max_lv, int) and max_lv > 0:
                rec["maxLevel"] = max_lv
            if tileset:
                rec["tileset"] = tileset
            if next_nodes:
                rec["nextNodes"] = next_nodes
            nodes[node_id] = rec
            added += 1
            continue

        if next_nodes:
            existing["nextNodes"] = next_nodes
        if isinstance(min_lv, int) and min_lv > 0:
            existing["minLevel"] = min_lv
        if isinstance(max_lv, int) and max_lv > 0:
            existing["maxLevel"] = max_lv
        if tileset:
            existing["tileset"] = tileset
        if faction_en and (not existing.get("faction") or existing.get("faction") == "Unknown"):
            existing["faction"] = faction_en
        if mission_en and (not existing.get("missionType") or existing.get("missionType") == "Unknown"):
            existing["missionType"] = mission_en

        prev_zh = existing.get("zh", "")
        has_existing_zh = bool(prev_zh) and prev_zh != existing.get("name") and "\ufffd" not in prev_zh
        if name_zh and name_zh != name_en:
            if existing.get("zh") != name_zh:
                existing["zh"] = name_zh
                updated += 1
        elif not has_existing_zh and name_zh:
            existing["zh"] = name_zh

        if sys_en and not existing.get("planet"):
            existing["planet"] = sys_en
        resolved_planet_zh = planets.get(sys_en, sys_zh)
        if resolved_planet_zh and (not existing.get("planetZh") or existing.get("planetZh") == existing.get("planet")):
            existing["planetZh"] = resolved_planet_zh

    # Also match existing entries by (planet, name) when IDs differ (e.g. SolNode vs CrewBattleNode / Hub)
    by_name_en: dict[str, str] = {}
    for entry in regions.values():
        if not isinstance(entry, dict):
            continue
        ne = lookup(dict_en, entry.get("name"))
        nz = lookup(dict_zh, entry.get("name"))
        if ne and nz and nz != ne:
            by_name_en[ne.lower()] = nz

    for existing in nodes.values():
        ne = existing.get("name", "")
        prev_zh = existing.get("zh", "")
        if ne and (not prev_zh or prev_zh == ne or "\ufffd" in prev_zh):
            hit = by_name_en.get(ne.lower())
            if hit:
                existing["zh"] = hit
                updated += 1

    idx_en = fetch_official_index("en")
    idx_zh = fetch_official_index("zh")
    off_en_rows = fetch_official_manifest(idx_en["ExportRegions_en.json"]).get("ExportRegions", [])
    off_zh_by_id = {
        r["uniqueName"]: r
        for r in fetch_official_manifest(idx_zh["ExportRegions_zh.json"]).get("ExportRegions", [])
        if isinstance(r, dict) and isinstance(r.get("uniqueName"), str)
    }

    for entry in off_en_rows:
        if not isinstance(entry, dict):
            continue
        node_id = entry.get("uniqueName")
        if not isinstance(node_id, str) or not node_id:
            continue
        zh_entry = off_zh_by_id.get(node_id, {})
        name_en = clean(entry.get("name"))
        name_zh = clean(zh_entry.get("name"))
        if not name_en:
            continue
        if node_id.startswith("TauNode") and name_en.isupper():
            name_en = name_en.title()
        sys_en = clean(entry.get("systemName"))
        sys_zh = clean(zh_entry.get("systemName"))
        if sys_en == "Eris Mortem":
            sys_en = "Eris"
            sys_zh = "阋神星"
        if sys_en and sys_zh and sys_zh != sys_en:
            planets.setdefault(sys_en, sys_zh)
        mission_en = OFFICIAL_MISSION_INDEX.get(entry.get("missionIndex"), "Unknown")
        faction_en = OFFICIAL_FACTION_INDEX.get(entry.get("factionIndex"), "Unknown")
        min_lv = entry.get("minEnemyLevel")
        max_lv = entry.get("maxEnemyLevel")

        existing = nodes.get(node_id)
        if existing is None:
            rec: dict = {
                "name": name_en,
                "zh": name_zh or name_en,
                "planet": sys_en,
                "planetZh": planets.get(sys_en, sys_zh or sys_en),
                "missionType": mission_en,
                "faction": faction_en,
            }
            if isinstance(min_lv, int) and min_lv > 0:
                rec["minLevel"] = min_lv
            if isinstance(max_lv, int) and max_lv > 0:
                rec["maxLevel"] = max_lv
            nodes[node_id] = rec
            added += 1
        else:
            if name_zh and name_zh != name_en and (
                not existing.get("zh") or existing.get("zh") == existing.get("name") or "\ufffd" in existing.get("zh", "")
            ):
                existing["zh"] = name_zh
                updated += 1
            if existing.get("missionType") in (None, "", "Unknown") and mission_en != "Unknown":
                existing["missionType"] = mission_en
            if existing.get("faction") in (None, "", "Unknown") and faction_en != "Unknown":
                existing["faction"] = faction_en
            if isinstance(min_lv, int) and min_lv > 0 and not existing.get("minLevel"):
                existing["minLevel"] = min_lv
            if isinstance(max_lv, int) and max_lv > 0 and not existing.get("maxLevel"):
                existing["maxLevel"] = max_lv

    WORLD_NODES_PATH.write_text(
        json.dumps(current, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    total_zh = sum(
        1 for n in nodes.values() if n.get("zh") and n.get("zh") != n.get("name") and "\ufffd" not in n.get("zh", "")
    )
    return added, updated, total_zh


if __name__ == "__main__":
    added, updated, total_zh = sync_world_nodes()
    print(f"Synced world-nodes.json: added={added}, updated={updated}, total_translated={total_zh}")
