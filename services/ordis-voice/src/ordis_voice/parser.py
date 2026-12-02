"""Markup parser and streaming text chunker for dual-state Cephalon synthesis."""

from __future__ import annotations

import math
import re

from .models import Segment, VoiceMode

_GLITCH_TAG_RE = re.compile(r"<(?P<close>/)?glitch(?=\s|>)(?P<attrs>[^>]*)>", re.IGNORECASE)
_INTENSITY_ATTR_RE = re.compile(
    r'^\s*intensity\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\s"\']+))\s*$',
    re.IGNORECASE,
)
_SENTENCE_END_RE = re.compile(
    r'(?:[。！？；!?;]+|\.+(?![A-Za-z0-9.]))[”"’\'）)》】\]]*'
)
_CLAUSE_END_RE = re.compile(r'[，,、]+[”"’\'）)》】\]]*')
_TOKEN_RE = re.compile(r"\S+")


class MarkupParseError(ValueError):
    """Raised when `<glitch>` markup syntax or attributes are invalid."""


def _parse_glitch_intensity(attrs: str) -> float:
    stripped = attrs.strip()
    if not stripped:
        return 1.0

    match = _INTENSITY_ATTR_RE.match(stripped)
    if match is None:
        raise MarkupParseError(f"Invalid <glitch> tag attributes: {stripped!r}")

    raw_value = next(group for group in match.groups() if group is not None)
    try:
        intensity = float(raw_value)
    except ValueError as exc:
        raise MarkupParseError(f"Invalid glitch intensity value: {raw_value!r}") from exc

    if not math.isfinite(intensity) or not 0.0 <= intensity <= 2.0:
        raise MarkupParseError(
            f"Glitch intensity must be within [0.0, 2.0], got {raw_value!r}"
        )
    return intensity


def parse_markup(text: str, *, strict: bool = False) -> list[Segment]:
    """Parse `<glitch>` markup into sequential normal/glitch segments."""
    segments: list[Segment] = []
    intensity_stack: list[float] = []
    buffer_parts: list[str] = []
    pos = 0

    def flush() -> None:
        if not buffer_parts:
            return
        chunk = "".join(buffer_parts).strip()
        buffer_parts.clear()
        if not chunk:
            return
        if intensity_stack:
            mode = VoiceMode.GLITCH
            intensity = intensity_stack[-1]
        else:
            mode = VoiceMode.NORMAL
            intensity = 1.0
        segments.append(
            Segment(
                mode=mode,
                text=chunk,
                intensity=intensity,
                index=len(segments),
            )
        )

    for match in _GLITCH_TAG_RE.finditer(text):
        if match.start() > pos:
            buffer_parts.append(text[pos : match.start()])
        pos = match.end()

        is_close = match.group("close") is not None
        attrs = match.group("attrs") or ""

        if is_close:
            if attrs.strip():
                raise MarkupParseError(
                    f"Closing </glitch> tag must not contain attributes: {attrs.strip()!r}"
                )
            if not intensity_stack:
                if strict:
                    raise MarkupParseError("Stray closing </glitch> tag without matching <glitch>")
                continue
            if len(intensity_stack) == 1:
                flush()
                intensity_stack.pop()
            else:
                prev_intensity = intensity_stack[-1]
                parent_intensity = intensity_stack[-2]
                if prev_intensity != parent_intensity:
                    flush()
                intensity_stack.pop()
            continue

        intensity = _parse_glitch_intensity(attrs)
        if intensity_stack:
            if strict:
                raise MarkupParseError("Nested <glitch> tag is not allowed in strict mode")
            if intensity != intensity_stack[-1]:
                flush()
            intensity_stack.append(intensity)
        else:
            flush()
            intensity_stack.append(intensity)

    if pos < len(text):
        buffer_parts.append(text[pos:])

    if intensity_stack and strict:
        raise MarkupParseError("Unclosed <glitch> tag")

    flush()
    return segments


def _split_spans_by_pattern(text: str, pattern: re.Pattern[str]) -> list[tuple[int, int]]:
    spans: list[tuple[int, int]] = []
    cursor = 0
    for match in pattern.finditer(text):
        end = match.end()
        if text[cursor:end].strip():
            spans.append((cursor, end))
        cursor = end
    if cursor < len(text) and text[cursor:].strip():
        spans.append((cursor, len(text)))
    return spans


def _split_by_whitespace_or_chars(text: str, max_chars: int) -> list[str]:
    stripped = text.strip()
    if not stripped:
        return []
    if len(stripped) <= max_chars:
        return [stripped]

    token_spans = [(m.start(), m.end()) for m in _TOKEN_RE.finditer(stripped)]
    if len(token_spans) <= 1:
        return [
            stripped[i : i + max_chars]
            for i in range(0, len(stripped), max_chars)
            if stripped[i : i + max_chars].strip()
        ]

    chunks: list[str] = []
    group_start: int | None = None
    group_end: int | None = None

    for start, end in token_spans:
        token = stripped[start:end]
        if len(token) > max_chars:
            if group_start is not None and group_end is not None:
                chunks.append(stripped[group_start:group_end].strip())
                group_start = None
                group_end = None
            chunks.extend(
                token[i : i + max_chars] for i in range(0, len(token), max_chars)
            )
            continue

        if group_start is None:
            group_start = start
            group_end = end
        else:
            candidate = stripped[group_start:end].strip()
            if len(candidate) <= max_chars:
                group_end = end
            else:
                chunks.append(stripped[group_start:group_end].strip())
                group_start = start
                group_end = end

    if group_start is not None and group_end is not None:
        chunks.append(stripped[group_start:group_end].strip())
    return [c for c in chunks if c]


def _pack_spans(
    text: str,
    spans: list[tuple[int, int]],
    max_chars: int,
    overflow_splitter,
) -> list[str]:
    chunks: list[str] = []
    group_start: int | None = None
    group_end: int | None = None

    def flush_group() -> None:
        nonlocal group_start, group_end
        if group_start is not None and group_end is not None:
            piece = text[group_start:group_end].strip()
            if piece:
                chunks.append(piece)
        group_start = None
        group_end = None

    for start, end in spans:
        unit = text[start:end].strip()
        if not unit:
            continue
        if len(unit) > max_chars:
            flush_group()
            chunks.extend(overflow_splitter(unit, max_chars))
            continue

        if group_start is None:
            group_start = start
            group_end = end
        else:
            candidate = text[group_start:end].strip()
            if len(candidate) <= max_chars:
                group_end = end
            else:
                flush_group()
                group_start = start
                group_end = end

    flush_group()
    return chunks


def _split_long_sentence(sentence: str, max_chars: int) -> list[str]:
    clause_spans = _split_spans_by_pattern(sentence, _CLAUSE_END_RE)
    if len(clause_spans) <= 1:
        return _split_by_whitespace_or_chars(sentence, max_chars)
    return _pack_spans(sentence, clause_spans, max_chars, _split_by_whitespace_or_chars)


def _split_paragraph(paragraph: str, max_chars: int) -> list[str]:
    stripped = paragraph.strip()
    if not stripped:
        return []
    if len(stripped) <= max_chars:
        return [stripped]

    sentence_spans = _split_spans_by_pattern(stripped, _SENTENCE_END_RE)
    if len(sentence_spans) <= 1:
        return _split_long_sentence(stripped, max_chars)
    return _pack_spans(stripped, sentence_spans, max_chars, _split_long_sentence)


def _split_text_for_streaming(text: str, max_chars: int) -> list[str]:
    stripped = text.strip()
    if not stripped:
        return []
    if len(stripped) <= max_chars:
        return [stripped]

    chunks: list[str] = []
    for raw_line in stripped.splitlines():
        chunks.extend(_split_paragraph(raw_line, max_chars))
    return chunks


def split_segments_for_streaming(
    segments: list[Segment], max_chars: int = 80
) -> list[Segment]:
    """Split long segments along natural CN/EN boundaries for streaming synthesis."""
    if max_chars <= 0:
        raise ValueError(f"max_chars must be positive, got {max_chars}")

    result: list[Segment] = []
    for segment in segments:
        for chunk in _split_text_for_streaming(segment.text, max_chars):
            result.append(
                Segment(
                    mode=segment.mode,
                    text=chunk,
                    intensity=segment.intensity,
                    index=len(result),
                )
            )
    return result
