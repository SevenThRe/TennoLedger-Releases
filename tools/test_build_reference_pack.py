"""Unit tests for tools/build_reference_pack.py deterministic asset packer."""

import hashlib
import os
import pathlib
import tempfile
import unittest

from tools import build_reference_pack, build_resource_index, export_source


class TestBuildReferencePack(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.temp_dir.name)
        self.public = self.root / "public"
        (self.public / "reference" / "artwork").mkdir(parents=True)
        (self.public / "reference" / "ui").mkdir(parents=True)
        (self.public / "syndicates").mkdir(parents=True)
        (self.public / "qa").mkdir(parents=True)
        (self.public / "reference" / "artwork" / "wisp.png").write_bytes(b"\x89PNG-wisp-bytes")
        (self.public / "reference" / "ui" / "plat.png").write_bytes(b"\x89PNG-plat-bytes")
        (self.public / "syndicates" / "suda.png").write_bytes(b"\x89PNG-suda-bytes")
        # Non-reference files (e.g. qa/) must NOT be packed into reference-assets.pak
        (self.public / "qa" / "debug.png").write_bytes(b"qa-ignore")

    def tearDown(self) -> None:
        self.temp_dir.cleanup()

    def test_deterministic_pack_verify_and_reuse(self) -> None:
        out1 = self.root / "out1" / "reference-assets.pak"
        out2 = self.root / "out2" / "reference-assets.pak"

        r1 = build_reference_pack.build(self.public, out1, force=True)
        r2 = build_reference_pack.build(self.public, out2, force=True)
        self.assertEqual(r1["files"], 3)
        self.assertEqual(r2["files"], 3)
        self.assertFalse(r1["reused"])
        self.assertFalse(r2["reused"])
        self.assertEqual(
            hashlib.sha256(out1.read_bytes()).hexdigest(),
            hashlib.sha256(out2.read_bytes()).hexdigest(),
        )

        # Second build without force reuses existing up-to-date pack cleanly
        r_reused = build_reference_pack.build(self.public, out1, force=False)
        self.assertTrue(r_reused["reused"])

        # Full cryptographic verification against source directory passes
        verified = build_reference_pack.verify(out1, self.public)
        self.assertEqual(verified["files"], 3)

        # Tampering 1 payload byte fails verification
        corrupted = bytearray(out1.read_bytes())
        corrupted[-1] ^= 0xFF
        out1.write_bytes(bytes(corrupted))
        with self.assertRaisesRegex(ValueError, "Payload hash mismatch"):
            build_reference_pack.verify(out1, self.public)

    def test_rebuilds_when_same_size_file_changes_with_preserved_mtime(self) -> None:
        out = self.root / "out" / "reference-assets.pak"
        target = self.public / "reference" / "artwork" / "wisp.png"
        orig_mtime = target.stat().st_mtime
        r1 = build_reference_pack.build(self.public, out, force=False)
        self.assertFalse(r1["reused"])

        replacement = b"\x89PNG-wisp-EDIT!"
        self.assertEqual(len(replacement), len(b"\x89PNG-wisp-bytes"))
        target.write_bytes(replacement)
        os.utime(target, (orig_mtime, orig_mtime))

        r2 = build_reference_pack.build(self.public, out, force=False)
        self.assertFalse(r2["reused"])
        verified = build_reference_pack.verify(out, self.public)
        self.assertEqual(verified["files"], 3)

    def test_resource_index_normalizes_jpeg_and_export_source_includes_build_deps(self) -> None:
        self.assertEqual(build_resource_index.normalize_image_ext("/icon/foo.jpeg"), ".jpg")
        self.assertEqual(build_resource_index.normalize_image_ext("/icon/foo.JPEG"), ".jpg")
        self.assertEqual(build_resource_index.normalize_image_ext("/icon/foo.png"), ".png")
        self.assertEqual(build_resource_index.normalize_image_ext("/icon/foo.bmp"), ".png")

        selected = {p.relative_to(export_source.ROOT).as_posix() for p in export_source.selected()}
        for required in (
            "collector-rs/build-collector.ps1",
            "collector-rs/Cargo.toml",
            "tools/build_reference_pack.py",
            "tools/build_portable.py",
            "tools/import-msvc.ps1",
        ):
            self.assertIn(required, selected)

    def test_verify_rejects_malformed_index_and_traversal_paths(self) -> None:
        # 1. Truncated index entry raises ValueError (not struct.error)
        truncated = self.root / "truncated.pak"
        truncated.write_bytes(
            build_reference_pack.HEADER_STRUCT.pack(build_reference_pack.MAGIC, 1, 1) + b"\x05"
        )
        with self.assertRaisesRegex(ValueError, "Truncated reference pack index entry"):
            build_reference_pack.verify(truncated)

        # 2. Traversal path inside index is rejected
        bad_rel = b"../evil.png"
        payload = b"abc"
        index_len = 2 + len(bad_rel) + build_reference_pack.ENTRY_SPAN_STRUCT.size
        data_offset = build_reference_pack.HEADER_STRUCT.size + index_len
        traversal = self.root / "traversal.pak"
        traversal.write_bytes(
            build_reference_pack.HEADER_STRUCT.pack(build_reference_pack.MAGIC, 1, index_len)
            + build_reference_pack.ENTRY_PREFIX_STRUCT.pack(len(bad_rel))
            + bad_rel
            + build_reference_pack.ENTRY_SPAN_STRUCT.pack(data_offset, len(payload))
            + payload
        )
        with self.assertRaisesRegex(ValueError, "Invalid asset path"):
            build_reference_pack.verify(traversal)

        # 3. Case-insensitive duplicate entry is rejected
        rel_a = b"reference/a.png"
        rel_b = b"reference/A.png"
        index_len2 = (
            (2 + len(rel_a) + build_reference_pack.ENTRY_SPAN_STRUCT.size)
            + (2 + len(rel_b) + build_reference_pack.ENTRY_SPAN_STRUCT.size)
        )
        data_offset2 = build_reference_pack.HEADER_STRUCT.size + index_len2
        dup = self.root / "dup.pak"
        dup.write_bytes(
            build_reference_pack.HEADER_STRUCT.pack(build_reference_pack.MAGIC, 2, index_len2)
            + build_reference_pack.ENTRY_PREFIX_STRUCT.pack(len(rel_a))
            + rel_a
            + build_reference_pack.ENTRY_SPAN_STRUCT.pack(data_offset2, len(payload))
            + build_reference_pack.ENTRY_PREFIX_STRUCT.pack(len(rel_b))
            + rel_b
            + build_reference_pack.ENTRY_SPAN_STRUCT.pack(data_offset2, len(payload))
            + payload
        )
        with self.assertRaisesRegex(ValueError, "Duplicate entry"):
            build_reference_pack.verify(dup)


if __name__ == "__main__":
    unittest.main()
