"""Build and verify the self-contained Windows portable archive for TennoLedger."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import stat
import tempfile
import zipfile
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VERSION_RE = re.compile(r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$")
FIXED_ZIP_TIME = (2026, 1, 1, 0, 0, 0)
FORBIDDEN_SUFFIXES = {".key", ".db", ".sqlite3", ".dpapi", ".log"}
REQUIRED_ENTRIES = {
    "myframe-desktop.exe",
    "portable",
    "PORTABLE-README.txt",
    "collector/myframe-collector.exe",
    "helper/warframe-api-helper.exe",
}

PORTABLE_MARKER_TEXT = (
    "TennoLedger Portable Mode Marker\n"
    "Keep this file next to myframe-desktop.exe to store all application data and WebView2 state in ./data.\n"
    "保留此文件可启用便携模式：所有数据库、日志、主题与 WebView2 缓存均保存在同级 data 目录中。\n"
)


def archive_name(version: str) -> str:
    if not VERSION_RE.match(version):
        raise ValueError(f"Invalid semantic version: {version}")
    return f"TennoLedger_{version}_x64-portable.zip"


def portable_readme_text(version: str) -> str:
    return (
        f"TennoLedger {version} (Windows x64 Portable / 便携版)\n"
        "============================================================\n\n"
        "[中文说明]\n"
        "1. 使用方式：将本压缩包完整解压到任意具有写入权限的文件夹（避免解压到 Program Files），\n"
        "   双击 myframe-desktop.exe 即可运行，无需安装。\n"
        "2. 数据存放：由于同级目录包含 portable 标记文件，所有数据库、设置、日志、主题、待办\n"
        "   以及 WebView2 缓存（含界面偏好与本地存储）均保存在当前目录的 data\\ 文件夹中，\n"
        "   不会写入 C 盘 AppData 或用户目录。\n"
        "3. 更新方式：\n"
        "   - 自动原地增量更新：启动时只下载发生变化的程序或依赖文件并原地替换，\n"
        "     自动保留 portable 标记与 data\\ 中的全部数据，不会回退运行安装版。\n"
        "   - 手动覆盖升级：新版便携压缩包不包含 data\\ 目录，直接解压覆盖到旧目录即可保留数据。\n"
        "4. 跨设备迁移：将整个便携文件夹（或其中的 data\\ 目录）拷贝到其他位置即可迁移。\n"
        "   注意：warframe.market 会话与 AI API 密钥使用 Windows DPAPI 绑定当前系统用户加密，\n"
        "   更换电脑或 Windows 账户后需重新登录/填写密钥。\n"
        "5. 彻底卸载：关闭程序后直接删除整个便携文件夹即可，无 C 盘残留。\n\n"
        "[English]\n"
        "1. Usage: Extract all files into any writable folder (do not extract into Program Files) and\n"
        "   launch myframe-desktop.exe.\n"
        "2. Data storage: The adjacent `portable` marker stores all databases, logs, themes, caches,\n"
        "   and WebView2 storage inside ./data without writing to %APPDATA% or %LOCALAPPDATA%.\n"
        "3. Updates: In-place signed incremental updates preserve `portable` and ./data and never fall\n"
        "   back to the NSIS installer. Manual upgrades can also extract a new portable zip over this\n"
        "   folder without overwriting ./data.\n"
        "4. Portability note: Saved warframe.market sessions and AI API keys are protected with Windows\n"
        "   DPAPI per user; sign in again after moving to another PC or Windows user.\n"
        "5. Removal: Close the app and delete this folder.\n"
    )


def diagnostic_executables() -> set[str]:
    bin_dir = ROOT / "desktop" / "src-tauri" / "src" / "bin"
    if not bin_dir.is_dir():
        return set()
    return {f"{p.stem}.exe".lower() for p in bin_dir.glob("*.rs")}


def _validate_rel_path(rel: str, diag_bins: set[str]) -> None:
    if (
        not rel
        or "\\" in rel
        or rel.startswith("/")
        or ":" in rel
        or any(part in {"", ".", ".."} for part in rel.split("/"))
    ):
        raise ValueError(f"Invalid archive entry path: {rel}")
    lower = rel.lower()
    if lower == "data" or lower.startswith("data/"):
        raise ValueError(f"Portable archive must not include user data path: {rel}")
    name = rel.rsplit("/", 1)[-1].lower()
    if name in diag_bins:
        raise ValueError(f"Diagnostic executable leaked into portable archive: {rel}")
    if Path(rel).suffix.lower() in FORBIDDEN_SUFFIXES:
        raise ValueError(f"Unexpected sensitive or runtime file in portable archive: {rel}")


def _write_bytes(zf: zipfile.ZipFile, rel: str, payload: bytes) -> str:
    info = zipfile.ZipInfo(filename=rel, date_time=FIXED_ZIP_TIME)
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = 0o644 << 16
    zf.writestr(info, payload, compress_type=zipfile.ZIP_DEFLATED, compresslevel=3)
    return hashlib.sha256(payload).hexdigest()


def _write_file(zf: zipfile.ZipFile, rel: str, path: Path) -> str:
    if path.is_symlink():
        raise ValueError(f"Symlink not allowed in portable archive: {rel}")
    if not path.is_file():
        raise ValueError(f"Missing portable payload file: {path}")
    # Store pre-compressed .pak imagery without redundant deflate pass; stream to keep RAM low.
    if path.suffix.lower() == ".pak":
        info = zipfile.ZipInfo(filename=rel, date_time=FIXED_ZIP_TIME)
        info.compress_type = zipfile.ZIP_STORED
        info.external_attr = 0o644 << 16
        hasher = hashlib.sha256()
        with zf.open(info, mode="w", force_zip64=True) as dst, path.open("rb") as src:
            while True:
                chunk = src.read(1024 * 1024)
                if not chunk:
                    break
                hasher.update(chunk)
                dst.write(chunk)
        return hasher.hexdigest()
    return _write_bytes(zf, rel, path.read_bytes())


def build(exe: Path, output: Path, version: str) -> dict[str, object]:
    name = archive_name(version)
    dest = output / name
    if dest.exists():
        raise ValueError(f"Preserve existing portable archive: {dest}")
    if exe.is_symlink() or not exe.is_file():
        raise ValueError(f"Invalid desktop executable: {exe}")

    diag_bins = diagnostic_executables()
    files: list[tuple[str, Path]] = [("myframe-desktop.exe", exe)]
    for folder, prefix in [
        ("desktop/src-tauri/collector-bin/myframe-collector", "collector"),
        ("desktop/src-tauri/helper-bin", "helper"),
    ]:
        root = ROOT / folder
        if not root.is_dir():
            raise ValueError(f"Missing bundled dependency {folder}")
        for path in sorted(root.rglob("*")):
            if path.is_symlink():
                raise ValueError(f"Symlink not allowed in bundled dependency: {path}")
            if path.is_file():
                rel = f"{prefix}/{path.relative_to(root).as_posix()}"
                files.append((rel, path))

    validated_files: list[tuple[str, Path]] = []
    seen: set[str] = set()
    for rel, path in files:
        _validate_rel_path(rel, diag_bins)
        if path.is_symlink() or not path.is_file():
            raise ValueError(f"Invalid portable payload file: {rel}")
        key = rel.lower()
        if key in seen:
            raise ValueError(f"Duplicate portable archive entry: {rel}")
        seen.add(key)
        validated_files.append((rel, path))

    generated_files = [
        ("portable", PORTABLE_MARKER_TEXT),
        ("PORTABLE-README.txt", portable_readme_text(version)),
    ]
    for rel, _ in generated_files:
        _validate_rel_path(rel, diag_bins)
        key = rel.lower()
        if key in seen:
            raise ValueError(f"Duplicate portable archive entry: {rel}")
        seen.add(key)

    output.mkdir(parents=True, exist_ok=True)
    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(dir=output, prefix=".portable-", suffix=".zip.tmp", delete=False) as fh:
            tmp_path = Path(fh.name)
        with zipfile.ZipFile(tmp_path, mode="w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
            for rel, path in validated_files:
                _write_file(zf, rel, path)
            for rel, text in generated_files:
                _write_bytes(zf, rel, text.encode("utf-8"))
        if dest.exists():
            raise ValueError(f"Preserve existing portable archive: {dest}")
        os.replace(tmp_path, dest)
        tmp_path = None
    finally:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)

    with dest.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    return {
        "version": version,
        "archive": name,
        "files": len(seen),
        "bytes": dest.stat().st_size,
        "sha256": digest,
    }


def verify(folder: Path, version: str, exe: Path | None = None) -> dict[str, object]:
    name = archive_name(version)
    archive_path = folder / name
    if not archive_path.is_file():
        raise ValueError(f"Missing portable archive: {archive_path}")

    diag_bins = diagnostic_executables()
    hashes: dict[str, tuple[str, int]] = {}

    # Single-pass streaming verification: ZipFile.open() validates each member's CRC32
    # while hashing in 1 MiB chunks, eliminating a redundant testzip() decompression pass.
    with zipfile.ZipFile(archive_path, mode="r") as zf:
        for info in zf.infolist():
            if stat.S_ISLNK(info.external_attr >> 16):
                raise ValueError(f"Symlink not allowed in portable archive: {info.filename}")
            if info.is_dir():
                rel = info.filename.rstrip("/")
                _validate_rel_path(rel, diag_bins)
                continue
            rel = info.filename
            _validate_rel_path(rel, diag_bins)
            key = rel.lower()
            if key in hashes:
                raise ValueError(f"Duplicate archive entry: {rel}")
            hasher = hashlib.sha256()
            total = 0
            try:
                with zf.open(info, "r") as stream:
                    while True:
                        chunk = stream.read(1024 * 1024)
                        if not chunk:
                            break
                        hasher.update(chunk)
                        total += len(chunk)
            except (zipfile.BadZipFile, zlib.error) as exc:
                raise ValueError(f"Corrupted zip entry: {rel}") from exc
            hashes[key] = (hasher.hexdigest(), total)

    missing = sorted(req for req in REQUIRED_ENTRIES if req.lower() not in hashes)
    if missing:
        raise ValueError(f"Missing required portable entries: {', '.join(missing)}")

    if exe is not None:
        with exe.open("rb") as stream:
            exe_hash = hashlib.file_digest(stream, "sha256").hexdigest()
        if hashes["myframe-desktop.exe"][0] != exe_hash:
            raise ValueError("Portable executable hash does not match expected binary")

    inc_manifest_path = folder / "incremental.json"
    if inc_manifest_path.is_file():
        manifest = json.loads(inc_manifest_path.read_text(encoding="utf-8"))
        if manifest.get("version") != version:
            raise ValueError("Portable archive version does not match incremental.json")
        managed_in_zip = {
            k: v
            for k, v in hashes.items()
            if k == "myframe-desktop.exe" or k.startswith("collector/") or k.startswith("helper/")
        }
        managed_in_manifest = {
            entry["path"].lower(): (entry["sha256"], int(entry["size"]))
            for entry in manifest.get("files", [])
        }
        if managed_in_zip != managed_in_manifest:
            zip_only = sorted(set(managed_in_zip) - set(managed_in_manifest))
            manifest_only = sorted(set(managed_in_manifest) - set(managed_in_zip))
            mismatched = sorted(
                k for k in set(managed_in_zip) & set(managed_in_manifest) if managed_in_zip[k] != managed_in_manifest[k]
            )
            raise ValueError(
                f"Portable archive diverges from incremental.json "
                f"(zip_only={zip_only[:5]}, manifest_only={manifest_only[:5]}, mismatched={mismatched[:5]})"
            )

    return {
        "version": version,
        "archive": name,
        "files": len(hashes),
        "bytes": archive_path.stat().st_size,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--exe", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    if args.verify:
        result = verify(args.output, args.version, args.exe)
    else:
        if args.exe is None:
            raise ValueError("--exe is required when building portable archive")
        result = build(args.exe, args.output, args.version)
    print(json.dumps(result))


if __name__ == "__main__":
    main()
