"""Build and verify the deterministic read-only reference artwork pack (TLPK0001).

Externalizes immutable static images (desktop/public/reference and desktop/public/syndicates)
out of myframe-desktop.exe into desktop/src-tauri/helper-bin/reference-assets.pak so
incremental updates skip unchanged artwork (~248 MB) and only transfer the slim binary (~15 MB).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import struct
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MAGIC = b"TLPK0001"
DEFAULT_OUTPUT = ROOT / "desktop" / "src-tauri" / "helper-bin" / "reference-assets.pak"
PACK_SUBDIRS = ("reference", "syndicates")
HEADER_STRUCT = struct.Struct("<8sII")
ENTRY_PREFIX_STRUCT = struct.Struct("<H")
ENTRY_SPAN_STRUCT = struct.Struct("<QI")
MAX_ENTRY_SIZE = 256 * 1024 * 1024


def collect_sources(public_dir: Path) -> list[tuple[str, Path, int]]:
    entries: list[tuple[str, Path, int]] = []
    seen: set[str] = set()
    for subdir in PACK_SUBDIRS:
        base = public_dir / subdir
        if not base.is_dir():
            continue
        for path in sorted(base.rglob("*")):
            if path.is_symlink():
                raise ValueError(f"Symlink not allowed in reference assets: {path}")
            if not path.is_file():
                continue
            rel = path.relative_to(public_dir).as_posix()
            if "\\" in rel or rel.startswith("/") or ".." in rel.split("/"):
                raise ValueError(f"Invalid asset path: {rel}")
            key = rel.lower()
            if key in seen:
                raise ValueError(f"Duplicate asset path: {rel}")
            seen.add(key)
            size = path.stat().st_size
            if size > MAX_ENTRY_SIZE:
                raise ValueError(f"Asset exceeds max size ({size} bytes): {rel}")
            entries.append((rel, path, size))
    entries.sort(key=lambda item: item[0].encode("utf-8"))
    if not entries:
        raise ValueError(f"No reference assets found under {public_dir} ({', '.join(PACK_SUBDIRS)})")
    return entries


def _is_pack_up_to_date(output: Path, entries: list[tuple[str, Path, int]]) -> bool:
    """Verify existing pack matches exact paths, sizes, and payload bytes."""
    if not output.is_file() or output.is_symlink():
        return False
    try:
        out_mtime = output.stat().st_mtime
        for _, path, _ in entries:
            if path.stat().st_mtime > out_mtime:
                return False
        with output.open("rb") as fh:
            raw_header = fh.read(HEADER_STRUCT.size)
            if len(raw_header) != HEADER_STRUCT.size:
                return False
            magic, count, index_len = HEADER_STRUCT.unpack(raw_header)
            if magic != MAGIC or count != len(entries):
                return False
            index_blob = fh.read(index_len)
            if len(index_blob) != index_len:
                return False
            pos = 0
            expected_offset = HEADER_STRUCT.size + index_len
            for rel, _, size in entries:
                if pos + 2 > index_len:
                    return False
                (path_len,) = ENTRY_PREFIX_STRUCT.unpack_from(index_blob, pos)
                pos += 2
                if pos + path_len + ENTRY_SPAN_STRUCT.size > index_len:
                    return False
                stored_rel = index_blob[pos : pos + path_len].decode("utf-8")
                pos += path_len
                offset, length = ENTRY_SPAN_STRUCT.unpack_from(index_blob, pos)
                pos += ENTRY_SPAN_STRUCT.size
                if stored_rel != rel or offset != expected_offset or length != size:
                    return False
                expected_offset += size
            if pos != index_len or output.stat().st_size != expected_offset:
                return False
            for _, src_path, size in entries:
                remaining = size
                with src_path.open("rb") as src_fh:
                    while remaining > 0:
                        chunk_size = min(1024 * 1024, remaining)
                        src_chunk = src_fh.read(chunk_size)
                        pack_chunk = fh.read(chunk_size)
                        if len(src_chunk) != chunk_size or src_chunk != pack_chunk:
                            return False
                        remaining -= chunk_size
                    if src_fh.read(1):
                        return False
            return True
    except Exception:
        return False


def build(public_dir: Path, output: Path, *, force: bool = False) -> dict[str, object]:
    entries = collect_sources(public_dir)
    if not force and _is_pack_up_to_date(output, entries):
        return {
            "path": str(output),
            "files": len(entries),
            "bytes": output.stat().st_size,
            "reused": True,
        }

    # Pre-calculate exact index byte length so every payload offset is deterministic.
    encoded_paths = [rel.encode("utf-8") for rel, _, _ in entries]
    for path_bytes in encoded_paths:
        if len(path_bytes) == 0 or len(path_bytes) > 65535:
            raise ValueError("Asset path length out of u16 bounds")
    index_len = sum(2 + len(b) + ENTRY_SPAN_STRUCT.size for b in encoded_paths)
    data_start = HEADER_STRUCT.size + index_len

    index_buf = bytearray(index_len)
    pos = 0
    cursor = data_start
    for path_bytes, (_, _, size) in zip(encoded_paths, entries):
        ENTRY_PREFIX_STRUCT.pack_into(index_buf, pos, len(path_bytes))
        pos += 2
        index_buf[pos : pos + len(path_bytes)] = path_bytes
        pos += len(path_bytes)
        ENTRY_SPAN_STRUCT.pack_into(index_buf, pos, cursor, size)
        pos += ENTRY_SPAN_STRUCT.size
        cursor += size
    assert pos == index_len

    output.parent.mkdir(parents=True, exist_ok=True)
    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(dir=output.parent, prefix=".refpack-", suffix=".tmp", delete=False) as out:
            tmp_path = Path(out.name)
            out.write(HEADER_STRUCT.pack(MAGIC, len(entries), index_len))
            out.write(index_buf)
            for _, src_path, expected_size in entries:
                written = 0
                with src_path.open("rb") as incoming:
                    while True:
                        chunk = incoming.read(1024 * 1024)
                        if not chunk:
                            break
                        out.write(chunk)
                        written += len(chunk)
                if written != expected_size:
                    raise ValueError(f"Asset changed during packing: {src_path}")
        os.replace(tmp_path, output)
        tmp_path = None
    finally:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)

    return {
        "path": str(output),
        "files": len(entries),
        "bytes": output.stat().st_size,
        "reused": False,
    }


def verify(pack_path: Path, public_dir: Path | None = None) -> dict[str, object]:
    if not pack_path.is_file() or pack_path.is_symlink():
        raise ValueError(f"Missing reference pack: {pack_path}")
    file_size = pack_path.stat().st_size
    with pack_path.open("rb") as fh:
        raw_header = fh.read(HEADER_STRUCT.size)
        if len(raw_header) != HEADER_STRUCT.size:
            raise ValueError("Truncated reference pack header")
        magic, count, index_len = HEADER_STRUCT.unpack(raw_header)
        if magic != MAGIC:
            raise ValueError("Invalid reference pack magic")
        if count == 0 or index_len == 0 or HEADER_STRUCT.size + index_len > file_size:
            raise ValueError("Invalid reference pack index bounds")
        index_blob = fh.read(index_len)
        if len(index_blob) != index_len:
            raise ValueError("Truncated reference pack index")

        pos = 0
        entries: dict[str, tuple[int, int]] = {}
        seen_lower: set[str] = set()
        for _ in range(count):
            if pos + ENTRY_PREFIX_STRUCT.size > index_len:
                raise ValueError("Truncated reference pack index entry")
            (path_len,) = ENTRY_PREFIX_STRUCT.unpack_from(index_blob, pos)
            pos += ENTRY_PREFIX_STRUCT.size
            if path_len == 0 or pos + path_len + ENTRY_SPAN_STRUCT.size > index_len:
                raise ValueError("Truncated reference pack index entry")
            rel = index_blob[pos : pos + path_len].decode("utf-8")
            pos += path_len
            if (
                not rel
                or "\\" in rel
                or rel.startswith("/")
                or ":" in rel
                or any(part in {"", ".", ".."} for part in rel.split("/"))
            ):
                raise ValueError(f"Invalid asset path in reference pack: {rel}")
            offset, length = ENTRY_SPAN_STRUCT.unpack_from(index_blob, pos)
            pos += ENTRY_SPAN_STRUCT.size
            if offset < HEADER_STRUCT.size + index_len or offset + length > file_size:
                raise ValueError(f"Out-of-bounds entry in reference pack: {rel}")
            rel_key = rel.lower()
            if rel in entries or rel_key in seen_lower:
                raise ValueError(f"Duplicate entry in reference pack: {rel}")
            seen_lower.add(rel_key)
            entries[rel] = (offset, length)
        if pos != index_len:
            raise ValueError("Trailing bytes in reference pack index")

        if public_dir is not None:
            expected = collect_sources(public_dir)
            if len(expected) != len(entries):
                raise ValueError(f"Entry count mismatch: expected {len(expected)}, got {len(entries)}")
            for rel, src_path, size in expected:
                if rel not in entries:
                    raise ValueError(f"Missing entry in reference pack: {rel}")
                offset, length = entries[rel]
                if length != size:
                    raise ValueError(f"Size mismatch for {rel}: expected {size}, got {length}")
                fh.seek(offset)
                packed_hash = hashlib.sha256(fh.read(length)).hexdigest()
                with src_path.open("rb") as src_fh:
                    src_hash = hashlib.file_digest(src_fh, "sha256").hexdigest()
                if packed_hash != src_hash:
                    raise ValueError(f"Payload hash mismatch for {rel}")

    return {"path": str(pack_path), "files": len(entries), "bytes": file_size}


def main() -> None:
    parser = argparse.ArgumentParser(description="Build or verify helper/reference-assets.pak")
    parser.add_argument("--public-dir", type=Path, default=ROOT / "desktop" / "public")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    result = (
        verify(args.output, args.public_dir if args.public_dir.is_dir() else None)
        if args.verify
        else build(args.public_dir, args.output, force=args.force)
    )
    print(json.dumps(result))


if __name__ == "__main__":
    main()
