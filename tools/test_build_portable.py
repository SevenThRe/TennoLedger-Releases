"""Unit tests for tools/build_portable.py portable archive builder and verifier."""

import json
import pathlib
import tempfile
import unittest
import zipfile
from unittest import mock

from tools import build_incremental, build_portable


class TestBuildPortable(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.temp_dir.name)
        self.collector_dir = self.root / "desktop" / "src-tauri" / "collector-bin" / "myframe-collector"
        self.helper_dir = self.root / "desktop" / "src-tauri" / "helper-bin"
        self.diag_bin_dir = self.root / "desktop" / "src-tauri" / "src" / "bin"
        self.collector_dir.mkdir(parents=True)
        self.helper_dir.mkdir(parents=True)
        self.diag_bin_dir.mkdir(parents=True)
        (self.diag_bin_dir / "helper-probe.rs").write_text("fn main() {}\n", encoding="utf-8")
        self.exe = self.root / "myframe-desktop.exe"
        self.exe.write_bytes(b"MZ-fake-desktop-binary-v1")
        (self.collector_dir / "myframe-collector.exe").write_bytes(b"collector-payload")
        (self.helper_dir / "warframe-api-helper.exe").write_bytes(b"helper-payload")
        (self.helper_dir / "meta.json").write_text('{"ok":true}\n', encoding="utf-8")

    def tearDown(self) -> None:
        self.temp_dir.cleanup()

    def test_build_and_verify_match_incremental_manifest_and_exclude_user_data(self) -> None:
        out_dir = self.root / "out"
        with (
            mock.patch.object(build_portable, "ROOT", self.root),
            mock.patch.object(build_incremental, "ROOT", self.root),
        ):
            build_incremental.build(self.exe, out_dir, "0.2.0")
            info = build_portable.build(self.exe, out_dir, "0.2.0")
            verified = build_portable.verify(out_dir, "0.2.0", self.exe)

        self.assertEqual(info["archive"], "TennoLedger_0.2.0_x64-portable.zip")
        self.assertEqual(verified["files"], 6)
        zip_path = out_dir / "TennoLedger_0.2.0_x64-portable.zip"
        with zipfile.ZipFile(zip_path) as zf:
            names = set(zf.namelist())
            self.assertIn("myframe-desktop.exe", names)
            self.assertIn("portable", names)
            self.assertIn("PORTABLE-README.txt", names)
            self.assertIn("collector/myframe-collector.exe", names)
            self.assertIn("helper/warframe-api-helper.exe", names)
            self.assertFalse(any(n.lower().startswith("data/") or n.lower() == "data" for n in names))

    def test_build_refuses_overwrite_leaked_diagnostic_bins_and_secrets(self) -> None:
        out_dir = self.root / "out"
        with mock.patch.object(build_portable, "ROOT", self.root):
            build_portable.build(self.exe, out_dir, "0.2.0")
            with self.assertRaisesRegex(ValueError, "Preserve existing portable archive"):
                build_portable.build(self.exe, out_dir, "0.2.0")

            (self.helper_dir / "helper-probe.exe").write_bytes(b"diag-bin")
            with self.assertRaisesRegex(ValueError, "Diagnostic executable leaked"):
                build_portable.build(self.exe, self.root / "out2", "0.2.0")
            (self.helper_dir / "helper-probe.exe").unlink()

            (self.helper_dir / "leak.sqlite3").write_bytes(b"db")
            with self.assertRaisesRegex(ValueError, "Unexpected sensitive or runtime file"):
                build_portable.build(self.exe, self.root / "out3", "0.2.0")
            (self.helper_dir / "leak.sqlite3").unlink()

    def test_verify_detects_data_dir_leak_or_hash_divergence_from_incremental_manifest(self) -> None:
        out_dir = self.root / "out"
        with (
            mock.patch.object(build_portable, "ROOT", self.root),
            mock.patch.object(build_incremental, "ROOT", self.root),
        ):
            build_incremental.build(self.exe, out_dir, "0.2.0")
            build_portable.build(self.exe, out_dir, "0.2.0")

            # Tamper incremental.json hash -> divergence error
            inc_path = out_dir / "incremental.json"
            manifest = json.loads(inc_path.read_text(encoding="utf-8"))
            orig = manifest["files"][0]["sha256"]
            manifest["files"][0]["sha256"] = ("0" if orig[0] != "0" else "1") + orig[1:]
            inc_path.write_text(json.dumps(manifest), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "diverges from incremental.json"):
                build_portable.verify(out_dir, "0.2.0")
            manifest["files"][0]["sha256"] = orig
            inc_path.write_text(json.dumps(manifest), encoding="utf-8")

            # Inject a data/ file into the zip -> rejected
            zip_path = out_dir / "TennoLedger_0.2.0_x64-portable.zip"
            with zipfile.ZipFile(zip_path, "a") as zf:
                zf.writestr("data/user.txt", "should-not-exist")
            with self.assertRaisesRegex(ValueError, "must not include user data path"):
                build_portable.verify(out_dir, "0.2.0")

    def test_verify_rejects_zip_symlink_and_build_cleans_up_on_error(self) -> None:
        import stat

        out_dir = self.root / "out-sym"
        with mock.patch.object(build_portable, "ROOT", self.root):
            build_portable.build(self.exe, out_dir, "0.2.0")
            zip_path = out_dir / "TennoLedger_0.2.0_x64-portable.zip"
            with zipfile.ZipFile(zip_path, "a") as zf:
                info = zipfile.ZipInfo("helper/escape-link")
                info.external_attr = (stat.S_IFLNK | 0o777) << 16
                zf.writestr(info, "../../outside.txt")
            with self.assertRaisesRegex(ValueError, "Symlink not allowed"):
                build_portable.verify(out_dir, "0.2.0")

        out_fail = self.root / "out-fail"
        with (
            mock.patch.object(build_portable, "ROOT", self.root),
            mock.patch.object(build_portable, "_write_file", side_effect=OSError("disk full")),
        ):
            with self.assertRaises(OSError):
                build_portable.build(self.exe, out_fail, "0.2.0")
        self.assertFalse((out_fail / "TennoLedger_0.2.0_x64-portable.zip").exists())
        self.assertEqual(list(out_fail.glob("*.tmp")), [])


if __name__ == "__main__":
    unittest.main()
