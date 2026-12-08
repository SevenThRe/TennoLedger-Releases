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

_MARKUP_TAG_RE = re.compile(r'<[^>]+>')
_WHITESPACE_RE = re.compile(r'\s+')
_DUP_PREFIX_RE = re.compile(r'^(\S+(?:\s+Prime)?)\s+\1(?=\s)')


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

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--version', required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--repo', default='SevenThRe/TennoLedger-Releases')
    parser.add_argument('--gitlab-repo', default='SevenThRe/TennoLedger-Releases')
    args = parser.parse_args()
    if args.output.exists(): raise SystemExit('Preserve existing resource archive; choose a fresh output')
    paths = {p for name in ROOTS for p in (ROOT / name).rglob('*') if p.is_file()}
    paths.update(ROOT / name for name in EXTRA)
    paths.difference_update(ROOT/name for name in ['desktop/public/tenno-ledger.svg','desktop/public/mod-card-placeholder.svg'])
    paths.difference_update(ROOT / name for name in OBSOLETE_RESOURCES)
    if any(not p.is_file() for p in paths): raise SystemExit('Required build resource missing')
    # Only software data/images/fonts and the pinned notification dependency belong here.
    forbidden = {'.sqlite3', '.db', '.key', '.pdb', '.exe', '.log', '.har', '.pcap', '.xml', '.tmp'}
    if any(p.suffix.lower() in forbidden or p.suffix.lower() not in {'.png','.webp','.json','.svg','.woff2','.jpg','.jpeg','.txt','.gif','.ico','.dll','.md'} for p in paths): raise SystemExit('Unexpected private/generated resource type')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(args.output, 'x', compression=zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(paths):
            rel = path.relative_to(ROOT).as_posix()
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
    (ROOT / 'tools/build-resources.json').write_text(json.dumps(manifest, indent=2)+'\n', encoding='utf-8')
    print(json.dumps(manifest))

if __name__ == '__main__': main()
