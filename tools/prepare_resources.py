"""Download and verify build resources; keep dependency binaries out of Git."""
import argparse, hashlib, json, os, shutil, stat, tempfile, time, urllib.parse, urllib.request, zipfile, zlib
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parent.parent
PREFIXES = ('desktop/public/', 'desktop/tests/fixtures/', 'desktop/src-tauri/icons/')
EXTRA = {'desktop/src-tauri/notification-host/Microsoft.Toolkit.Uwp.Notifications.dll',
         'desktop/src-tauri/notification-host/TOOLKIT-LICENSE.md', 'desktop/src-tauri/helper-bin/LICENSE.txt'}
OBSOLETE_RESOURCES = frozenset({
    'desktop/src-tauri/icons/icon.ico',
    'desktop/src-tauri/icons/notification.png',
    'desktop/public/reference/shell/AlecaFrame.png',
    'desktop/public/reference/shell/AlecaFrame.svg',
    'desktop/public/reference/shell/svg/discord.svg',
    'desktop/public/reference/analytics.png',
    'desktop/public/reference/arcane.webp',
    'desktop/public/reference/attributions.txt',
    'desktop/public/reference/axi-intact.png',
    'desktop/public/reference/background1.jpg',
    'desktop/public/reference/coins.png',
    'desktop/public/reference/ui/AlecaFrame.png',
    'desktop/public/reference/ui/CopyScaleSettings.png',
    'desktop/public/reference/ui/action.png',
    'desktop/public/reference/ui/arrow-small.png',
    'desktop/public/reference/ui/arrow.png',
    'desktop/public/reference/ui/ban.png',
    'desktop/public/reference/ui/crownDark.png',
    'desktop/public/reference/ui/custom.png',
    'desktop/public/reference/ui/email.png',
    'desktop/public/reference/ui/error.png',
    'desktop/public/reference/ui/forbidden.png',
    'desktop/public/reference/ui/group.png',
    'desktop/public/reference/ui/help.png',
    'desktop/public/reference/ui/info.png',
    'desktop/public/reference/ui/kick.png',
    'desktop/public/reference/ui/maximize.png',
    'desktop/public/reference/ui/menu.png',
    'desktop/public/reference/ui/mod_riven_ale.png',
    'desktop/public/reference/ui/normal.png',
    'desktop/public/reference/ui/number-1.png',
    'desktop/public/reference/ui/number-3.png',
    'desktop/public/reference/ui/patreon.png',
    'desktop/public/reference/ui/patreon2.png',
    'desktop/public/reference/ui/plusNegated.png',
    'desktop/public/reference/ui/recent.png',
    'desktop/public/reference/ui/share.png',
    'desktop/public/reference/ui/starEmpty-Hover.png',
    'desktop/public/reference/ui/steam.png',
    'desktop/public/reference/ui/subscribeDetailsBanner.png',
    'desktop/public/reference/ui/tennofinder.png',
    'desktop/public/reference/ui/tennofinderCircle.png',
    'desktop/public/reference/ui/user.png',
})
# Reserved Warframe game/market UI icons under desktop/public/reference/ui/ intentionally kept
# for potential future features even though they currently have zero code references (do NOT purge):
#   LegendaryIcon.png, PathosClamp.webp, Sortie_b.webp, arcane.webp, ducanator.png,
#   duviriCircuit.png, duviriLoneStory.png, fusionCore.png, mod_riven.png, rivenmarket.png,
#   tenno.webp, wfMarketIcon.png
OBSOLETE_RESOURCES_FOLDED = frozenset(path.casefold() for path in OBSOLETE_RESOURCES)

def digest(path):
    with path.open('rb') as stream: return hashlib.file_digest(stream, 'sha256').hexdigest()

def find_cached_archive(root, info):
    """Locate an already-present local archive matching expected SHA-256 without re-downloading."""
    expected = info['sha256']
    expected_bytes = info.get('bytes')
    version = info.get('version')
    deps = root / 'builds' / 'dependencies'
    candidates = [deps / f'resources-{expected}.zip']
    if version:
        name = f'TennoLedger_{version}_build-resources.zip'
        candidates.append(deps / name)
        candidates.append(root / 'builds' / 'updates' / version / name)
    if deps.is_dir():
        for path in sorted(deps.glob('*.zip')):
            if path not in candidates:
                candidates.append(path)
    seen = set()
    for candidate in candidates:
        key = str(candidate).casefold()
        if key in seen or not candidate.is_file() or candidate.is_symlink():
            continue
        seen.add(key)
        if expected_bytes is not None and candidate.stat().st_size != int(expected_bytes):
            continue
        if digest(candidate) == expected:
            return candidate
    return None

def validate_resource_index_entry(raw_bytes):
    data = json.loads(raw_bytes.decode('utf-8'))
    if not isinstance(data, dict):
        raise ValueError('Stale or invalid resource-index.json in archive')
    ids = data.get('ids')
    foundry_items = data.get('foundryItems')
    if not isinstance(ids, list) or len(ids) < 400 or not isinstance(foundry_items, dict) or not foundry_items:
        raise ValueError('Stale resource-index.json in archive: missing foundryItems or incomplete ids')
    return data


def prepare(archive, expected):
    if digest(archive) != expected: raise ValueError('Build resources SHA256 mismatch')
    with zipfile.ZipFile(archive) as source:
        rows=source.infolist()
        if len(rows)>20000 or sum(row.file_size for row in rows)>2*1024**3: raise ValueError('Archive exceeds build resource limits')
        seen=set()
        for row in rows:
            name=row.filename
            path=PurePosixPath(name)
            raw_parts=name.rstrip('/').split('/')
            if (
                '\\' in name
                or path.is_absolute()
                or '..' in path.parts
                or ':' in name
                or any(part in {'', '.', '..'} for part in raw_parts)
            ):
                raise ValueError('Unsafe resource entry')
            norm_key=path.as_posix().rstrip('/').casefold()
            if not norm_key or norm_key in seen:
                raise ValueError('Unsafe resource entry')
            if not name.startswith(PREFIXES) and name not in EXTRA: raise ValueError('Unexpected resource destination: '+name)
            if stat.S_ISLNK(row.external_attr >> 16): raise ValueError('Resource symlinks are not allowed')
            seen.add(norm_key)
        if 'desktop/public/resource-index.json' in seen:
            validate_resource_index_entry(source.read('desktop/public/resource-index.json'))
        # Single-pass extraction: zipfile.ZipExtFile verifies each member's CRC32 during read,
        # avoiding a redundant full-archive testzip() pre-decompression pass.
        root_resolved=ROOT.resolve()
        extracted=0
        for row in rows:
            target=ROOT.joinpath(*PurePosixPath(row.filename).parts)
            if not target.resolve().is_relative_to(root_resolved): raise ValueError('Resource escaped project')
            if row.is_dir():
                continue
            if row.filename.casefold() in OBSOLETE_RESOURCES_FOLDED:
                continue
            target.parent.mkdir(parents=True,exist_ok=True)
            temporary=None
            try:
                with source.open(row) as incoming, tempfile.NamedTemporaryFile(dir=target.parent,delete=False) as output:
                    temporary=Path(output.name);shutil.copyfileobj(incoming,output,length=1024*1024)
                os.replace(temporary,target)
                temporary=None
            except (zipfile.BadZipFile, zlib.error) as exc:
                raise ValueError('Resource ZIP CRC mismatch') from exc
            finally:
                if temporary is not None:
                    temporary.unlink(missing_ok=True)
            extracted+=1
    for rel in OBSOLETE_RESOURCES:
        stale = ROOT.joinpath(*PurePosixPath(rel).parts)
        if stale.is_file() and not stale.is_symlink():
            stale.unlink(missing_ok=True)
    return extracted

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--archive',type=Path);args=parser.parse_args()
    info=json.loads((ROOT/'tools/build-resources.json').read_text(encoding='utf-8'))
    cache=ROOT/'builds/dependencies'/f'resources-{info["sha256"]}.zip'
    archive=args.archive
    if archive is None:
        cache.parent.mkdir(parents=True,exist_ok=True)
        cached=find_cached_archive(ROOT, info)
        if cached is not None:
            archive=cached
        else:
            urls=[info['url'],*[u for u in info.get('mirrors',[]) if isinstance(u,str) and u]]
            last_error=None
            for url in urls:
                if urllib.parse.urlparse(url).scheme != 'https':
                    raise ValueError(f'Build resource URL must use https: {url}')
                for attempt in range(1, 4):
                    temporary=cache.with_suffix('.download')
                    try:
                        request=urllib.request.Request(url,headers={'User-Agent':'TennoLedger-build'})
                        with urllib.request.urlopen(request,timeout=120) as response, temporary.open('wb') as output:
                            shutil.copyfileobj(response,output,length=1024*1024)
                        if digest(temporary)!=info['sha256']: raise ValueError('Downloaded resource checksum mismatch')
                        os.replace(temporary,cache)
                        last_error=None
                        break
                    except Exception as exc:
                        last_error=exc
                        if attempt < 3:
                            time.sleep(2 * attempt)
                    finally:
                        temporary.unlink(missing_ok=True)
                if last_error is None:
                    break
            if last_error is not None: raise last_error
            archive=cache
    count=prepare(archive,info['sha256']);print(f'Verified and prepared {count} build resources')

if __name__=='__main__': main()
