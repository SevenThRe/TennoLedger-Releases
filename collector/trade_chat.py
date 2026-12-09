"""Extract trade intentions only. A whisper never proves a completed trade."""
import hashlib
import re

_PATTERNS = [
    re.compile(
        r'(?:want to|would like to)\s+(buy|sell):?\s*([x×]\s*\d+\s+)?'
        r'(?:\[([^\[\]\r\n]+?)\]|["“]([^"“”\r\n]+?)["”])'
        r'([^\[\]"“”\r\n]{0,40}?)\bfor\s+(\d+)\s*(?:platinum|plat|p)\b',
        re.I,
    ),
    re.compile(
        r'(购买|出售|收购)[:：]?\s*([x×]\s*\d+\s+)?'
        r'(?:[\[【]([^\[\]【】\r\n]+?)[\]】]|["“]([^"“”\r\n]+?)["”])'
        r'([^\[\]【】"“”\r\n]{0,40}?)(\d+)\s*白金',
        re.I,
    ),
]
_QTY_RE = re.compile(r'(?:\bquantity\s*[:=]?\s*(\d+)\b|(?:^|[^a-zA-Z0-9_])[x×]\s*(\d+)\b)', re.I)
_PARTNER_SPLIT_RE = re.compile(r'["“”\]】]')
_HANDLE_ALLOWED = re.compile(r'^[A-Za-z0-9_.-]{2,32}$')


def _gap_crosses_whisper(gap):
    lower = gap.lower()
    return (
        'want to' in lower
        or 'would like to' in lower
        or '购买' in gap
        or '出售' in gap
        or '收购' in gap
    )


def _extract_partner(prefix):
    line = prefix.rsplit('\n', 1)[-1]
    idx = max(line.rfind(':'), line.rfind('：'))
    if idx < 0:
        return None
    before_colon = line[:idx]
    tail = _PARTNER_SPLIT_RE.split(before_colon)[-1].strip()
    cleaned = tail.lstrip('[0123456789:] \t')
    token = cleaned.split()[0] if cleaned.split() else ''
    candidate = re.sub(r'^[^A-Za-z0-9_.-]+|[^A-Za-z0-9_.-]+$', '', token)
    if _HANDLE_ALLOWED.match(candidate) and any(ch.isalpha() and ch.isascii() for ch in candidate):
        return candidate
    return None


def _extract_quantity(prefix, gap):
    for segment in (prefix, gap):
        if not segment:
            continue
        qty_match = _QTY_RE.search(segment)
        if qty_match:
            raw_qty = int(qty_match.group(1) or qty_match.group(2))
            if 1 <= raw_qty <= 999:
                return raw_qty
    return 1


def candidates(text):
    result = []
    for pattern in _PATTERNS:
        for match in pattern.finditer(text):
            intent = match.group(1).lower()
            qty_prefix = match.group(2) or ''
            name = match.group(3) if match.group(3) is not None else match.group(4)
            if not name:
                continue
            gap = match.group(5) or ''
            if _gap_crosses_whisper(gap):
                continue
            amount = int(match.group(6))
            if not 0 < amount <= 1000000000:
                continue
            quantity = _extract_quantity(qty_prefix, gap)
            fingerprint = hashlib.sha256(match.group(0).casefold().encode()).hexdigest()
            row = dict(
                id=fingerprint,
                name=name.strip(),
                platinum=amount,
                quantity=quantity,
                intent=intent,
                source='chat-ocr',
                status='pending',
            )
            partner = _extract_partner(text[:match.start()])
            if partner:
                row['partner'] = partner
            result.append(row)
    return result
