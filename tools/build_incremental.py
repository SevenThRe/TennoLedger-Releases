"""Build a signed-manifest-ready range archive from the actual installed file set."""
import argparse
import gzip
import hashlib
import io
import json
import os
import shutil
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FORBIDDEN_SUFFIXES = {'.key', '.db', '.sqlite3', '.dpapi', '.log'}


def _validate_rel_path(rel: str) -> None:
    if (
        not rel
        or '\\' in rel
        or rel.startswith('/')
        or ':' in rel
        or any(part in {'', '.', '..'} for part in rel.split('/'))
    ):
        raise ValueError(f'Unsafe incremental archive entry path: {rel}')
    if Path(rel).suffix.lower() in FORBIDDEN_SUFFIXES:
        raise ValueError('Unexpected dependency file ' + rel)


def build(exe, output, version):
    if any((output / n).exists() for n in ('incremental.json', 'incremental.bin')):
        raise ValueError('Preserve existing incremental candidate')
    if exe.is_symlink() or not exe.is_file():
        raise ValueError(f'Invalid desktop executable: {exe}')
    files = [('myframe-desktop.exe', exe)]
    for folder, prefix in [
        ('desktop/src-tauri/collector-bin/myframe-collector', 'collector'),
        ('desktop/src-tauri/helper-bin', 'helper'),
    ]:
        root = ROOT / folder
        if not root.is_dir():
            raise ValueError('Missing bundled dependency ' + folder)
        for p in sorted(root.rglob('*')):
            if p.is_symlink():
                raise ValueError('Unexpected dependency file ' + prefix + '/' + p.relative_to(root).as_posix())
            if p.is_file():
                files.append((prefix + '/' + p.relative_to(root).as_posix(), p))
    seen_paths: set[str] = set()
    for rel, path in files:
        if path.is_symlink():
            raise ValueError('Unexpected dependency file ' + rel)
        _validate_rel_path(rel)
        key = rel.lower()
        if key in seen_paths:
            raise ValueError('Duplicate dependency file ' + rel)
        seen_paths.add(key)
    entries = []
    seen = {}
    output.mkdir(parents=True, exist_ok=True)
    tmp_bin: Path | None = None
    tmp_json: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(dir=output, prefix='.incremental-', suffix='.bin.tmp', delete=False) as archive:
            tmp_bin = Path(archive.name)
            for rel, path in files:
                with path.open('rb') as f:
                    digest = hashlib.file_digest(f, 'sha256').hexdigest()
                if digest not in seen:
                    offset = archive.tell()
                    # .pak archives contain pre-compressed PNG/JPG/WebP imagery; level 1 keeps 100% gzip
                    # compatibility with older clients while avoiding wasted CPU time during release builds.
                    level = 1 if path.suffix.lower() == '.pak' else 6
                    with gzip.GzipFile(fileobj=archive, mode='wb', filename='', mtime=0, compresslevel=level) as packed:
                        with path.open('rb') as incoming:
                            shutil.copyfileobj(incoming, packed, length=1024 * 1024)
                    seen[digest] = (offset, archive.tell() - offset)
                offset, length = seen[digest]
                entries.append(
                    dict(path=rel, sha256=digest, size=path.stat().st_size, compressed_size=length, offset=offset)
                )
            size = archive.tell()
        manifest = dict(schema=1, version=version, archive_size=size, files=entries)
        manifest_bytes = (json.dumps(manifest, ensure_ascii=False, separators=(',', ':')) + '\n').encode('utf-8')
        with tempfile.NamedTemporaryFile(dir=output, prefix='.incremental-', suffix='.json.tmp', delete=False) as jf:
            tmp_json = Path(jf.name)
            jf.write(manifest_bytes)
        if any((output / n).exists() for n in ('incremental.json', 'incremental.bin')):
            raise ValueError('Preserve existing incremental candidate')
        os.replace(tmp_bin, output / 'incremental.bin')
        tmp_bin = None
        os.replace(tmp_json, output / 'incremental.json')
        tmp_json = None
    finally:
        if tmp_bin is not None:
            tmp_bin.unlink(missing_ok=True)
        if tmp_json is not None:
            tmp_json.unlink(missing_ok=True)
    return manifest


def verify(folder):
    manifest = json.loads((folder / 'incremental.json').read_text(encoding='utf-8'))
    archive_size = int(manifest['archive_size'])
    actual_size = (folder / 'incremental.bin').stat().st_size
    if archive_size < 0 or actual_size != archive_size:
        raise ValueError('Archive length mismatch')
    seen_paths: set[str] = set()
    with (folder / 'incremental.bin').open('rb') as archive:
        for entry in manifest['files']:
            rel = str(entry.get('path') or '')
            _validate_rel_path(rel)
            key = rel.lower()
            if key in seen_paths:
                raise ValueError(f'Duplicate incremental archive entry: {rel}')
            seen_paths.add(key)
            offset = int(entry['offset'])
            compressed_size = int(entry['compressed_size'])
            expected_size = int(entry['size'])
            if offset < 0 or compressed_size <= 0 or expected_size < 0 or offset + compressed_size > actual_size:
                raise ValueError(f'Archive slice out of bounds: {rel}')
            archive.seek(offset)
            packed = archive.read(compressed_size)
            if len(packed) != compressed_size:
                raise ValueError(f'Truncated archive slice: {rel}')
            with tempfile.TemporaryFile() as expanded:
                with gzip.GzipFile(fileobj=io.BytesIO(packed)) as incoming:
                    shutil.copyfileobj(incoming, expanded)
                if expanded.tell() != expected_size:
                    raise ValueError('Expanded size mismatch')
                expanded.seek(0)
                if hashlib.file_digest(expanded, 'sha256').hexdigest() != str(entry['sha256']).lower():
                    raise ValueError('Expanded hash mismatch')
    return manifest


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--exe', type=Path)
    p.add_argument('--output', type=Path, required=True)
    p.add_argument('--version')
    p.add_argument('--verify', action='store_true')
    a = p.parse_args()
    m = verify(a.output) if a.verify else build(a.exe, a.output, a.version)
    print(json.dumps(dict(version=m['version'], files=len(m['files']), archiveBytes=m['archive_size'])))

