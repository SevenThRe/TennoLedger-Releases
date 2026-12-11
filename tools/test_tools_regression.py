import json
import os
import sqlite3
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

from tools import (
    build_resources,
    build_world_nodes_zh,
    export_source,
    prepare_resources,
    sync_vendor_catalog,
)

REPO_ROOT = Path(__file__).resolve().parent.parent


class TestToolsRegressions(unittest.TestCase):
    def test_build_resources_manifest_not_pinned_to_stale_v0_1_15(self) -> None:
        manifest = json.loads((REPO_ROOT / "tools" / "build-resources.json").read_text(encoding="utf-8"))
        parts = tuple(int(p) for p in str(manifest["version"]).split("."))
        self.assertGreaterEqual(parts, (0, 1, 24))
        self.assertEqual(len(str(manifest["sha256"])), 64)
        self.assertGreater(int(manifest["files"]), 3600)

    def test_resource_index_schema_gate_rejects_stale_and_accepts_current(self) -> None:
        stale = json.dumps({"schemaVersion": 1, "ids": [f"/Lotus/Res/{i}" for i in range(349)]})
        with self.assertRaises(ValueError):
            build_resources.validate_resource_index_payload(stale)

        valid = json.dumps({
            "schemaVersion": 1,
            "ids": [f"/Lotus/Res/{i}" for i in range(450)],
            "foundryItems": {"/Lotus/Item/A": {"name": "A"}},
        })
        parsed = build_resources.validate_resource_index_payload(valid)
        self.assertEqual(len(parsed["ids"]), 450)

        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            stale_zip = root / "stale.zip"
            with zipfile.ZipFile(stale_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                zf.writestr("desktop/public/resource-index.json", stale)
            stale_sha = prepare_resources.digest(stale_zip)
            with mock.patch.object(prepare_resources, "ROOT", root):
                with self.assertRaises(ValueError):
                    prepare_resources.prepare(stale_zip, stale_sha)

            good_zip = root / "good.zip"
            with zipfile.ZipFile(good_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                zf.writestr("desktop/public/resource-index.json", valid)
            good_sha = prepare_resources.digest(good_zip)
            with mock.patch.object(prepare_resources, "ROOT", root):
                extracted = prepare_resources.prepare(good_zip, good_sha)
            self.assertEqual(extracted, 1)

    def test_export_source_includes_all_verify_required_files(self) -> None:
        selected = {p.relative_to(REPO_ROOT).as_posix() for p in export_source.selected()}
        required = [
            "verify.ps1",
            "desktop/package.json",
            "services/ordis-search/test.mjs",
            "services/ordis-search/server.mjs",
            "services/ordis-search/model.mjs",
            "desktop/tests/mounted/composer.test.mjs",
            "desktop/tests/mounted/assistant-drawer.test.mjs",
            "desktop/tests/mounted/startup-update.test.mjs",
            "desktop/tests/mounted/inventory-changes.test.mjs",
            "desktop/tests/evals/cases.json",
            "desktop/tests/evals/run-evals.ts",
            "tools/formal/incremental-update/run-check.ps1",
            "tools/formal/incremental-update/IncrementalUpdate.tla",
            "tools/formal/assistant-session/run-check.ps1",
            "tools/formal/assistant-session/AssistantSession.tla",
        ]
        for rel in required:
            self.assertIn(rel, selected, f"Missing from export_source allowlist: {rel}")

        for path in export_source.selected():
            self.assertTrue(path.is_file(), f"Non-existent path in export_source: {path}")
            self.assertNotIn(b"\0", path.read_bytes(), f"Binary file in export_source: {path}")

    def test_build_collector_ps1_respects_cargo_target_dir(self) -> None:
        ps1 = (REPO_ROOT / "collector-rs" / "build-collector.ps1").read_text(encoding="utf-8")
        self.assertIn("$env:CARGO_TARGET_DIR", ps1)
        self.assertNotIn("Join-Path $crateDir 'target\\release\\myframe-collector.exe'", ps1)

    def test_sync_vendor_catalog_encodes_sqlite_uri_for_hash_and_percent_paths(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            base = Path(td)
            for folder_name in ("User#1", "My%20Data"):
                appdata = base / folder_name
                app_dir = appdata / "org.myframe.desktop"
                app_dir.mkdir(parents=True)
                db_path = app_dir / "myframe.sqlite3"
                con = sqlite3.connect(db_path)
                try:
                    con.execute("CREATE TABLE world_cache (key TEXT, payload TEXT)")
                    con.execute(
                        "INSERT INTO world_cache VALUES ('status', ?)",
                        (
                            json.dumps(
                                {
                                    "voidTraders": [
                                        {
                                            "Manifest": [
                                                {"ItemType": "/Lotus/StoreItems/Types/Items/TestBaroItem"}
                                            ]
                                        }
                                    ]
                                }
                            ),
                        ),
                    )
                    con.execute("CREATE TABLE account_collections (payload TEXT)")
                    con.commit()
                finally:
                    con.close()

                with mock.patch.dict(os.environ, {"APPDATA": str(appdata)}):
                    loaded = sync_vendor_catalog.collect_live_db_vendor_ids()
                self.assertIn("/Lotus/Types/Items/TestBaroItem", loaded)

            self.assertFalse((base / "User").exists())

    def test_build_world_nodes_zh_applies_canonical_planet_aliases_before_node_loop(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            tmp_nodes = Path(td) / "world-nodes.json"
            tmp_nodes.write_text(json.dumps({"nodes": {}, "planets": {}}), encoding="utf-8")
            fake_regions = {
                "SolNode999": {
                    "name": "/Lotus/Language/TestNode",
                    "systemName": "/Lotus/Language/Holvania",
                    "missionType": "Survival",
                    "faction": "Scaldra",
                }
            }
            fake_en = {
                "/Lotus/Language/TestNode": "Lower Vehrvod",
                "/Lotus/Language/Holvania": "Höllvania",
            }
            fake_zh = {
                "/Lotus/Language/TestNode": "下维尔沃德",
                "/Lotus/Language/Holvania": "Höllvania",
            }

            def fake_fetch(fn: str) -> dict:
                return {
                    "ExportRegions.json": fake_regions,
                    "dict.en.json": fake_en,
                    "dict.zh.json": fake_zh,
                }[fn]

            with (
                mock.patch.object(build_world_nodes_zh, "WORLD_NODES_PATH", tmp_nodes),
                mock.patch.object(build_world_nodes_zh, "fetch_json", side_effect=fake_fetch),
                mock.patch.object(
                    build_world_nodes_zh,
                    "fetch_official_index",
                    side_effect=lambda lang: {f"ExportRegions_{lang}.json": f"ExportRegions_{lang}.json"},
                ),
                mock.patch.object(
                    build_world_nodes_zh,
                    "fetch_official_manifest",
                    return_value={"ExportRegions": []},
                ),
            ):
                build_world_nodes_zh.sync_world_nodes()

            out = json.loads(tmp_nodes.read_text(encoding="utf-8"))
            self.assertEqual(out["planets"]["Höllvania"], "霍瓦尼亚")
            self.assertEqual(out["nodes"]["SolNode999"]["planetZh"], "霍瓦尼亚")


if __name__ == "__main__":
    unittest.main()
