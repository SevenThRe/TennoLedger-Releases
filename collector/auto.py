"""Foreground-only local collection worker. stdout is a versioned JSONL protocol."""
import argparse
import ctypes
from ctypes import wintypes
from datetime import datetime, timezone
import difflib
import json
import itertools
import os
from pathlib import Path
import re
import sys
import time
from relic import fuzzy_match_aliases, normalize, parse_quantity_prefix
from trade_chat import candidates
from riven_capture import CaptureCatalog, capture_events

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='strict')


def emit(kind, **fields):
    print(json.dumps(dict(schemaVersion=1, type=kind, **fields), ensure_ascii=False), flush=True)


def timestamp():
    return datetime.now(timezone.utc).isoformat()


_capture_ids = itertools.count(1)


class CaptureRecord:
    """Bind every OCR result to the start of one frame acquisition."""
    def __init__(self):
        self.capture_id = f'{os.getpid()}:{next(_capture_ids)}'

    def __enter__(self):
        emit('capture-start', captureId=self.capture_id, startedAt=timestamp())
        return self

    def emit(self, kind, **fields):
        emit(kind, **{**fields, 'captureId': self.capture_id})

    def __exit__(self, exc_type, exc_value, traceback):
        emit('capture-end', captureId=self.capture_id)
        return False


class Tail:
    """Read new complete lines only; drop oversized/partial records on replacement."""
    def __init__(self, path, replay=False):
        self.path, self.identity, self.offset, self.pending = Path(path), None, 0, b''
        self.replay, self.initialized = replay, False

    def poll(self):
        try:
            with self.path.open('rb') as stream:
                st = os.fstat(stream.fileno())
                identity = (st.st_dev, st.st_ino)
                if not self.initialized:
                    self.offset = 0 if self.replay else st.st_size
                    self.initialized = True
                elif identity != self.identity or st.st_size < self.offset:
                    self.offset, self.pending = 0, b''
                self.identity = identity
                stream.seek(self.offset)
                chunk = stream.read(262144)
                self.offset = stream.tell()
        except FileNotFoundError:
            return []
        records = (self.pending + chunk).split(b'\n')
        self.pending = records.pop()
        if len(self.pending) > 65536:
            self.pending = b''
            self.discard = True
        else:
            self.discard = getattr(self, 'discard', False)
        if records and self.discard:
            records.pop(0)
            self.discard = False
        return [line.decode('utf-8', errors='replace').rstrip('\r') for line in records if len(line) <= 65536]


class Signals:
    def __init__(self):
        self.requiem = False

    def accept(self, line):
        if '"activeMissionTag" : "' in line or 'activeMissionTag=' in line:
            tail = line.split('"activeMissionTag" : "', 1)[-1] if '"activeMissionTag" : "' in line else line.split('activeMissionTag=', 1)[1]
            self.requiem = 'VoidT5' in tail
            return False
        return ('Got rewards' in line or 'Created /Lotus/Interface/ProjectionRewardChoice.swf' in line) and not self.requiem


def reward_screen_closed(line):
    return any(marker in line for marker in (
        'ProjectionRewardChoice.lua: Reward choice force closed',
        'ProjectionRewardChoice.lua: Relic reward screen shut down',
    ))


def reward_screen_visible(lines, height):
    # Explicit screen title is required for recovery without a log event.
    # Prime names alone also occur in inventory, chat and relic selection.
    title = ''.join(normalize(line['text']) for line in lines
                    if line['y'] < .18 * height and line.get('confidence', 0) >= .85)
    return (('虚空裂缝' in title or '虛空裂縫' in title) and
            any(word in title for word in ('奖励', '獎勵', '报酬', '報酬'))) or (
                'voidfissure' in title and 'reward' in title)


_PRIME_GARBLED = re.compile(r'pr[i1l]m[e3]|pr[i1l]rne|pnme|pr[i1l]ne|prme')
_CJK_REWARD_PARTS = (
    '蓝图', '藍圖', '总图', '總圖', '头部神经光元', '頭部神經光元',
    '机体', '機體', '系统', '系統', '枪管', '槍管', '枪机', '槍機',
    '枪托', '槍托', '握柄', '刀刃', '弓臂', '弓弦', '饰物', '飾物',
    '外壳', '外殼', '连接器', '連接器', '镖袋', '鏢袋',
)


def _has_prime_token(norm):
    return 'prime' in norm or bool(_PRIME_GARBLED.search(norm))


def _is_reward_candidate_text(text):
    _, stripped = parse_quantity_prefix(text)
    norm = normalize(stripped)
    if not norm:
        return False
    if _has_prime_token(norm) or any(tok in norm for tok in ('blueprint', 'forma', '蓝图', '藍圖')):
        return True
    return not norm.isascii() and any(part in norm for part in _CJK_REWARD_PARTS)


def _is_unresolved_reward_text(text):
    qty, stripped = parse_quantity_prefix(text)
    norm = normalize(stripped)
    if not norm:
        return False
    if _has_prime_token(norm):
        return True
    if norm.startswith('forma') and (qty > 1 or len(norm) > 5):
        return True
    return not norm.isascii() and any(part in norm for part in _CJK_REWARD_PARTS)


class Aliases:
    def __init__(self, items):
        self.aliases = {}
        for item in items:
            names = [item.get('name', ''), item.get('zh', '')]
            for values in item.get('names', {}).values():
                names.extend(values)
            for name in names:
                key = normalize(name)
                if key:
                    self.aliases.setdefault(key, set()).add(item['id'])

        by_id = {item['id']: item for item in items}
        generic = {'Blueprint', 'Handle', 'Blade', 'Barrel', 'Stock', 'Receiver', 'Chassis', 'Neuroptics', 'Systems', 'Ornament', 'String', 'Grip', 'Link', 'Pouch', 'Stars', 'Boot', 'Gauntlet', 'Head'}
        for parent in items:
            for part in (parent.get('recipe') or {}).get('parts', []):
                child = by_id.get(part['itemId'], {})
                if child.get('name') not in generic:
                    continue
                for name in (parent.get('name','') + ' ' + child['name'], parent.get('zh','') + ' ' + (child.get('zh') or {'Blueprint':'蓝图'}.get(child.get('name'),''))):
                    if normalize(name) and name.strip() not in (parent.get('zh'), parent.get('name')):
                        self.aliases.setdefault(normalize(name), set()).add(child['id'])

        self.reward_aliases = {
            key: ids
            for key, ids in self.aliases.items()
            if any(tok in key for tok in ('prime', 'forma', 'blueprint', '蓝图', '藍圖'))
        }
        self.reward_ids = {item_id for ids in self.reward_aliases.values() for item_id in ids}

    def exact(self, text):
        _, stripped = parse_quantity_prefix(text)
        ids = self.aliases.get(normalize(stripped), set())
        return next(iter(ids)) if len(ids) == 1 else None

    def _unique_of(self, keys):
        for key in keys:
            ids = self.aliases.get(key)
            if ids:
                return next(iter(ids)) if len(ids) == 1 else None
        return None

    def forma_reward(self, text):
        _, stripped = parse_quantity_prefix(text)
        norm = normalize(stripped)
        if not norm.startswith('forma'):
            return None
        tail = norm[5:]
        if not tail:
            return self._unique_of(('formablueprint', 'forma蓝图', 'forma藍圖'))
        if tail in ('蓝', '藍', '蓝图', '藍圖'):
            return self._unique_of(('forma蓝图', 'forma藍圖', 'formablueprint'))
        if len(tail) <= 11 and (
            'blueprint'.startswith(tail)
            or difflib.SequenceMatcher(None, tail, 'blueprint').ratio() >= 0.72
        ):
            return self._unique_of(('formablueprint', 'forma蓝图', 'forma藍圖'))
        return None

    def fuzzy_reward(self, text, threshold=0.86, margin=0.05):
        _, stripped = parse_quantity_prefix(text)
        return fuzzy_match_aliases(stripped, self.reward_aliases, threshold=threshold, margin=margin)


def lines_from_ocr(result):
    lines = []
    for box, text, confidence in result or []:
        if confidence < .85 or len(text) > 180:
            continue
        xs, ys = [p[0] for p in box], [p[1] for p in box]
        lines.append(dict(text=text.strip(), confidence=float(confidence), x=min(xs), y=min(ys), w=max(xs)-min(xs), h=max(ys)-min(ys)))
    return lines


def reward_scale_bounds(height, settings):
    mode = settings.get('mode', 'full')
    percent = settings.get('percent', 100)
    if mode not in ('full', 'legacy', 'custom') or type(percent) is not int or not 25 <= percent <= 400:
        raise ValueError('Invalid Warframe menu scale')
    scale = percent / 100 if mode == 'custom' else .74 if mode == 'legacy' and height > 1080 else 1
    top, bottom = (.25, .4685) if mode == 'legacy' else (.2, .4625)
    return max(0, .5 + scale * (top - .5)), min(1, .5 + scale * (bottom - .5))


def reward_scale_settings(path):
    if not path or not path.is_file():
        return dict(mode='full', percent=100)
    raw = path.read_bytes()
    if len(raw) > 4096:
        raise ValueError('Menu scale settings too large')
    return json.loads(raw.decode('utf-8-sig'))


def reward_ocr(engine, image, settings):
    """Read title + reward strip together, preserving original coordinates."""
    from PIL import Image
    import numpy as np
    top, bottom = reward_scale_bounds(image.height, settings)
    bands = [(int(.035*image.height), int(.15*image.height)),
             (int(max(top,bottom-.12)*image.height), int(min(.6,bottom+.04)*image.height))]
    canvas = Image.new('RGB', (image.width, sum(b-a for a,b in bands)))
    offset, mapping = 0, []
    for a,b in bands:
        canvas.paste(image.crop((0,a,image.width,b)), (0,offset))
        mapping.append((offset,offset+b-a,a));offset+=b-a
    result,_ = engine(np.asarray(canvas)[:,:,::-1].copy())
    lines=lines_from_ocr(result)
    for line in lines:
        for a,b,original in mapping:
            if a <= line['y'] < b:
                line['y'] += original-a
                break
    return lines


def is_dark_frame(image, threshold=18.0):
    """Detect black/fade-in loading frames so reward retries skip without burning misses."""
    thumb = image.convert('L').resize((64, 36))
    pixels = list(thumb.getdata())
    if not pixels:
        return True
    return (sum(pixels) / len(pixels)) < threshold


def selection_title_ocr(engine, image):
    """Read only the top-left relic selection title ROI (x < 0.25*w, y < 0.22*h)."""
    import numpy as np
    crop_w = max(1, int(.25 * image.width))
    crop_h = max(1, int(.22 * image.height))
    crop = image.crop((0, 0, crop_w, crop_h)).convert('RGB')
    result, _ = engine(np.asarray(crop)[:, :, ::-1].copy())
    return lines_from_ocr(result)


def full_ocr(engine, image):
    """Full-frame OCR reserved for event-triggered Riven windows, --once-image, or --inventory-ocr."""
    import numpy as np
    result, _ = engine(np.asarray(image.convert('RGB'))[:, :, ::-1].copy())
    return lines_from_ocr(result)


def warm_reward_ocr(engine):
    # Pay lazy inference setup at worker startup, before a timed reward screen.
    from PIL import Image, ImageDraw
    image=Image.new('RGB',(1280,720),'black')
    draw=ImageDraw.Draw(image)
    draw.text((40,50),'VOID FISSURE / REWARDS',fill='white',font_size=32)
    for x in (120,420,720,1020):
        draw.text((x,310),'Prime Blueprint',fill='white',font_size=22)
    reward_ocr(engine,image,dict(mode='full',percent=100))


def reward_cards(lines, aliases, width, height, menu_scale=None):
    # Reward names occupy the central strip; cluster aligned wrapped lines before matching.
    top, bottom = reward_scale_bounds(height, menu_scale) if menu_scale is not None else (.18, .55)
    candidates = [l for l in lines if top*height < l['y'] < min(.6,bottom+.035)*height and l['w'] < .44*width]
    groups = []
    for line in sorted(candidates, key=lambda l: l['y']):
        cx = line['x'] + line['w']/2
        group = next((g for g in groups if abs(cx-(g[0]['x']+g[0]['w']/2)) < .045*width and -.01*height <= line['y']-(g[-1]['y']+g[-1]['h']) < .045*height), None)
        if group is None:
            groups.append([line])
        else:
            group.append(line)
    cards = []
    for group in groups:
        # A name may be one or several contiguous text lines, but ambiguous aliases stay unresolved.
        matches = []
        for start in range(len(group)):
            for end in range(start+1, min(start+4, len(group))+1):
                text = ' '.join(l['text'] for l in group[start:end])
                qty, _ = parse_quantity_prefix(text)
                item = aliases.forma_reward(text)
                exact = True
                score = 1.0
                if item is None:
                    item = aliases.exact(text)
                    if item is not None and item not in aliases.reward_ids and not _is_reward_candidate_text(text):
                        item = None
                if item is None and _is_reward_candidate_text(text):
                    fuzzy = aliases.fuzzy_reward(text)
                    if fuzzy is not None:
                        item, score = fuzzy
                        exact = False
                if item is not None:
                    matches.append((end-start, exact, score, item, qty, text, group[start:end]))
        exact_items = {m[3] for m in matches if m[1]}
        matches = [m for m in matches if m[1] or m[3] not in exact_items]
        if not matches:
            text = ' '.join(l['text'] for l in group)
            if _is_unresolved_reward_text(text):
                qty, _ = parse_quantity_prefix(text)
                x, y = min(l['x'] for l in group), min(l['y'] for l in group)
                cards.append(dict(itemId=None, text=text, quantity=qty, matchStatus='unresolved', box=[x, y, max(l['x']+l['w'] for l in group)-x, max(l['y']+l['h'] for l in group)-y]))
            continue
        longest = max(m[0] for m in matches)
        matches = [m for m in matches if m[0] == longest]
        if any(m[1] for m in matches):
            matches = [m for m in matches if m[1]]
        if len({m[3] for m in matches}) != 1:
            continue
        _, _, _, item, qty, text, used = max(matches, key=lambda m: m[2])
        if item not in aliases.reward_ids and not _is_reward_candidate_text(text):
            continue
        x, y = min(l['x'] for l in used), min(l['y'] for l in used)
        cards.append(dict(itemId=item, text=text, quantity=qty, matchStatus='matched', ocrConfidence=min(l['confidence'] for l in used), box=[x, y, max(l['x']+l['w'] for l in used)-x, max(l['y']+l['h'] for l in used)-y]))
    cards.sort(key=lambda c: c['box'][0])
    # More than four matching groups is not the reward selection screen.
    return cards if 1 <= len(cards) <= 4 else []


def inventory_observations(lines, aliases, width, height):
    if not any(normalize(l['text']) in ('inventory', '物品仓库', '仓库') and l['y'] < .25*height for l in lines):
        return []
    observations = {}
    counts = [l for l in lines if re.fullmatch(r'[xX×]\s*[0-9][0-9,]*', l['text'])]
    for line in lines:
        item = aliases.exact(line['text'])
        if not item or line['y'] < .25*height:
            continue
        # Only a separately printed xN immediately above/right of this name, in its tile.
        matches = [c for c in counts if abs(c['x']-line['x']) < .12*width and -.12*height < c['y']-line['y'] < .025*height]
        if len(matches) != 1:
            continue
        count = int(re.sub(r'[^0-9]', '', matches[0]['text']))
        if not 0 <= count <= 2**32-1 or item in observations:
            return []
        # A count cannot belong to two nearby names.
        nearby = [l for l in lines if aliases.exact(l['text']) and abs(matches[0]['x']-l['x']) < .12*width and -.12*height < matches[0]['y']-l['y'] < .025*height]
        if len(nearby) != 1:
            continue
        observations[item] = count
    return [dict(itemId=k, quantity=v) for k,v in sorted(observations.items())]


class Confirmation:
    def __init__(self):
        self.previous, self.emitted = [], []

    def accept(self, current):
        stable = bool(current and current == self.previous and current != self.emitted)
        self.previous = current
        if stable:
            self.emitted = current
        return stable


def capture_game():
    if sys.platform != 'win32':
        raise RuntimeError('Windows required')
    from PIL import ImageGrab
    user = ctypes.WinDLL('user32', use_last_error=True)
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    user.GetForegroundWindow.restype = wintypes.HWND
    hwnd = user.GetForegroundWindow()
    pid = wintypes.DWORD()
    user.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    user.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    kernel.OpenProcess.argtypes = [wintypes.DWORD,wintypes.BOOL,wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    handle = kernel.OpenProcess(0x1000, False, pid.value)
    if not handle:
        raise RuntimeError('No foreground game')
    try:
        buf, size = ctypes.create_unicode_buffer(32768), wintypes.DWORD(32768)
        kernel.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE,wintypes.DWORD,wintypes.LPWSTR,ctypes.POINTER(wintypes.DWORD)]
        if not kernel.QueryFullProcessImageNameW(handle,0,buf,ctypes.byref(size)) or Path(buf.value).name.casefold() not in ('warframe.x64.exe','warframe.exe'):
            raise RuntimeError('Foreground process is not Warframe')
    finally:
        kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        kernel.CloseHandle(handle)
    title = ctypes.create_unicode_buffer(512)
    user.GetWindowTextW.argtypes = [wintypes.HWND,wintypes.LPWSTR,ctypes.c_int]
    user.GetWindowTextW(hwnd,title,512)
    if 'warframe' not in title.value.casefold():
        raise RuntimeError('Unexpected game title')
    try:
        user.SetProcessDPIAware()
    except AttributeError:
        pass
    rect, point = wintypes.RECT(), wintypes.POINT()
    user.GetClientRect.argtypes = [wintypes.HWND,ctypes.POINTER(wintypes.RECT)]
    user.ClientToScreen.argtypes = [wintypes.HWND,ctypes.POINTER(wintypes.POINT)]
    if not user.GetClientRect(hwnd,ctypes.byref(rect)) or not user.ClientToScreen(hwnd,ctypes.byref(point)) or rect.right < 200 or rect.bottom < 200:
        raise RuntimeError('Invalid client bounds')
    image = ImageGrab.grab(bbox=(point.x,point.y,point.x+rect.right,point.y+rect.bottom), all_screens=True)
    if user.GetForegroundWindow() != hwnd:
        raise RuntimeError('Foreground changed during capture')
    return image


def parent_alive(pid):
    if pid is None:
        return True
    if sys.platform != 'win32':
        try:
            os.kill(pid, 0)
            return True
        except OSError:
            return False
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.OpenProcess.argtypes = [wintypes.DWORD,wintypes.BOOL,wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE,wintypes.DWORD]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    handle = kernel.OpenProcess(0x101000, False, pid)
    if not handle:
        return False
    try:
        return kernel.WaitForSingleObject(handle,0) == 258
    finally:
        kernel.CloseHandle(handle)


def relic_selection_era(lines,width,height):
    """Only the explicit tier heading inside the selection title crop, never list entries."""
    aliases={'Lith':('lith','古纪','古世纪','古世紀'),'Meso':('meso','前纪','前世纪','前世紀'),'Neo':('neo','中纪','中世纪','中世紀'),'Axi':('axi','后纪','后世纪','後世紀'),'Requiem':('requiem','安魂')}
    found=set()
    for row in lines:
        if row.get('confidence',0)<.85 or row.get('x',-1)<0 or row.get('y',-1)<0 or row['x']+row['w']>width*.21 or row['y']+row['h']>height*.21:
            continue
        value=row.get('text','').strip().casefold()
        for era,words in aliases.items():
            if any(re.search(r'(?<![a-z])'+re.escape(word)+r'(?![a-z])',value) if word.isascii() else word in value for word in words):
                found.add(era)
    return next(iter(found)) if len(found)==1 else None


class RelicSelectionSession:
    """One UI visit, heartbeats while present, and a fresh visit after leaving."""
    def __init__(self):
        self.session_id = None
        self.era = None
        self.misses = 0
        self.last_emit = -100
        self.serial = 0

    def observe(self, era, now):
        if era is None:
            self.misses += 1
            if self.session_id and self.misses >= 2:
                result = ('relic-selection-ended', dict(selectionSession=self.session_id))
                self.session_id, self.era = None, None
                return result
            return None
        self.misses = 0
        changed = era != self.era
        if self.session_id is None:
            self.serial += 1
            self.session_id = f'{os.getpid()}-{time.monotonic_ns()}-{self.serial}'
            changed = True
        self.era = era
        if changed or now-self.last_emit >= 10:
            self.last_emit = now
            return ('relic-selection', dict(era=era, selectionSession=self.session_id))
        return None


RIVEN_CHAT_MARKER = 'ThemedDetailedPurchaseDialog.lua: PopulateInfo->/Lotus/StoreItems/Upgrades/Mods/Randomized/'
RIVEN_REROLL_MARKERS = (
    'OmegaRerollSelection.lua: Diorama setup',
    'Dialog::CreateOkCancel(description=Cycle Riven',
)
SELECTION_OPEN_MARKER = 'ThemedProjectionManager.lua: LoadingCompleteEnd'


class OcrScheduler:
    """Event-driven OCR trigger scheduler; avoids continuous 1 FPS full-screen scans."""
    SELECTION_IDLE_INTERVAL = 4.0
    SELECTION_ACTIVE_INTERVAL = 1.0
    REWARD_DELAY = .65
    REWARD_INTERVAL = .5
    REWARD_WINDOW = 18.0
    SELECTION_DELAY = .75
    RIVEN_CHAT_DELAY = .45
    RIVEN_CHAT_WINDOW = 8.0
    RIVEN_REROLL_DELAY = .6
    RIVEN_REROLL_WINDOW = 20.0
    RIVEN_INTERVAL = .75
    INVENTORY_INTERVAL = 1.0

    def __init__(self, now=0.0):
        self.last_console = -100.0
        self.last_reward = -100.0
        self.reward_due = None
        self.reward_until = 0.0
        self.reward_next = 0.0
        self.reward_session = None
        self.reward_seen = False
        self.reward_misses = 0
        self.selection_due = None
        self.selection_next = now + self.SELECTION_IDLE_INTERVAL
        self.riven_due = None
        self.riven_until = 0.0
        self.riven_next = 0.0
        self.riven_mode = None
        self.riven_seen = False
        self.riven_misses = 0
        self.inventory_next = now

    def on_log_line(self, line, now, signals):
        closed = False
        if reward_screen_closed(line):
            self.clear_reward()
            closed = True
        if 'UIConsoleTrigger::Open()' in line:
            self.last_console = now
        if SELECTION_OPEN_MARKER in line and now - self.last_console > 1.0:
            self.selection_due = now + self.SELECTION_DELAY
        if RIVEN_CHAT_MARKER in line:
            self.riven_due = now + self.RIVEN_CHAT_DELAY
            self.riven_next = self.riven_due
            self.riven_until = max(self.riven_until, now + self.RIVEN_CHAT_WINDOW)
            self.riven_mode = 'chat'
            self.riven_seen = False
            self.riven_misses = 0
        elif any(marker in line for marker in RIVEN_REROLL_MARKERS):
            self.riven_due = now + self.RIVEN_REROLL_DELAY
            self.riven_next = self.riven_due
            self.riven_until = max(self.riven_until, now + self.RIVEN_REROLL_WINDOW)
            self.riven_mode = 'reroll'
            self.riven_seen = False
            self.riven_misses = 0
        if signals.accept(line) and now - self.last_reward > 2.0:
            self.open_reward(now)
        return 'relic-rewards-ended' if closed else None

    def open_reward(self, now, immediate=False):
        self.last_reward = now
        self.reward_due = None if immediate else now + self.REWARD_DELAY
        self.reward_session = f'{os.getpid()}-{time.monotonic_ns()}'
        self.reward_until = now + self.REWARD_WINDOW
        self.reward_next = now + self.REWARD_INTERVAL if immediate else self.reward_due
        self.reward_misses = 0
        self.reward_seen = False

    def clear_reward(self):
        self.reward_due = None
        self.reward_until = 0.0
        self.reward_session = None
        self.reward_seen = False
        self.reward_misses = 0

    def clear_riven(self):
        self.riven_due = None
        self.riven_until = 0.0
        self.riven_mode = None
        self.riven_seen = False
        self.riven_misses = 0

    def next_action(self, now, selection_active=False, inventory_ocr=False):
        reward_window = self.reward_due is not None or now < self.reward_until
        if self.reward_due is not None:
            if now >= self.reward_due:
                return 'reward'
        elif now < self.reward_until and now >= self.reward_next:
            return 'reward'
        riven_window = self.riven_due is not None or now < self.riven_until
        if self.riven_due is not None:
            if now >= self.riven_due:
                return 'riven'
        elif now < self.riven_until and now >= self.riven_next:
            return 'riven'
        if reward_window or riven_window:
            return None
        if (self.selection_due is not None and now >= self.selection_due) or now >= self.selection_next:
            return 'selection'
        if inventory_ocr and now >= self.inventory_next:
            return 'inventory'
        return None

    def mark_ran(self, action, now, selection_active=False):
        if action == 'reward':
            self.reward_due = None
            self.reward_next = now + self.REWARD_INTERVAL
        elif action == 'riven':
            self.riven_due = None
            self.riven_next = now + self.RIVEN_INTERVAL
        elif action == 'selection':
            self.selection_due = None
            interval = self.SELECTION_ACTIVE_INTERVAL if selection_active else self.SELECTION_IDLE_INTERVAL
            self.selection_next = now + interval
        elif action == 'inventory':
            self.inventory_next = now + self.INVENTORY_INTERVAL

    def record_reward_result(self, matched, now, dark=False):
        if matched:
            self.reward_misses = 0
            self.reward_seen = True
            self.reward_until = max(self.reward_until, now + 3.0)
            return False
        if dark:
            return False
        self.reward_misses += 1
        # Loading/animation frames before the first match must not cancel the 18s retry window.
        if self.reward_seen and self.reward_misses >= 3:
            self.clear_reward()
            return True
        return False

    def record_riven_result(self, found, now):
        if found:
            self.riven_misses = 0
            self.riven_seen = True
            self.riven_until = max(self.riven_until, now + 4.0)
            return
        self.riven_misses += 1
        if self.riven_seen and self.riven_misses >= 3:
            self.clear_riven()


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--catalog', type=Path)
    p.add_argument('--riven-catalog', type=Path)
    p.add_argument('--menu-scale-config', type=Path)
    p.add_argument('--log', type=Path, default=Path(os.environ.get('LOCALAPPDATA','.'))/'Warframe'/'EE.log')
    p.add_argument('--watch', action='store_true')
    p.add_argument('--inventory-ocr', action='store_true', help='Developer opt-in partial inventory screen experiment')
    p.add_argument('--parent-pid', type=int)
    p.add_argument('--replay-log', action='store_true')
    p.add_argument('--once-image', type=Path)
    p.add_argument('--self-test', action='store_true')
    args = p.parse_args()
    if args.self_test:
        emit('status', code='self-test-ok')
        return
    if not args.catalog:
        p.error('--catalog required')
    aliases = Aliases(json.loads(args.catalog.read_text(encoding='utf-8-sig'))['items'])
    riven_catalog = CaptureCatalog.from_files(args.riven_catalog) if args.riven_catalog else None
    last_riven = None
    selection_session = RelicSelectionSession()
    from rapidocr_onnxruntime import RapidOCR
    engine = RapidOCR(intra_op_num_threads=2, inter_op_num_threads=1)
    warm_reward_ocr(engine)
    tail, signals, confirm = Tail(args.log, args.replay_log), Signals(), Confirmation()
    scheduler = OcrScheduler(now=time.monotonic())
    last_status = None

    def status(code):
        nonlocal last_status
        if code != last_status:
            emit('status', code=code)
            last_status = code

    def emit_riven_events(capture, lines, image_size, mode_hint):
        nonlocal last_riven
        if riven_catalog is None:
            return False
        events = capture_events(lines, *image_size, riven_catalog, mode_hint=mode_hint, synthetic=bool(args.once_image))
        if not events:
            last_riven = None
            return False
        for event in events:
            semantic = [
                {key: card.get(key) for key in ('weaponId', 'rivenName', 'masteryLevel', 'rank', 'rerolls')}
                | {'attributes': [(a.get('slug'), a.get('signedValue'), a.get('unit')) for a in card.get('attributes', [])]}
                for card in event.get('cards', [])
            ]
            signature = json.dumps([event.get('mode'), semantic], sort_keys=True, ensure_ascii=True)
            if signature != last_riven:
                last_riven = signature
                fields = {key: value for key, value in event.items() if key not in ('type', 'schemaVersion')}
                capture.emit('riven-capture', capturedAt=timestamp(), **fields)
        return True

    while parent_alive(args.parent_pid):
        now = time.monotonic()
        for line in tail.poll():
            if scheduler.on_log_line(line, now, signals) == 'relic-rewards-ended':
                with CaptureRecord() as capture:
                    capture.emit('relic-rewards-ended', capturedAt=timestamp(), evidence='game-log')
        if not args.inventory_ocr and scheduler.reward_due is None:
            status('watching' if args.log.exists() else 'waiting-log')
        selection_active = selection_session.session_id is not None
        action = 'once' if args.once_image else scheduler.next_action(now, selection_active=selection_active, inventory_ocr=args.inventory_ocr)
        if action is not None:
            if action != 'once':
                scheduler.mark_ran(action, now, selection_active=selection_active)
            with CaptureRecord() as capture:
                try:
                    if args.once_image:
                        from PIL import Image
                        image = Image.open(args.once_image).convert('RGB')
                    else:
                        image = capture_game()
                except Exception:
                    confirm.previous = []
                    status('waiting-game')
                    if args.once_image:
                        raise
                    time.sleep(.2)
                    continue
                try:
                    settings = reward_scale_settings(args.menu_scale_config)
                    if action == 'reward':
                        if is_dark_frame(image):
                            scheduler.record_reward_result(False, time.monotonic(), dark=True)
                            status('watching' if args.log.exists() else 'waiting-log')
                            continue
                        lines = reward_ocr(engine, image, settings)
                        cards = reward_cards(lines, aliases, *image.size, menu_scale=settings)
                        matched = bool(cards and relic_selection_era(lines, *image.size) is None)
                        if matched:
                            capture.emit('relic', rewardSession=scheduler.reward_session, capturedAt=timestamp(), status='matched' if all(c.get('itemId') for c in cards) else 'partial', cards=cards)
                        if scheduler.record_reward_result(matched, time.monotonic(), dark=False):
                            capture.emit('relic-rewards-ended', capturedAt=timestamp(), evidence='ocr')
                    elif action == 'selection':
                        lines = selection_title_ocr(engine, image)
                        if reward_screen_visible(lines, image.height) and not signals.requiem:
                            if scheduler.reward_session is None:
                                scheduler.open_reward(time.monotonic(), immediate=True)
                            if not is_dark_frame(image):
                                reward_lines = reward_ocr(engine, image, settings)
                                cards = reward_cards(reward_lines, aliases, *image.size, menu_scale=settings)
                                matched = bool(cards and relic_selection_era(reward_lines, *image.size) is None)
                                if matched:
                                    capture.emit('relic', rewardSession=scheduler.reward_session, capturedAt=timestamp(), status='matched' if all(c.get('itemId') for c in cards) else 'partial', cards=cards)
                                if scheduler.record_reward_result(matched, time.monotonic(), dark=False):
                                    capture.emit('relic-rewards-ended', capturedAt=timestamp(), evidence='ocr')
                        selection = selection_session.observe(relic_selection_era(lines, *image.size), time.monotonic())
                        if selection_session.session_id is not None:
                            scheduler.selection_next = min(scheduler.selection_next, time.monotonic() + scheduler.SELECTION_ACTIVE_INTERVAL)
                        if selection:
                            kind, fields = selection
                            capture.emit(kind, capturedAt=timestamp(), evidence='ocr', **fields)
                    elif action == 'riven':
                        lines = full_ocr(engine, image)
                        found = emit_riven_events(capture, lines, image.size, scheduler.riven_mode)
                        scheduler.record_riven_result(found, time.monotonic())
                        for candidate in candidates(' '.join(line['text'] for line in lines)):
                            capture.emit('trade-candidate', capturedAt=timestamp(), candidate=candidate)
                    elif action == 'inventory':
                        lines = full_ocr(engine, image)
                        observations = inventory_observations(lines, aliases, *image.size)
                        if confirm.accept(observations):
                            capture.emit('inventory', capturedAt=timestamp(), source='screen-ocr', observations=observations)
                        for candidate in candidates(' '.join(line['text'] for line in lines)):
                            capture.emit('trade-candidate', capturedAt=timestamp(), candidate=candidate)
                    elif action == 'once':
                        lines = reward_ocr(engine, image, settings)
                        title_visible = reward_screen_visible(lines, image.height)
                        cards = reward_cards(lines, aliases, *image.size, menu_scale=settings)
                        if not title_visible and not cards:
                            lines = full_ocr(engine, image)
                            cards = reward_cards(lines, aliases, *image.size, menu_scale=settings)
                        selection = selection_session.observe(relic_selection_era(lines, *image.size), time.monotonic())
                        if selection:
                            kind, fields = selection
                            capture.emit(kind, capturedAt=timestamp(), evidence='synthetic-ocr', **fields)
                        emit_riven_events(capture, lines, image.size, None)
                        for candidate in candidates(' '.join(line['text'] for line in lines)):
                            capture.emit('trade-candidate', capturedAt=timestamp(), candidate=candidate)
                        if cards and relic_selection_era(lines, *image.size) is None:
                            capture.emit('relic', rewardSession=f'{os.getpid()}-{time.monotonic_ns()}', capturedAt=timestamp(), status='matched' if all(c.get('itemId') for c in cards) else 'partial', cards=cards)
                    status('watching' if args.log.exists() else 'waiting-log')
                except Exception:
                    confirm.previous = []
                    status('ocr-error')
                if args.once_image:
                    break
        time.sleep(.1)


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        pass
    except Exception:
        emit('status', code='ocr-error')
        sys.exit(1)
