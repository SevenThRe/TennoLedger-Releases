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

    def test_prepare_resources_rejects_dot_segment_shadowing(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            bad_zip = root / "dot.zip"
            with zipfile.ZipFile(bad_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                zf.writestr("desktop/public/foo.json", '{"v":1}')
                zf.writestr("desktop/public/./foo.json", '{"v":2}')
            sha = prepare_resources.digest(bad_zip)
            with mock.patch.object(prepare_resources, "ROOT", root):
                with self.assertRaisesRegex(ValueError, "Unsafe resource entry"):
                    prepare_resources.prepare(bad_zip, sha)

    def test_verify_release_crypto_rejects_version_mismatch_traversal_and_bad_slices(self) -> None:
        import gzip
        import hashlib
        from tools import verify_release_crypto

        with tempfile.TemporaryDirectory() as td:
            folder = Path(td)
            installer = folder / "TennoLedger_0.2.0_x64-setup.exe"
            installer.write_bytes(b"fake-installer")
            tauri_conf = folder / "tauri.conf.json"
            tauri_conf.write_text(json.dumps({"plugins": {"updater": {"pubkey": "dummy"}}}), encoding="utf-8")

            manifest = folder / "latest.json"
            manifest.write_text(
                json.dumps(
                    {
                        "version": "0.2.0",
                        "platforms": {
                            "windows-x86_64": {
                                "url": "http://insecure.example/TennoLedger_0.2.0_x64-setup.exe",
                                "signature": "sig",
                            }
                        },
                    }
                ),
                encoding="utf-8",
            )
            with self.assertRaisesRegex(ValueError, "must use https"):
                verify_release_crypto.verify_release(manifest, tauri_conf)

            manifest.write_text(
                json.dumps(
                    {
                        "version": "0.2.0",
                        "platforms": {
                            "windows-x86_64": {
                                "url": "https://example.com/TennoLedger_0.2.0_x64-setup.exe",
                                "signature": "sig",
                            }
                        },
                    }
                ),
                encoding="utf-8",
            )
            payload = b"hello"
            packed = gzip.compress(payload)
            (folder / "incremental.bin").write_bytes(packed)
            (folder / "incremental.json.sig").write_text("sig", encoding="utf-8")

            def fake_verify(_path: Path, _sig: str, _pub: str, *, flip_first_byte: bool = False) -> None:
                if flip_first_byte:
                    raise ValueError("tampered")

            # Version mismatch between latest.json and incremental.json
            (folder / "incremental.json").write_text(
                json.dumps(
                    {
                        "version": "0.1.9",
                        "archive_size": len(packed),
                        "files": [
                            {
                                "path": "myframe-desktop.exe",
                                "offset": 0,
                                "compressed_size": len(packed),
                                "size": len(payload),
                                "sha256": hashlib.sha256(payload).hexdigest(),
                            }
                        ],
                    }
                ),
                encoding="utf-8",
            )
            with mock.patch.object(verify_release_crypto, "verify_minisign_file", side_effect=fake_verify):
                with self.assertRaisesRegex(ValueError, "version mismatch"):
                    verify_release_crypto.verify_release(manifest, tauri_conf)

                # Traversal path in incremental.json
                (folder / "incremental.json").write_text(
                    json.dumps(
                        {
                            "version": "0.2.0",
                            "archive_size": len(packed),
                            "files": [
                                {
                                    "path": "../evil.exe",
                                    "offset": 0,
                                    "compressed_size": len(packed),
                                    "size": len(payload),
                                    "sha256": hashlib.sha256(payload).hexdigest(),
                                }
                            ],
                        }
                    ),
                    encoding="utf-8",
                )
                with self.assertRaisesRegex(ValueError, "Unsafe incremental archive entry path"):
                    verify_release_crypto.verify_release(manifest, tauri_conf)

                # Negative compressed_size
                (folder / "incremental.json").write_text(
                    json.dumps(
                        {
                            "version": "0.2.0",
                            "archive_size": len(packed),
                            "files": [
                                {
                                    "path": "myframe-desktop.exe",
                                    "offset": 0,
                                    "compressed_size": -1,
                                    "size": len(payload),
                                    "sha256": hashlib.sha256(payload).hexdigest(),
                                }
                            ],
                        }
                    ),
                    encoding="utf-8",
                )
                with self.assertRaisesRegex(ValueError, "Out-of-bounds archive slice"):
                    verify_release_crypto.verify_release(manifest, tauri_conf)

    def test_accept_wm_prices_handles_zero_per_trade_without_crashing(self) -> None:
        from tools import accept_wm_prices

        con = sqlite3.connect(":memory:")
        try:
            con.row_factory = sqlite3.Row
            con.execute(
                "CREATE TABLE price_quotes (slug TEXT, platform TEXT, fetched REAL, error TEXT, quote TEXT)"
            )
            con.execute(
                "CREATE TABLE price_observations (slug TEXT, platform TEXT, attempted REAL, error TEXT, algorithm TEXT)"
            )
            bad_quote = {
                "algorithm": accept_wm_prices.ALGORITHM,
                "price": 10.0,
                "sampleCount": 1,
                "samples": [
                    {
                        "sellerId": "s1",
                        "status": "ingame",
                        "platinum": 10,
                        "perTrade": 0,
                        "unitPrice": 10.0,
                    }
                ],
            }
            now = 1000.0
            con.execute(
                "INSERT INTO price_quotes VALUES (?, 'pc', ?, NULL, ?)",
                ("mesa_prime_blueprint", now - 10, json.dumps(bad_quote)),
            )
            con.execute(
                "INSERT INTO price_observations VALUES (?, 'pc', ?, NULL, ?)",
                ("mesa_prime_blueprint", now - 20, accept_wm_prices.ALGORITHM),
            )
            con.execute(
                "INSERT INTO price_observations VALUES (?, 'pc', ?, NULL, ?)",
                ("mesa_prime_blueprint", now - 10, accept_wm_prices.ALGORITHM),
            )
            catalog = {"items": [{"rewards": [{"id": "/Lotus/Mesa", "marketSlug": "mesa_prime_blueprint"}]}]}
            res = accept_wm_prices.audit(con, catalog, now, min_successes=2)
            self.assertFalse(res["passed"])
            self.assertEqual(res["evidenceValid"], 0)
        finally:
            con.close()


if __name__ == "__main__":
    unittest.main()
