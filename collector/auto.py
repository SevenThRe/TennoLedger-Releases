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
import queue
import re
import sys
import threading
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
        self.replay, self.initialized, self.discard = replay, False, False

    def poll(self):
        try:
            with self.path.open('rb') as stream:
                st = os.fstat(stream.fileno())
                identity = (st.st_dev, st.st_ino)
                if not self.initialized:
                    self.offset = 0 if self.replay else st.st_size
                    self.initialized = True
                elif identity != self.identity or st.st_size < self.offset:
                    self.offset, self.pending, self.discard = 0, b'', False
                self.identity = identity
                stream.seek(self.offset)
                chunk = stream.read(262144)
                self.offset = stream.tell()
        except (FileNotFoundError, PermissionError):
            return []
        records = (self.pending + chunk).split(b'\n')
        self.pending = records.pop()
        if records and self.discard:
            records.pop(0)
            self.discard = False
        if len(self.pending) > 65536:
            self.pending = b''
            self.discard = True
        return [line.decode('utf-8', errors='replace').rstrip('\r') for line in records if len(line) <= 65536]


_VOID_TIER_ERAS = {
    'VoidT1': 'Lith',
    'VoidT2': 'Meso',
    'VoidT3': 'Neo',
    'VoidT4': 'Axi',
}
VALID_FISSURE_ERAS = frozenset(_VOID_TIER_ERAS.values())


def _normalize_era(era):
    if not isinstance(era, str):
        return None
    cleaned = era.strip().capitalize()
    return cleaned if cleaned in VALID_FISSURE_ERAS else None


class ControlInbox:
    """Non-blocking daemon stdin JSONL reader for Rust -> Python control messages."""
    MAX_LINE = 65536
    MAX_QUEUE = 256

    def __init__(self, stream=None, start=True):
        self._stream = sys.stdin if stream is None else stream
        self._queue = queue.Queue(maxsize=self.MAX_QUEUE)
        self._closed = False
        self._thread = None
        if start and self._stream is not None:
            self._thread = threading.Thread(target=self._run, name='control-inbox', daemon=True)
            self._thread.start()

    def _run(self):
        try:
            while True:
                raw = self._stream.readline(self.MAX_LINE + 1)
                if not raw:
                    break
                if isinstance(raw, bytes):
                    raw = raw.decode('utf-8', errors='replace')
                if len(raw) > self.MAX_LINE:
                    if not raw.endswith('\n'):
                        while True:
                            extra = self._stream.readline(self.MAX_LINE)
                            if not extra:
                                break
                            if isinstance(extra, bytes):
                                if extra.endswith(b'\n'):
                                    break
                            elif extra.endswith('\n'):
                                break
                    continue
                line = raw.strip()
                if not line:
                    continue
                try:
                    msg = json.loads(line)
                except ValueError:
                    continue
                if not isinstance(msg, dict):
                    continue
                try:
                    self._queue.put_nowait(msg)
                except queue.Full:
                    try:
                        self._queue.get_nowait()
                    except queue.Empty:
                        pass
                    try:
                        self._queue.put_nowait(msg)
                    except queue.Full:
                        pass
        except Exception:
            pass
        finally:
            self._closed = True

    def poll(self):
        messages = []
        while True:
            try:
                messages.append(self._queue.get_nowait())
            except queue.Empty:
                break
        return messages

    @property
    def closed(self):
        return self._closed


class Signals:
    def __init__(self):
        self.requiem = False
        self.era = None

    def accept(self, line):
        if '"activeMissionTag" : "' in line or 'activeMissionTag=' in line:
            tail = line.split('"activeMissionTag" : "', 1)[-1] if '"activeMissionTag" : "' in line else line.split('activeMissionTag=', 1)[1]
            self.requiem = 'VoidT5' in tail
            self.era = None if self.requiem else next((era for tag, era in _VOID_TIER_ERAS.items() if tag in tail), None)
            return False
        return ('Got rewards' in line or 'Created /Lotus/Interface/ProjectionRewardChoice.swf' in line) and not self.requiem


def reward_screen_closed(line):
    return any(marker in line for marker in (
        'ProjectionRewardChoice.lua: Reward choice force closed',
        'ProjectionRewardChoice.lua: Relic reward screen shut down',
    ))


def reward_screen_visible(lines, height, menu_scale=None):
    # Explicit screen title is required for recovery without a log event.
    # Prime names alone also occur in inventory, chat and relic selection.
    scale = _effective_menu_scale(height, menu_scale)
    min_y = max(0.0, _scale_hud_coord(0.0, scale) * height - 1.0)
    max_y = _scale_hud_coord(0.22, scale) * height
    title = ''.join(normalize(line['text']) for line in lines
                    if min_y <= line['y'] <= max_y and line.get('confidence', 0) >= .85)
    return (('虚空裂缝' in title or '虛空裂縫' in title) and
            any(word in title for word in ('奖励', '獎勵', '报酬', '報酬'))) or (
                'voidfissure' in title and 'reward' in title)


_PRIME_GARBLED = re.compile(r'pr[i1l]m[e3]|pr[i1l]rne|pnme|pr[i1l]ne|prme')
_CJK_REWARD_PARTS = (
    '蓝图', '藍圖', '总图', '總圖', '头部神经光元', '頭部神經光元',
    '机体', '機體', '系统', '系統', '枪管', '槍管', '枪机', '槍機',
    '枪托', '槍托', '握柄', '刀刃', '爪刃', '弓臂', '弓弦', '饰物', '飾物',
    '外壳', '外殼', '头部', '頭部', '连接器', '連接器', '镖袋', '鏢袋',
    '护手', '護手', '圆盘', '圓盤', '链条', '鏈條', '外甲', '机翼', '機翼',
    '靴子', '拳套', '锤头', '錘頭',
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
                if not isinstance(name, str):
                    continue
                cleaned = re.sub(r'<[^>]+>', '', name)
                key = normalize(cleaned)
                if key:
                    self.aliases.setdefault(key, set()).add(item['id'])
                    stripped = key.removeprefix('archwing')
                    if stripped and stripped != key:
                        self.aliases.setdefault(stripped, set()).add(item['id'])

        by_id = {item['id']: item for item in items}
        generic = {
            'Blueprint', 'Handle', 'Hilt', 'Blade', 'Blades', 'Barrel', 'Stock',
            'Receiver', 'Chassis', 'Neuroptics', 'Systems', 'Ornament', 'String',
            'Grip', 'Link', 'Pouch', 'Stars', 'Boot', 'Gauntlet', 'Head',
            'Upper Limb', 'Lower Limb', 'Carapace', 'Cerebrum', 'Guard', 'Disc', 'Chain',
        }
        generic_nested_bp = {'Harness Blueprint', 'Wings Blueprint', 'Systems Blueprint'}
        for parent in items:
            parent_en = re.sub(r'<[^>]+>', '', parent.get('name') or '').strip()
            parent_zh = re.sub(r'<[^>]+>', '', parent.get('zh') or '').strip()
            for part in (parent.get('recipe') or {}).get('parts', []):
                child = by_id.get(part['itemId'], {})
                child_en = re.sub(r'<[^>]+>', '', child.get('name') or '').strip()
                if child_en in generic:
                    child_zh = re.sub(r'<[^>]+>', '', child.get('zh') or '').strip() or {'Blueprint': '蓝图'}.get(child_en, '')
                    for name in (
                        parent_en + ' ' + child_en,
                        parent_zh + ' ' + child_zh,
                    ):
                        if normalize(name) and name.strip() not in (parent_zh, parent_en):
                            self.aliases.setdefault(normalize(name), set()).add(child['id'])
                for sub in (child.get('recipe') or {}).get('parts', []):
                    bp = by_id.get(sub['itemId'], {})
                    bp_en = re.sub(r'<[^>]+>', '', bp.get('name') or '').strip()
                    if bp_en not in generic_nested_bp:
                        continue
                    for name in (
                        parent_en + ' ' + bp_en,
                        parent_zh + ' ' + re.sub(r'<[^>]+>', '', bp.get('zh') or '').strip(),
                    ):
                        if normalize(name) and name.strip() not in (parent_zh, parent_en):
                            self.aliases.setdefault(normalize(name), set()).add(bp['id'])

        crafted_ids = {item['id'] for item in items if item.get('recipe')}
        self.reward_aliases = {}
        for key, ids in self.aliases.items():
            if not any(tok in key for tok in ('prime', 'forma', 'blueprint', '蓝图', '藍圖')):
                continue
            reward_only = ids - crafted_ids
            if reward_only:
                self.reward_aliases[key] = reward_only
        self.reward_ids = {item_id for ids in self.reward_aliases.values() for item_id in ids}

    def exact(self, text):
        _, stripped = parse_quantity_prefix(text)
        ids = self.aliases.get(normalize(stripped), set())
        return next(iter(ids)) if len(ids) == 1 else None

    def exact_reward(self, text):
        _, stripped = parse_quantity_prefix(text)
        ids = self.reward_aliases.get(normalize(stripped), set())
        return next(iter(ids)) if len(ids) == 1 else None

    def _unique_of(self, keys):
        for key in keys:
            ids = self.reward_aliases.get(key) or self.aliases.get(key)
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

    def prefix_reward(self, text, max_missing=3):
        """Recover a wrapped reward line whose trailing 1-3 chars were dropped by OCR, only when unique."""
        _, stripped = parse_quantity_prefix(text)
        query = normalize(stripped)
        if len(query) < 6 or query in self.aliases:
            return None
        all_ids = set()
        close_ids = set()
        for key, k_ids in self.reward_aliases.items():
            if key.startswith(query):
                all_ids.update(k_ids)
                if len(all_ids) > 1:
                    return None
                if 1 <= len(key) - len(query) <= max_missing:
                    close_ids.update(k_ids)
        return next(iter(close_ids)) if len(all_ids) == 1 and len(close_ids) == 1 else None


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


def reward_ocr_bands(width, height, settings):
    top, bottom = reward_scale_bounds(height, settings)
    _, top_vp, _, vh = hud_viewport(width, height)
    scale = _effective_menu_scale(height, settings)
    b0_start = min(height, top_vp + int(_scale_hud_coord(0.0, scale) * vh))
    b0_end = max(b0_start, min(height, top_vp + max(1, int(_scale_hud_coord(.22, scale) * vh))))
    b1_start = min(height, int(max(top, bottom - .12) * height))
    b1_end = max(b1_start, min(height, int(min(.6, bottom + .04) * height)))
    if b0_end >= b1_start:
        return [(min(b0_start, b1_start), max(b0_end, b1_end))]
    return [(b0_start, b0_end), (b1_start, b1_end)]


def reward_ocr(engine, image, settings):
    """Read title + reward strip together, preserving original coordinates."""
    from PIL import Image
    import numpy as np
    bands = reward_ocr_bands(image.width, image.height, settings)
    total_h = sum(b - a for a, b in bands)
    if total_h <= 0:
        return []
    canvas = Image.new('RGB', (image.width, total_h))
    offset, mapping = 0, []
    for a, b in bands:
        if b > a:
            canvas.paste(image.crop((0, a, image.width, b)), (0, offset))
            mapping.append((offset, offset + b - a, a))
            offset += b - a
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


def hud_viewport(width, height):
    """Return (left, top, vw, vh) for Warframe's centered 16:9 HUD on ultrawide displays."""
    if width <= 0 or height <= 0:
        return 0, 0, max(0, width), max(0, height)
    if width / height > 16 / 9 + 0.05:
        vw = int(round(height * 16 / 9))
        left = max(0, (width - vw) // 2)
        return left, 0, vw, height
    return 0, 0, width, height


def alternate_reward_scale(settings):
    mode = settings.get('mode', 'full')
    return dict(mode='legacy' if mode == 'full' else 'full', percent=100)


def recognize_reward_frame(engine, image, aliases, settings):
    """Run reward OCR with one alternate-scale fallback when 0 cards match on a live frame."""
    lines = reward_ocr(engine, image, settings)
    cards = reward_cards(lines, aliases, *image.size, menu_scale=settings)
    if cards:
        return lines, cards, settings
    alt = alternate_reward_scale(settings)
    alt_lines = reward_ocr(engine, image, alt)
    alt_cards = reward_cards(alt_lines, aliases, *image.size, menu_scale=alt)
    if alt_cards:
        return alt_lines, alt_cards, alt
    return lines, cards, settings


def _effective_menu_scale(height, settings):
    if not settings:
        return 1.0
    mode = settings.get('mode', 'full')
    percent = settings.get('percent', 100)
    if mode == 'custom':
        return max(0.25, min(1.0, percent / 100.0))
    if mode == 'legacy' and height > 1080:
        return 0.74
    return 1.0


def _scale_hud_coord(norm, scale):
    return max(0.0, min(1.0, 0.5 + scale * (norm - 0.5)))


def selection_title_ocr(engine, image, menu_scale=None):
    """Read only the top-left relic selection title ROI inside the HUD viewport, mapping coords back."""
    import numpy as np
    left, top, vw, vh = hud_viewport(image.width, image.height)
    scale = _effective_menu_scale(image.height, menu_scale)
    x0 = min(image.width - 1, left + int(_scale_hud_coord(0.0, scale) * vw))
    y0 = min(image.height - 1, top + int(_scale_hud_coord(0.0, scale) * vh))
    x1 = max(x0 + 1, min(image.width, left + max(1, int(_scale_hud_coord(.25, scale) * vw))))
    y1 = max(y0 + 1, min(image.height, top + max(1, int(_scale_hud_coord(.22, scale) * vh))))
    crop = image.crop((x0, y0, x1, y1)).convert('RGB')
    result, _ = engine(np.asarray(crop)[:, :, ::-1].copy())
    lines = lines_from_ocr(result)
    if x0 or y0:
        for line in lines:
            line['x'] += x0
            line['y'] += y0
    return lines


def crop_riven_region(image, mode_hint):
    """Crop bounded Riven card ROI inside HUD viewport, returning (cropped, offset_x, offset_y)."""
    width, height = image.width, image.height
    left, top, vw, vh = hud_viewport(width, height)
    if mode_hint in ('chat', 'chat-riven'):
        rx0, ry0, rx1, ry1 = 0.22, 0.06, 0.78, 0.94
    elif mode_hint in ('reroll', 'riven-reroll', 'comparison'):
        rx0, ry0, rx1, ry1 = 0.06, 0.06, 0.94, 0.94
    else:
        return image, 0, 0
    x0 = max(0, min(width - 1, left + int(rx0 * vw)))
    y0 = max(0, min(height - 1, top + int(ry0 * vh)))
    x1 = max(x0 + 1, min(width, left + int(rx1 * vw)))
    y1 = max(y0 + 1, min(height, top + int(ry1 * vh)))
    return image.crop((x0, y0, x1, y1)), x0, y0


def riven_ocr(engine, image, mode_hint):
    """Run OCR on the bounded Riven ROI and map line coordinates back to full-frame space."""
    import numpy as np
    cropped, offset_x, offset_y = crop_riven_region(image, mode_hint)
    result, _ = engine(np.asarray(cropped.convert('RGB'))[:, :, ::-1].copy())
    lines = lines_from_ocr(result)
    if offset_x or offset_y:
        for line in lines:
            line['x'] += offset_x
            line['y'] += offset_y
    return lines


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


def _is_self_advisor_or_ui_line(text):
    trimmed = (text or '').strip()
    if not trimmed:
        return False
    if '推荐【' in trimmed or '推荐[' in trimmed:
        return True
    lower = trimmed.lower()
    if lower.startswith('pick [') or lower.startswith('pick【'):
        return True
    norm = normalize(trimmed)
    return norm.startswith('ordis推荐') or norm.startswith('ordispick') or norm in ('复制奖励', 'copyrewards')


def _reward_card_is_better(candidate, incumbent):
    cand_matched = candidate.get('itemId') is not None
    inc_matched = incumbent.get('itemId') is not None
    if cand_matched != inc_matched:
        return cand_matched
    cand_conf = float(candidate.get('ocrConfidence') or 0.0)
    inc_conf = float(incumbent.get('ocrConfidence') or 0.0)
    if abs(cand_conf - inc_conf) > 1e-6:
        return cand_conf > inc_conf
    return len(normalize(candidate.get('text') or '')) > len(normalize(incumbent.get('text') or ''))


def _deduplicate_reward_cards(cards, width, height, bottom, menu_scale):
    if len(cards) <= 1 or width <= 0 or height <= 0:
        return cards
    left, _, vw, _ = hud_viewport(width, height)
    scale = _effective_menu_scale(height, menu_scale) if menu_scale is not None else 1.0

    max_row_dy = 0.06 * height
    expected_bottom_y = bottom * height
    best_anchor_cy = cards[0]['box'][1] + cards[0]['box'][3] * 0.5
    best_weight = 0
    best_baseline_dist = float('inf')
    for anchor in cards:
        anchor_cy = anchor['box'][1] + anchor['box'][3] * 0.5
        weight = sum(
            2 if c.get('itemId') is not None else 1
            for c in cards
            if abs((c['box'][1] + c['box'][3] * 0.5) - anchor_cy) <= max_row_dy
        )
        baseline_dist = abs((anchor['box'][1] + anchor['box'][3]) - expected_bottom_y)
        if weight > best_weight or (weight == best_weight and baseline_dist < best_baseline_dist):
            best_weight = weight
            best_baseline_dist = baseline_dist
            best_anchor_cy = anchor_cy
    cards = [c for c in cards if abs((c['box'][1] + c['box'][3] * 0.5) - best_anchor_cy) <= max_row_dy]
    if len(cards) <= 1:
        return cards

    min_slot_dx = 0.055 * scale * vw
    slot_deduped = []
    for card in cards:
        if slot_deduped:
            prev = slot_deduped[-1]
            prev_left = prev['box'][0]
            prev_right = prev_left + prev['box'][2]
            prev_cx = prev_left + prev['box'][2] * 0.5
            curr_left = card['box'][0]
            curr_right = curr_left + card['box'][2]
            curr_cx = curr_left + card['box'][2] * 0.5
            overlap_w = max(0.0, min(prev_right, curr_right) - max(prev_left, curr_left))
            min_w = max(1.0, min(prev['box'][2], card['box'][2]))
            if overlap_w >= 0.25 * min_w or abs(curr_cx - prev_cx) < min_slot_dx:
                if _reward_card_is_better(card, prev):
                    slot_deduped[-1] = card
                continue
        slot_deduped.append(card)
    cards = slot_deduped
    if len(cards) <= 1:
        return cards

    if menu_scale is not None:
        inner_min_x = left + _scale_hud_coord(0.14, scale) * vw
        inner_max_x = left + _scale_hud_coord(0.86, scale) * vw
        interior_ids = {
            c['itemId']
            for c in cards
            if c.get('itemId') is not None and inner_min_x <= (c['box'][0] + c['box'][2] * 0.5) <= inner_max_x
        }
        if interior_ids:
            cards = [
                c for c in cards
                if inner_min_x <= (c['box'][0] + c['box'][2] * 0.5) <= inner_max_x
                or c.get('itemId') not in interior_ids
            ]

    if len(cards) == 2 and cards[0].get('itemId') is not None and cards[0]['itemId'] == cards[1].get('itemId'):
        hud_cx = left + 0.5 * vw
        cx0 = cards[0]['box'][0] + cards[0]['box'][2] * 0.5
        cx1 = cards[1]['box'][0] + cards[1]['box'][2] * 0.5
        d0 = abs(cx0 - hud_cx)
        d1 = abs(cx1 - hud_cx)
        center_tol = 0.055 * scale * vw
        same_side = (cx0 - hud_cx) * (cx1 - hud_cx) > 0.0
        solo_centered_plus_outlier = min(d0, d1) <= center_tol and abs(((cx0 + cx1) * 0.5) - hud_cx) > center_tol
        if same_side or solo_centered_plus_outlier:
            cards = [cards[0]] if d0 <= d1 else [cards[1]]

    return cards


def reward_cards(lines, aliases, width, height, menu_scale=None):
    # Reward names occupy the central strip; cluster aligned wrapped lines before matching.
    _, _, vw, _ = hud_viewport(width, height)
    top, bottom = reward_scale_bounds(height, menu_scale) if menu_scale is not None else (.18, .55)
    candidates = [l for l in lines if top*height < l['y'] < min(.6,bottom+.035)*height and l['w'] < .44*vw and not _is_self_advisor_or_ui_line(l['text'])]
    groups = []
    for line in sorted(candidates, key=lambda l: l['y']):
        cx = line['x'] + line['w']/2
        group = next((g for g in groups if abs(cx-(g[0]['x']+g[0]['w']/2)) < .045*vw and -.01*height <= line['y']-(g[-1]['y']+g[-1]['h']) < .045*height), None)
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
                    item = aliases.exact_reward(text)
                if item is None and _is_reward_candidate_text(text):
                    fuzzy = aliases.fuzzy_reward(text)
                    if fuzzy is not None:
                        item, score = fuzzy
                        exact = False
                if item is None and _is_reward_candidate_text(text):
                    prefixed = aliases.prefix_reward(text)
                    if prefixed is not None:
                        item = prefixed
                        score = 0.95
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
        if item not in aliases.reward_ids:
            continue
        x, y = min(l['x'] for l in used), min(l['y'] for l in used)
        cards.append(dict(itemId=item, text=text, quantity=qty, matchStatus='matched', ocrConfidence=min(l['confidence'] for l in used), box=[x, y, max(l['x']+l['w'] for l in used)-x, max(l['y']+l['h'] for l in used)-y]))
    cards.sort(key=lambda c: c['box'][0])
    cards = _deduplicate_reward_cards(cards, width, height, bottom, menu_scale)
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


def relic_selection_era(lines,width,height,menu_scale=None):
    """Only the explicit tier heading inside the selection title crop, never list entries."""
    aliases={'Lith':('lith','古纪','古紀','古世纪','古世紀'),'Meso':('meso','前纪','前紀','前世纪','前世紀'),'Neo':('neo','中纪','中紀','中世纪','中世紀'),'Axi':('axi','后纪','後紀','后世纪','後世紀'),'Requiem':('requiem','安魂')}
    left,top,vw,vh=hud_viewport(width,height)
    scale=_effective_menu_scale(height,menu_scale)
    min_x=max(0.0,_scale_hud_coord(0.0,scale)*vw-1.0)
    min_y=max(0.0,_scale_hud_coord(0.0,scale)*vh-1.0)
    max_x=_scale_hud_coord(.21,scale)*vw
    max_y=_scale_hud_coord(.21,scale)*vh
    found=set()
    for row in lines:
        rel_x=row.get('x',-1)-left
        rel_y=row.get('y',-1)-top
        if row.get('confidence',0)<.85 or rel_x<min_x or rel_y<min_y or rel_x+row['w']>max_x or rel_y+row['h']>max_y:
            continue
        value=row.get('text','').strip().casefold()
        if (('裂缝' in value or '裂縫' in value or re.search(r'(?<![a-z])fissure(?![a-z])', value))
                and '遗物' not in value and '遺物' not in value
                and not re.search(r'(?<![a-z])relics?(?![a-z])', value)):
            continue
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

    def close(self):
        if self.session_id is None:
            return None
        result = ('relic-selection-ended', dict(selectionSession=self.session_id))
        self.session_id, self.era, self.misses = None, None, 0
        return result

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
    'Are you sure you want to cycle',
    '循环裂罅',
    '循環裂罅',
    '洗练裂罅',
    '洗練裂罅',
    '重洗裂罅',
    '你确定要循环',
    '你確定要循環',
    '/Lotus/Language/Mods/CycleRiven',
    '/Lotus/Language/Menu/CycleRiven',
)
RIVEN_HUD_VIS_MARKER = 'ThemedDetailedPurchaseDialog.lua: DBG: HudVis '
RIVEN_REROLL_CLOSE_MARKERS = (
    'ytes of recycled effects',
    'NpcManager::ClearAgents() ReadyToCreateAgents = false',
)
SELECTION_OPEN_MARKER = 'ThemedProjectionManager.lua: LoadingCompleteEnd'


def riven_screen_closed(line, state):
    """Track Riven chat HudVis drop and reroll teardown markers to stop OCR immediately."""
    closed = False
    if any(marker in line for marker in RIVEN_REROLL_MARKERS):
        state['reroll_active'] = True
    elif state.get('reroll_active') and any(marker in line for marker in RIVEN_REROLL_CLOSE_MARKERS):
        state['reroll_active'] = False
        closed = True
    if RIVEN_HUD_VIS_MARKER in line:
        tail = line.split(RIVEN_HUD_VIS_MARKER, 1)[1].strip()
        token = tail.split(None, 1)[0] if tail else ''
        try:
            value = int(token)
        except ValueError:
            value = None
        if value is not None:
            prev = state.get('hud_vis', 0)
            if value < prev:
                closed = True
            state['hud_vis'] = value
    return closed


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
        self.last_era = None
        self.reward_due = None
        self.reward_until = 0.0
        self.reward_next = 0.0
        self.reward_session = None
        self.reward_seen = False
        self.reward_misses = 0
        self.selection_due = None
        self.selection_next = now + self.SELECTION_IDLE_INTERVAL
        self.pending_selection_era = None
        self.pending_selection_after_reward = False
        self.riven_due = None
        self.riven_until = 0.0
        self.riven_next = 0.0
        self.riven_mode = None
        self.riven_seen = False
        self.riven_misses = 0
        self._riven_close_state = {'hud_vis': 0, 'reroll_active': False}
        self.inventory_next = now

    def open_riven(self, now, mode):
        if mode == 'chat':
            delay, window = self.RIVEN_CHAT_DELAY, self.RIVEN_CHAT_WINDOW
        elif mode == 'reroll':
            delay, window = self.RIVEN_REROLL_DELAY, self.RIVEN_REROLL_WINDOW
            self._riven_close_state['reroll_active'] = True
        else:
            return
        self.riven_due = now + delay
        self.riven_next = self.riven_due
        self.riven_until = max(self.riven_until, now + window)
        self.riven_mode = mode
        self.riven_seen = False
        self.riven_misses = 0

    def on_control(self, msg, now, signals):
        if not isinstance(msg, dict):
            return None
        kind = msg.get('type')
        if kind == 'reward-open':
            era = _normalize_era(msg.get('era'))
            if era is not None:
                self.last_era = era
            if not signals.requiem and now - self.last_reward > 2.0:
                self.open_reward(now)
            return None
        if kind == 'reward-close':
            self.clear_reward()
            return 'relic-rewards-ended'
        if kind == 'selection-open':
            era = _normalize_era(msg.get('era'))
            after_reward = bool(msg.get('afterReward'))
            if after_reward and era is not None:
                self.last_era = era
            if now - self.last_console > 1.0:
                self.selection_due = now + self.SELECTION_DELAY
                self.pending_selection_era = (era or self.last_era) if after_reward else None
                self.pending_selection_after_reward = after_reward
            return None
        if kind == 'selection-close':
            self.selection_due = None
            self.pending_selection_era = None
            self.pending_selection_after_reward = False
            self.selection_next = max(self.selection_next, now + 6.0)
            return 'relic-selection-ended'
        if kind == 'riven-open':
            mode = msg.get('mode')
            if mode in ('chat', 'reroll'):
                self.open_riven(now, mode)
            return None
        if kind == 'riven-close':
            self.clear_riven()
            return None
        if kind == 'mission-era':
            if 'requiem' in msg:
                signals.requiem = bool(msg.get('requiem'))
            era = _normalize_era(msg.get('era'))
            if signals.requiem:
                self.last_era = None
            elif era is not None:
                self.last_era = era
            elif 'era' in msg and msg['era'] is None:
                self.last_era = None
            return None
        return None

    def resolve_selection_era(self, detected_era):
        if detected_era in VALID_FISSURE_ERAS:
            self.last_era = detected_era
        fallback = None
        if detected_era is None and self.pending_selection_after_reward:
            fallback = self.pending_selection_era or self.last_era
        self.pending_selection_era = None
        self.pending_selection_after_reward = False
        return detected_era or fallback

    def on_log_line(self, line, now, signals):
        closed = False
        if reward_screen_closed(line):
            self.clear_reward()
            closed = True
        if 'UIConsoleTrigger::Open()' in line:
            self.last_console = now
        if SELECTION_OPEN_MARKER in line and now - self.last_console > 1.0:
            after_reward = now - self.last_reward < 23.0
            self.selection_due = now + self.SELECTION_DELAY
            self.pending_selection_after_reward = after_reward
            self.pending_selection_era = self.last_era if after_reward else None
        if RIVEN_CHAT_MARKER in line:
            self.open_riven(now, 'chat')
        elif any(marker in line for marker in RIVEN_REROLL_MARKERS):
            self.open_riven(now, 'reroll')
        if riven_screen_closed(line, self._riven_close_state):
            self.clear_riven()
        selection_closed = False
        if any(marker in line for marker in (
            'MapRedux.lua: Confirm sector ',
            'ThemedSquadOverlay.lua: Host loading',
            'ThemedSquadOverlay.lua: Client loading',
            'ThemedSquadOverlay.lua: Lobby::Host_StartMatch',
        )):
            self.selection_due = None
            self.pending_selection_era = None
            self.pending_selection_after_reward = False
            self.selection_next = max(self.selection_next, now + 6.0)
            selection_closed = True
        if 'Chat [' not in line and any(marker in line for marker in (
            'Level=/Lotus/Levels/Proc/PlayerShip/',
            'EIDOLONMP: Going back to hub',
            'MainMenu::LoginDone',
            '/Lotus/Interface/Liset',
            'LisetMain.lua',
            'Returning to Liset',
            'Returning to Orbiter',
        )):
            self.last_era = None
            self.last_reward = -100.0
            self.pending_selection_era = None
            self.pending_selection_after_reward = False
            signals.era = None
            signals.requiem = False
        if '"activeMissionTag" : "' in line or 'activeMissionTag=' in line:
            signals.accept(line)
            self.last_era = None if signals.requiem else getattr(signals, 'era', None)
        elif signals.accept(line) and now - self.last_reward > 2.0:
            self.open_reward(now)
        if closed:
            return 'relic-rewards-ended'
        return 'relic-selection-ended' if selection_closed else None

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
        self._riven_close_state['reroll_active'] = False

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

    inbox = None if args.once_image else ControlInbox()

    while parent_alive(args.parent_pid):
        now = time.monotonic()
        if inbox is not None:
            for msg in inbox.poll():
                control_event = scheduler.on_control(msg, now, signals)
                if control_event == 'relic-rewards-ended':
                    with CaptureRecord() as capture:
                        capture.emit('relic-rewards-ended', capturedAt=timestamp(), evidence='game-log')
                elif control_event == 'relic-selection-ended':
                    ended = selection_session.close()
                    if ended:
                        kind, fields = ended
                        with CaptureRecord() as capture:
                            capture.emit(kind, capturedAt=timestamp(), evidence='ocr', **fields)
        for line in tail.poll():
            log_event = scheduler.on_log_line(line, now, signals)
            if log_event == 'relic-rewards-ended':
                with CaptureRecord() as capture:
                    capture.emit('relic-rewards-ended', capturedAt=timestamp(), evidence='game-log')
            elif log_event == 'relic-selection-ended':
                ended = selection_session.close()
                if ended:
                    kind, fields = ended
                    with CaptureRecord() as capture:
                        capture.emit(kind, capturedAt=timestamp(), evidence='ocr', **fields)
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
                        lines, cards, used_scale = recognize_reward_frame(engine, image, aliases, settings)
                        matched = bool(cards and relic_selection_era(lines, *image.size, menu_scale=used_scale) is None)
                        if matched:
                            capture.emit('relic', rewardSession=scheduler.reward_session, capturedAt=timestamp(), status='matched' if all(c.get('itemId') for c in cards) else 'partial', cards=cards)
                        if scheduler.record_reward_result(matched, time.monotonic(), dark=False):
                            capture.emit('relic-rewards-ended', capturedAt=timestamp(), evidence='ocr')
                    elif action == 'selection':
                        lines = selection_title_ocr(engine, image, menu_scale=settings)
                        reward_visible = reward_screen_visible(lines, image.height, menu_scale=settings) and not signals.requiem
                        if reward_visible:
                            if scheduler.reward_session is None:
                                scheduler.open_reward(time.monotonic(), immediate=True)
                            if not is_dark_frame(image):
                                reward_lines, cards, used_scale = recognize_reward_frame(engine, image, aliases, settings)
                                matched = bool(cards and relic_selection_era(reward_lines, *image.size, menu_scale=used_scale) is None)
                                if matched:
                                    capture.emit('relic', rewardSession=scheduler.reward_session, capturedAt=timestamp(), status='matched' if all(c.get('itemId') for c in cards) else 'partial', cards=cards)
                                if scheduler.record_reward_result(matched, time.monotonic(), dark=False):
                                    capture.emit('relic-rewards-ended', capturedAt=timestamp(), evidence='ocr')
                        detected_era = relic_selection_era(lines, *image.size, menu_scale=settings)
                        effective_era = detected_era if reward_visible else scheduler.resolve_selection_era(detected_era)
                        selection = selection_session.observe(effective_era, time.monotonic())
                        if selection_session.session_id is not None:
                            scheduler.selection_next = min(scheduler.selection_next, time.monotonic() + scheduler.SELECTION_ACTIVE_INTERVAL)
                        if selection:
                            kind, fields = selection
                            capture.emit(kind, capturedAt=timestamp(), evidence='ocr', **fields)
                    elif action == 'riven':
                        lines = riven_ocr(engine, image, scheduler.riven_mode)
                        found = emit_riven_events(capture, lines, image.size, scheduler.riven_mode)
                        if not found and scheduler.riven_mode in ('chat', 'chat-riven', 'reroll', 'riven-reroll', 'comparison'):
                            lines = full_ocr(engine, image)
                            found = emit_riven_events(capture, lines, image.size, scheduler.riven_mode)
                        scheduler.record_riven_result(found, time.monotonic())
                        for candidate in candidates('\n'.join(line['text'] for line in lines)):
                            capture.emit('trade-candidate', capturedAt=timestamp(), candidate=candidate)
                    elif action == 'inventory':
                        lines = full_ocr(engine, image)
                        observations = inventory_observations(lines, aliases, *image.size)
                        if confirm.accept(observations):
                            capture.emit('inventory', capturedAt=timestamp(), source='screen-ocr', observations=observations)
                        for candidate in candidates('\n'.join(line['text'] for line in lines)):
                            capture.emit('trade-candidate', capturedAt=timestamp(), candidate=candidate)
                    elif action == 'once':
                        lines = reward_ocr(engine, image, settings)
                        title_visible = reward_screen_visible(lines, image.height, menu_scale=settings)
                        cards = reward_cards(lines, aliases, *image.size, menu_scale=settings)
                        if not title_visible and not cards:
                            lines = full_ocr(engine, image)
                            cards = reward_cards(lines, aliases, *image.size, menu_scale=settings)
                        selection = selection_session.observe(relic_selection_era(lines, *image.size, menu_scale=settings), time.monotonic())
                        if selection:
                            kind, fields = selection
                            capture.emit(kind, capturedAt=timestamp(), evidence='synthetic-ocr', **fields)
                        emit_riven_events(capture, lines, image.size, None)
                        for candidate in candidates('\n'.join(line['text'] for line in lines)):
                            capture.emit('trade-candidate', capturedAt=timestamp(), candidate=candidate)
                        if cards and relic_selection_era(lines, *image.size, menu_scale=settings) is None:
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
