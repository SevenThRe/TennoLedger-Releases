"""Build desktop/public/item-details-zh.json from browse.wf warframe-public-export-plus."""
from __future__ import annotations

import json
import os
import re
import urllib.request
from pathlib import Path

BASE_URL = "https://browse.wf/warframe-public-export-plus/"
USER_AGENT = "TennoLedger item-details-zh-builder"
ROOT = Path(__file__).resolve().parents[1]
ITEM_DETAILS_PATH = ROOT / "desktop" / "public" / "item-details.json"
OUTPUT_PATH = ROOT / "desktop" / "public" / "item-details-zh.json"

EXPORT_FILES = (
    "ExportWarframes.json",
    "ExportWeapons.json",
    "ExportSentinels.json",
    "ExportResources.json",
    "ExportGear.json",
    "ExportArcanes.json",
    "ExportUpgrades.json",
    "ExportCustoms.json",
    "ExportKeys.json",
)

TAG_RE = re.compile(r"<[^>]*>")


def fetch_json(filename: str) -> dict:
    req = urllib.request.Request(BASE_URL + filename, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=45) as resp:
        return json.loads(resp.read().decode("utf-8"))


def clean_text(raw: str | None) -> str:
    if not raw or not isinstance(raw, str):
        return ""
    text = TAG_RE.sub("", raw)
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t]+\n", "\n", text)
    return text.strip()


def lookup_dict(dict_zh: dict, key: object) -> str:
    if not isinstance(key, str) or not key:
        return ""
    value = dict_zh.get(key)
    if isinstance(value, str) and value.strip():
        return clean_text(value)
    if not key.startswith("/Lotus/"):
        return clean_text(key)
    return ""


def normalize_id(item_id: str) -> str:
    return item_id.replace("/Lotus/StoreItems/", "/Lotus/")


def build_localized_details() -> dict:
    base_data = json.loads(ITEM_DETAILS_PATH.read_text(encoding="utf-8"))
    target_items: dict = base_data.get("items", {})
    norm_to_keys: dict[str, list[str]] = {}
    for key in target_items:
        norm_to_keys.setdefault(normalize_id(key), []).append(key)

    dict_zh = fetch_json("dict.zh.json")

    localized: dict[str, dict] = {}
    for fname in EXPORT_FILES:
        export = fetch_json(fname)
        if not isinstance(export, dict):
            continue
        for raw_key, entry in export.items():
            if not isinstance(entry, dict):
                continue
            matched_keys = norm_to_keys.get(normalize_id(raw_key))
            if not matched_keys:
                continue

            desc_zh = lookup_dict(dict_zh, entry.get("description"))
            passive_zh = lookup_dict(dict_zh, entry.get("passiveDescription"))

            abilities_zh: list[dict[str, str]] = []
            raw_abilities = entry.get("abilities")
            if isinstance(raw_abilities, list):
                for ab in raw_abilities:
                    if not isinstance(ab, dict):
                        continue
                    ab_name = lookup_dict(dict_zh, ab.get("name"))
                    ab_desc = lookup_dict(dict_zh, ab.get("description"))
                    if ab_name or ab_desc:
                        abilities_zh.append({"name": ab_name, "description": ab_desc})

            if not desc_zh and not passive_zh and not abilities_zh:
                continue

            payload: dict[str, object] = {}
            if desc_zh:
                payload["description"] = desc_zh
            if passive_zh:
                payload["passive"] = passive_zh
            if abilities_zh:
                payload["abilities"] = abilities_zh

            for target_key in matched_keys:
                existing = localized.get(target_key)
                if existing is None:
                    localized[target_key] = dict(payload)
                else:
                    for field, val in payload.items():
                        if field not in existing:
                            existing[field] = val

    return {
        "schemaVersion": 1,
        "source": "browse.wf/warframe-public-export-plus",
        "items": localized,
    }


def main() -> None:
    result = build_localized_details()
    tmp_path = OUTPUT_PATH.with_suffix(".json.tmp")
    tmp_path.write_text(
        json.dumps(result, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    os.replace(tmp_path, OUTPUT_PATH)
    items = result["items"]
    with_abilities = sum(1 for v in items.values() if v.get("abilities"))
    with_passive = sum(1 for v in items.values() if v.get("passive"))
    print(
        f"Wrote {OUTPUT_PATH.name}: {len(items)} localized items "
        f"({with_abilities} with abilities, {with_passive} with passives)"
    )


if __name__ == "__main__":
    main()
