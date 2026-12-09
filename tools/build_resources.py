"""Prepare versioned runtime/build dependencies as a Release asset, never Git content."""
import argparse, hashlib, json, re, zipfile
from pathlib import Path

try:
    from tools.prepare_resources import OBSOLETE_RESOURCES
except ImportError:
    from prepare_resources import OBSOLETE_RESOURCES

ROOT = Path(__file__).resolve().parent.parent
ROOTS = ['desktop/public', 'desktop/tests/fixtures', 'desktop/src-tauri/icons']
EXTRA = ['desktop/src-tauri/notification-host/Microsoft.Toolkit.Uwp.Notifications.dll',
         'desktop/src-tauri/notification-host/TOOLKIT-LICENSE.md', 'desktop/src-tauri/helper-bin/LICENSE.txt']
GIT_TRACKED_PUBLIC = frozenset({
    'desktop/public/tenno-ledger.svg',
    'desktop/public/mod-card-placeholder.svg',
    'desktop/public/ordis-widget-host.js',
    'desktop/public/ordis-pcm-worklet.js',
})
GIT_TRACKED_PREFIXES = ('desktop/public/starchart/',)

_MARKUP_TAG_RE = re.compile(r'<[^>]+>')
_WHITESPACE_RE = re.compile(r'\s+')
_DUP_PREFIX_RE = re.compile(r'^(\S+(?:\s+Prime)?)\s+\1(?=\s)')
MIN_RESOURCE_INDEX_IDS = 400


def clean_item_label(value: str) -> str:
    stripped = _WHITESPACE_RE.sub(' ', _MARKUP_TAG_RE.sub(' ', value)).strip()
    return _DUP_PREFIX_RE.sub(r'\1', stripped)


def normalize_catalog_payload(raw_text: str) -> str:
    data = json.loads(raw_text)
    items = data.get('items') if isinstance(data, dict) else None
    if isinstance(items, list):
        for item in items:
            if not isinstance(item, dict):
                continue
            if isinstance(item.get('name'), str):
                item['name'] = clean_item_label(item['name'])
            if isinstance(item.get('zh'), str):
                item['zh'] = clean_item_label(item['zh'])
    return json.dumps(data, ensure_ascii=False, separators=(',', ':'))


def validate_resource_index_payload(raw_text: str) -> dict:
    data = json.loads(raw_text)
    if not isinstance(data, dict):
        raise ValueError('resource-index.json must be a JSON object')
    ids = data.get('ids')
    if not isinstance(ids, list) or len(ids) < MIN_RESOURCE_INDEX_IDS:
        raise ValueError(
            f'resource-index.json ids count too small ({len(ids) if isinstance(ids, list) else 0} < {MIN_RESOURCE_INDEX_IDS})'
        )
    foundry_items = data.get('foundryItems')
    if not isinstance(foundry_items, dict) or not foundry_items:
        raise ValueError('resource-index.json is missing required non-empty foundryItems map')
    return data


def _is_git_tracked_public(rel_posix: str) -> bool:
    return rel_posix in GIT_TRACKED_PUBLIC or rel_posix.startswith(GIT_TRACKED_PREFIXES)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--version', required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--root', type=Path, default=ROOT)
    parser.add_argument('--manifest', type=Path, default=None)
    parser.add_argument('--repo', default='SevenThRe/TennoLedger-Releases')
    parser.add_argument('--gitlab-repo', default='SevenThRe/TennoLedger-Releases')
    args = parser.parse_args()
    root = args.root.resolve()
    manifest_path = args.manifest.resolve() if args.manifest else (root / 'tools/build-resources.json')
    if args.output.exists(): raise SystemExit('Preserve existing resource archive; choose a fresh output')
    paths = {p for name in ROOTS for p in (root / name).rglob('*') if p.is_file()}
    paths.update(root / name for name in EXTRA)
    paths = {p for p in paths if not _is_git_tracked_public(p.relative_to(root).as_posix())}
    paths.difference_update(root / name for name in OBSOLETE_RESOURCES)
    if any(not p.is_file() for p in paths): raise SystemExit('Required build resource missing')
    resource_index_path = root / 'desktop/public/resource-index.json'
    if resource_index_path not in paths:
        raise SystemExit('Required desktop/public/resource-index.json missing')
    validate_resource_index_payload(resource_index_path.read_text(encoding='utf-8'))
    # Only software data/images/fonts and the pinned notification dependency belong here.
    forbidden = {'.sqlite3', '.db', '.key', '.pdb', '.exe', '.log', '.har', '.pcap', '.xml', '.tmp'}
    if any(p.suffix.lower() in forbidden or p.suffix.lower() not in {'.png','.webp','.json','.svg','.woff2','.jpg','.jpeg','.txt','.gif','.ico','.dll','.md'} for p in paths): raise SystemExit('Unexpected private/generated resource type')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(args.output, 'x', compression=zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(paths):
            rel = path.relative_to(root).as_posix()
            if rel == 'desktop/public/catalog.json':
                normalized = normalize_catalog_payload(path.read_text(encoding='utf-8'))
                archive.writestr(rel, normalized.encode('utf-8'))
            else:
                archive.write(path, rel)
    with args.output.open('rb') as stream: digest = hashlib.file_digest(stream, 'sha256').hexdigest()
    gitlab_encoded = args.gitlab_repo.replace('/', '%2F')
    manifest = {'version': args.version,
                'url': f'https://github.com/{args.repo}/releases/download/v{args.version}/TennoLedger_{args.version}_build-resources.zip',
                'mirrors': [f'https://gitlab.com/api/v4/projects/{gitlab_encoded}/packages/generic/tennoledger/{args.version}/TennoLedger_{args.version}_build-resources.zip'],
                'sha256': digest, 'files': len(paths), 'bytes': args.output.stat().st_size}
    manifest_path.write_text(json.dumps(manifest, indent=2)+'\n', encoding='utf-8')
    print(json.dumps(manifest))

if __name__ == '__main__': main()
