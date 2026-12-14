"""Unit tests for tools/build_incremental.py archive builder and verifier."""

import hashlib
import json
import pathlib
import tempfile
import unittest
from unittest import mock

from tools import build_incremental


class TestBuildIncremental(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.temp_dir.name)
        self.collector_dir = self.root / "desktop" / "src-tauri" / "collector-bin" / "myframe-collector"
        self.helper_dir = self.root / "desktop" / "src-tauri" / "helper-bin"
        self.collector_dir.mkdir(parents=True)
        self.helper_dir.mkdir(parents=True)
        self.exe = self.root / "myframe-desktop.exe"
        self.exe.write_bytes(b"MZ-fake-desktop-binary-v1")
        (self.collector_dir / "worker.exe").write_bytes(b"duplicate-payload-bytes")
        (self.helper_dir / "helper.exe").write_bytes(b"duplicate-payload-bytes")
        (self.helper_dir / "meta.json").write_text('{"ok":true}\n', encoding="utf-8")

    def tearDown(self) -> None:
        self.temp_dir.cleanup()

    def test_build_deduplicates_identical_files_and_verify_passes(self) -> None:
        out_dir = self.root / "out"
        with mock.patch.object(build_incremental, "ROOT", self.root):
            manifest = build_incremental.build(self.exe, out_dir, "0.2.0")

        self.assertEqual(manifest["schema"], 1)
        self.assertEqual(manifest["version"], "0.2.0")
        by_path = {entry["path"]: entry for entry in manifest["files"]}
        self.assertEqual(
            set(by_path.keys()),
            {"myframe-desktop.exe", "collector/worker.exe", "helper/helper.exe", "helper/meta.json"},
        )
        # Identical payloads share the same offset and compressed slice in incremental.bin.
        self.assertEqual(by_path["collector/worker.exe"]["offset"], by_path["helper/helper.exe"]["offset"])
        self.assertEqual(
            by_path["collector/worker.exe"]["compressed_size"],
            by_path["helper/helper.exe"]["compressed_size"],
        )
        expected_hash = hashlib.sha256(b"MZ-fake-desktop-binary-v1").hexdigest()
        self.assertEqual(by_path["myframe-desktop.exe"]["sha256"], expected_hash)

        verified = build_incremental.verify(out_dir)
        self.assertEqual(verified["archive_size"], (out_dir / "incremental.bin").stat().st_size)

    def test_verify_detects_tampered_archive_size_and_payload_hash(self) -> None:
        out_dir = self.root / "out"
        with mock.patch.object(build_incremental, "ROOT", self.root):
            build_incremental.build(self.exe, out_dir, "0.2.0")

        manifest_path = out_dir / "incremental.json"
        bin_path = out_dir / "incremental.bin"

        # Tamper manifest hash -> Expanded hash mismatch
        bad_manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        orig_hash = bad_manifest["files"][0]["sha256"]
        bad_manifest["files"][0]["sha256"] = ("0" if orig_hash[0] != "0" else "1") + orig_hash[1:]
        manifest_path.write_text(json.dumps(bad_manifest), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Expanded hash mismatch"):
            build_incremental.verify(out_dir)

        # Restore hash, then append 1 trailing byte -> Archive length mismatch
        bad_manifest["files"][0]["sha256"] = orig_hash
        manifest_path.write_text(json.dumps(bad_manifest), encoding="utf-8")
        with bin_path.open("ab") as fh:
            fh.write(b"\x00")
        with self.assertRaisesRegex(ValueError, "Archive length mismatch"):
            build_incremental.verify(out_dir)

    def test_build_refuses_overwrite_secret_files_and_missing_dirs(self) -> None:
        out_dir = self.root / "out"
        out_dir.mkdir()
        (out_dir / "incremental.json").write_text("{}", encoding="utf-8")
        with mock.patch.object(build_incremental, "ROOT", self.root):
            with self.assertRaisesRegex(ValueError, "Preserve existing"):
                build_incremental.build(self.exe, out_dir, "0.2.0")

        # Forbidden extension in bundled dependency folder
        (self.helper_dir / "leak.dpapi").write_bytes(b"secret")
        out_dir2 = self.root / "out2"
        with mock.patch.object(build_incremental, "ROOT", self.root):
            with self.assertRaisesRegex(ValueError, "Unexpected dependency file"):
                build_incremental.build(self.exe, out_dir2, "0.2.0")
        (self.helper_dir / "leak.dpapi").unlink()

        # Missing dependency folder
        missing_root = self.root / "empty-root"
        missing_root.mkdir()
        with mock.patch.object(build_incremental, "ROOT", missing_root):
            with self.assertRaisesRegex(ValueError, "Missing bundled dependency"):
                build_incremental.build(self.exe, self.root / "out3", "0.2.0")

    def test_verify_rejects_unsafe_paths_and_out_of_bounds_slices(self) -> None:
        out_dir = self.root / "out"
        with mock.patch.object(build_incremental, "ROOT", self.root):
            build_incremental.build(self.exe, out_dir, "0.2.0")

        manifest_path = out_dir / "incremental.json"
        orig = json.loads(manifest_path.read_text(encoding="utf-8"))

        # Path traversal
        bad_path = json.loads(json.dumps(orig))
        bad_path["files"][0]["path"] = "../escape.exe"
        manifest_path.write_text(json.dumps(bad_path), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Unsafe incremental archive entry path"):
            build_incremental.verify(out_dir)

        # Case-insensitive duplicate entry
        dup = json.loads(json.dumps(orig))
        dup["files"].append({**dup["files"][0], "path": "MYFRAME-DESKTOP.EXE"})
        manifest_path.write_text(json.dumps(dup), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Duplicate incremental archive entry"):
            build_incremental.verify(out_dir)

        # Negative compressed_size (would otherwise read to EOF via archive.read(-1))
        neg_slice = json.loads(json.dumps(orig))
        neg_slice["files"][0]["compressed_size"] = -1
        manifest_path.write_text(json.dumps(neg_slice), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Archive slice out of bounds"):
            build_incremental.verify(out_dir)

        # Out-of-bounds offset + compressed_size
        oob_slice = json.loads(json.dumps(orig))
        oob_slice["files"][0]["offset"] = orig["archive_size"]
        manifest_path.write_text(json.dumps(oob_slice), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Archive slice out of bounds"):
            build_incremental.verify(out_dir)

    def test_build_cleans_up_partial_artifacts_on_error(self) -> None:
        out_dir = self.root / "out-fail"
        with (
            mock.patch.object(build_incremental, "ROOT", self.root),
            mock.patch.object(build_incremental.shutil, "copyfileobj", side_effect=OSError("disk full")),
        ):
            with self.assertRaises(OSError):
                build_incremental.build(self.exe, out_dir, "0.2.0")

        self.assertFalse((out_dir / "incremental.bin").exists())
        self.assertFalse((out_dir / "incremental.json").exists())
        self.assertEqual(list(out_dir.glob("*.tmp")), [])


if __name__ == "__main__":
    unittest.main()
