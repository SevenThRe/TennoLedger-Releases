"""Standalone cryptographic verifier for signed TennoLedger release artifacts.

Verifies the exact same Minisign (Ed25519 + BLAKE2b-512) and incremental archive
invariants as the Rust updater tests without recompiling the debug desktop binary.
"""

from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import json
from pathlib import Path
from urllib.parse import urlparse

# RFC 8032 Ed25519 constants
_P = 2**255 - 19
_L = 2**252 + 27742317777372353535851937790883648493
_D = (-121665 * pow(121666, _P - 2, _P)) % _P
_I = pow(2, (_P - 1) // 4, _P)
_BY = (4 * pow(5, _P - 2, _P)) % _P
_BX_SQ = ((_BY * _BY - 1) * pow(_D * _BY * _BY + 1, _P - 2, _P)) % _P
_BX = pow(_BX_SQ, (_P + 3) // 8, _P)
if (_BX * _BX - _BX_SQ) % _P != 0:
    _BX = (_BX * _I) % _P
if _BX & 1:
    _BX = _P - _BX
_BASE = (_BX, _BY, 1, (_BX * _BY) % _P)
_IDENTITY = (0, 1, 1, 0)


def _point_add(
    p1: tuple[int, int, int, int], p2: tuple[int, int, int, int]
) -> tuple[int, int, int, int]:
    x1, y1, z1, t1 = p1
    x2, y2, z2, t2 = p2
    a = ((y1 - x1) * (y2 - x2)) % _P
    b = ((y1 + x1) * (y2 + x2)) % _P
    c = (2 * _D * t1 * t2) % _P
    d = (2 * z1 * z2) % _P
    e = (b - a) % _P
    f = (d - c) % _P
    g = (d + c) % _P
    h = (b + a) % _P
    return ((e * f) % _P, (g * h) % _P, (f * g) % _P, (e * h) % _P)


def _scalar_mult(k: int, point: tuple[int, int, int, int]) -> tuple[int, int, int, int]:
    acc = _IDENTITY
    addend = point
    while k > 0:
        if k & 1:
            acc = _point_add(acc, addend)
        addend = _point_add(addend, addend)
        k >>= 1
    return acc


def _decode_point(raw: bytes) -> tuple[int, int, int, int]:
    if len(raw) != 32:
        raise ValueError("Invalid Ed25519 point length")
    y = int.from_bytes(raw, "little")
    sign = y >> 255
    y &= (1 << 255) - 1
    if y >= _P:
        raise ValueError("Ed25519 y coordinate out of range")
    x2 = ((y * y - 1) * pow(_D * y * y + 1, _P - 2, _P)) % _P
    if x2 == 0:
        if sign:
            raise ValueError("Invalid Ed25519 sign bit for x=0")
        return (0, y, 1, 0)
    x = pow(x2, (_P + 3) // 8, _P)
    if (x * x - x2) % _P != 0:
        x = (x * _I) % _P
    if (x * x - x2) % _P != 0:
        raise ValueError("Point is not on Ed25519 curve")
    if (x & 1) != sign:
        x = _P - x
    return (x, y, 1, (x * y) % _P)


def _points_equal(
    p1: tuple[int, int, int, int], p2: tuple[int, int, int, int]
) -> bool:
    return (p1[0] * p2[2] - p2[0] * p1[2]) % _P == 0 and (
        p1[1] * p2[2] - p2[1] * p1[2]
    ) % _P == 0


def ed25519_verify(pubkey: bytes, message: bytes, signature: bytes) -> None:
    if len(pubkey) != 32 or len(signature) != 64:
        raise ValueError("Invalid Ed25519 key or signature size")
    r_bytes = signature[:32]
    s = int.from_bytes(signature[32:], "little")
    if s >= _L:
        raise ValueError("Ed25519 signature scalar out of range")
    a_point = _decode_point(pubkey)
    r_point = _decode_point(r_bytes)
    h = int.from_bytes(hashlib.sha512(r_bytes + pubkey + message).digest(), "little") % _L
    lhs = _scalar_mult(s, _BASE)
    rhs = _point_add(r_point, _scalar_mult(h, a_point))
    if not _points_equal(lhs, rhs):
        raise ValueError("Ed25519 signature verification failed")


def _decode_minisign_pubkey(b64_pubkey: str) -> tuple[bytes, bytes]:
    text = base64.b64decode(b64_pubkey.strip()).decode("utf-8")
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if len(lines) < 2 or not lines[0].startswith("untrusted comment:"):
        raise ValueError("Invalid minisign public key format")
    raw = base64.b64decode(lines[1])
    if len(raw) != 42 or raw[:2] != b"Ed":
        raise ValueError("Unsupported minisign public key algorithm or length")
    return raw[2:10], raw[10:42]


def _decode_minisign_sig(b64_sig: str) -> tuple[bytes, bytes, bytes, bytes, bytes]:
    text = base64.b64decode(b64_sig.strip()).decode("utf-8")
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if len(lines) < 4 or not lines[0].startswith("untrusted comment:"):
        raise ValueError("Invalid minisign signature format")
    sig_raw = base64.b64decode(lines[1])
    if len(sig_raw) != 74:
        raise ValueError("Invalid minisign signature payload length")
    alg = sig_raw[:2]
    if alg not in (b"Ed", b"ED"):
        raise ValueError(f"Unsupported minisign signature algorithm: {alg!r}")
    key_id = sig_raw[2:10]
    signature = sig_raw[10:74]
    if not lines[2].startswith("trusted comment:"):
        raise ValueError("Missing minisign trusted comment")
    trusted_comment = lines[2][len("trusted comment:") :].lstrip(" ").encode("utf-8")
    global_sig = base64.b64decode(lines[3])
    if len(global_sig) != 64:
        raise ValueError("Invalid minisign global signature length")
    return alg, key_id, signature, trusted_comment, global_sig


def verify_minisign_file(
    path: Path, b64_sig: str, b64_pubkey: str, *, flip_first_byte: bool = False
) -> None:
    pub_key_id, pubkey = _decode_minisign_pubkey(b64_pubkey)
    alg, sig_key_id, signature, trusted_comment, global_sig = _decode_minisign_sig(b64_sig)
    if pub_key_id != sig_key_id:
        raise ValueError("Minisign key ID mismatch")

    if alg == b"ED":
        hasher = hashlib.blake2b(digest_size=64)
        with path.open("rb") as fh:
            first = True
            while True:
                chunk = fh.read(4 * 1024 * 1024)
                if not chunk:
                    break
                if first and flip_first_byte:
                    chunk = bytes([chunk[0] ^ 1]) + chunk[1:]
                first = False
                hasher.update(chunk)
        msg = hasher.digest()
    else:
        data = path.read_bytes()
        if flip_first_byte and data:
            data = bytes([data[0] ^ 1]) + data[1:]
        msg = data

    ed25519_verify(pubkey, msg, signature)
    ed25519_verify(pubkey, signature + trusted_comment, global_sig)


_FORBIDDEN_SUFFIXES = {".key", ".db", ".sqlite3", ".dpapi", ".log"}


def _validate_archive_rel_path(rel: str) -> None:
    if (
        not rel
        or "\\" in rel
        or rel.startswith("/")
        or ":" in rel
        or any(part in {"", ".", ".."} for part in rel.split("/"))
    ):
        raise ValueError(f"Unsafe incremental archive entry path: {rel!r}")
    if Path(rel).suffix.lower() in _FORBIDDEN_SUFFIXES:
        raise ValueError(f"Forbidden file in incremental archive: {rel}")


def verify_release(manifest_path: Path, tauri_conf_path: Path) -> None:
    folder = manifest_path.parent
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    tauri_conf = json.loads(tauri_conf_path.read_text(encoding="utf-8"))
    pubkey = str(tauri_conf["plugins"]["updater"]["pubkey"])

    version = str(manifest.get("version") or "").strip()
    if not version:
        raise ValueError("Manifest version is empty")
    entry = manifest["platforms"]["windows-x86_64"]
    installer_sig = str(entry["signature"])
    installer_url = str(entry["url"])
    parsed_url = urlparse(installer_url)
    if parsed_url.scheme != "https":
        raise ValueError(f"Installer URL must use https: {installer_url}")
    filename = Path(parsed_url.path).name
    if not filename or filename in {".", ".."} or "/" in filename or "\\" in filename:
        raise ValueError(f"Invalid installer filename in URL: {installer_url}")
    installer_path = folder / filename
    if not installer_path.is_file():
        raise ValueError(f"Signed installer missing: {installer_path}")

    verify_minisign_file(installer_path, installer_sig, pubkey)
    try:
        verify_minisign_file(installer_path, installer_sig, pubkey, flip_first_byte=True)
    except ValueError:
        pass
    else:
        raise RuntimeError("Tampered installer unexpectedly passed verification")

    inc_json = folder / "incremental.json"
    archive_path = folder / "incremental.bin"
    if not inc_json.is_file():
        if archive_path.is_file():
            raise ValueError("incremental.bin present without incremental.json")
        return

    inc_sig_path = folder / "incremental.json.sig"
    if not inc_sig_path.is_file():
        raise ValueError(f"Missing incremental manifest signature: {inc_sig_path}")
    inc_sig = inc_sig_path.read_text(encoding="utf-8")
    verify_minisign_file(inc_json, inc_sig, pubkey)
    try:
        verify_minisign_file(inc_json, inc_sig, pubkey, flip_first_byte=True)
    except ValueError:
        pass
    else:
        raise RuntimeError("Tampered incremental.json unexpectedly passed verification")

    inc = json.loads(inc_json.read_text(encoding="utf-8"))
    inc_version = str(inc.get("version") or "").strip()
    if inc_version != version:
        raise ValueError(
            f"incremental.json version mismatch: expected {version!r}, got {inc_version!r}"
        )
    if not archive_path.is_file():
        raise ValueError(f"Missing incremental archive: {archive_path}")
    expected_size = int(inc["archive_size"])
    actual_size = archive_path.stat().st_size
    if expected_size < 0 or actual_size != expected_size:
        raise ValueError(
            f"incremental.bin size mismatch: expected {expected_size}, got {actual_size}"
        )
    seen_paths: set[str] = set()
    with archive_path.open("rb") as fh:
        for item in inc["files"]:
            rel = str(item.get("path") or "")
            _validate_archive_rel_path(rel)
            key = rel.lower()
            if key in seen_paths:
                raise ValueError(f"Duplicate incremental archive entry: {rel}")
            seen_paths.add(key)

            offset = int(item["offset"])
            compressed_size = int(item["compressed_size"])
            expected_raw_size = int(item["size"])
            if (
                offset < 0
                or compressed_size <= 0
                or expected_raw_size < 0
                or offset + compressed_size > actual_size
            ):
                raise ValueError(f"Out-of-bounds archive slice for {rel}")

            fh.seek(offset)
            packed = fh.read(compressed_size)
            if len(packed) != compressed_size:
                raise ValueError(f"Truncated archive slice for {rel}")
            raw = gzip.decompress(packed)
            if len(raw) != expected_raw_size:
                raise ValueError(f"Decompressed size mismatch for {rel}")
            digest = hashlib.sha256(raw).hexdigest()
            if digest != str(item["sha256"]).lower():
                raise ValueError(f"SHA-256 mismatch for {rel}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Verify signed TennoLedger release artifacts")
    parser.add_argument("--manifest", required=True, type=Path)
    parser.add_argument("--tauri-conf", required=True, type=Path)
    args = parser.parse_args()
    verify_release(args.manifest.resolve(), args.tauri_conf.resolve())
    print(f"Verified minisign signatures & archive integrity: {args.manifest.resolve()}")


if __name__ == "__main__":
    main()
