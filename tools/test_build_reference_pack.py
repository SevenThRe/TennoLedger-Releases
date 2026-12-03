"""Unit tests for tools/build_reference_pack.py deterministic asset packer."""

import hashlib
import pathlib
import tempfile
import unittest

from tools import build_reference_pack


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
        self.assertFalse(r1["reused"])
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


if __name__ == "__main__":
    unittest.main()
