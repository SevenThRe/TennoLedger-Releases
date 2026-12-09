"""Update desktop/public/world-nodes.json with official Simplified Chinese node/region names
from browse.wf warframe-public-export-plus (ExportRegions.json + dict.zh.json + dict.en.json).
Preserves existing localized entries when Public Export keeps an English name.
"""
from __future__ import annotations

import gzip
import json
import re
import time
import urllib.request
from pathlib import Path

BASE_URL = "https://browse.wf/warframe-public-export-plus/"
USER_AGENT = "TennoLedger world-nodes-zh-builder"
ROOT = Path(__file__).resolve().parents[1]
WORLD_NODES_PATH = ROOT / "desktop" / "public" / "world-nodes.json"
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
