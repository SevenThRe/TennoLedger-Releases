"""Behavior tests for markup parsing and streaming segmentation."""

from __future__ import annotations

import pytest

from ordis_voice.models import Segment, VoiceMode
from ordis_voice.parser import (
    MarkupParseError,
    parse_markup,
    split_segments_for_streaming,
)


def test_parse_plain_text_cn_and_en() -> None:
    segments = parse_markup("Operator, 指挥官，system status is nominal. x < 5 and <glitch_note>.")
    assert segments == [
        Segment(
            mode=VoiceMode.NORMAL,
            text="Operator, 指挥官，system status is nominal. x < 5 and <glitch_note>.",
            intensity=1.0,
            index=0,
        )
    ]


def test_parse_alternating_normal_and_glitch_with_intensity_variants() -> None:
    text = (
        '指挥官，请查看库存 <glitch>立即摧毁</glitch> '
        'I mean <GLITCH intensity = "1.4">ANNIHILATE</GLITCH> '
        "everything <Glitch INTENSITY='0.6'>safely</Glitch>."
    )
    segments = parse_markup(text)
    assert segments == [
        Segment(mode=VoiceMode.NORMAL, text="指挥官，请查看库存", intensity=1.0, index=0),
        Segment(mode=VoiceMode.GLITCH, text="立即摧毁", intensity=1.0, index=1),
        Segment(mode=VoiceMode.NORMAL, text="I mean", intensity=1.0, index=2),
        Segment(mode=VoiceMode.GLITCH, text="ANNIHILATE", intensity=1.4, index=3),
        Segment(mode=VoiceMode.NORMAL, text="everything", intensity=1.0, index=4),
        Segment(mode=VoiceMode.GLITCH, text="safely", intensity=0.6, index=5),
        Segment(mode=VoiceMode.NORMAL, text=".", intensity=1.0, index=6),
    ]


def test_parse_drops_empty_and_whitespace_segments_and_reindexes() -> None:
    assert parse_markup("   \n\t  ") == []
    assert parse_markup("  <glitch>   </glitch>  ") == []

    segments = parse_markup("  <glitch>   </glitch>  Hello  <glitch>  ERR  </glitch>   ")
    assert segments == [
        Segment(mode=VoiceMode.NORMAL, text="Hello", intensity=1.0, index=0),
        Segment(mode=VoiceMode.GLITCH, text="ERR", intensity=1.0, index=1),
    ]


@pytest.mark.parametrize("intensity_str", ["0.0", "2.0", "1", "0.75"])
def test_parse_valid_boundary_intensities(intensity_str: str) -> None:
    segments = parse_markup(f'<glitch intensity="{intensity_str}">burst</glitch>')
    assert len(segments) == 1
    assert segments[0].mode == VoiceMode.GLITCH
    assert segments[0].intensity == pytest.approx(float(intensity_str))


@pytest.mark.parametrize(
    "bad_markup",
    [
        '<glitch intensity="-0.1">bad</glitch>',
        '<glitch intensity="2.01">bad</glitch>',
        '<glitch intensity="abc">bad</glitch>',
        '<glitch intensity="nan">bad</glitch>',
        '<glitch intensity="inf">bad</glitch>',
        '<glitch level="1.0">bad</glitch>',
        '<glitch>bad</glitch extra="1">',
    ],
)
def test_parse_invalid_intensity_or_attributes_raises(bad_markup: str) -> None:
    with pytest.raises(MarkupParseError):
        parse_markup(bad_markup, strict=False)
    with pytest.raises(MarkupParseError):
        parse_markup(bad_markup, strict=True)


def test_strict_mode_rejects_unclosed_nested_and_stray_tags() -> None:
    with pytest.raises(MarkupParseError):
        parse_markup("Hello <glitch>unclosed", strict=True)

    with pytest.raises(MarkupParseError):
        parse_markup("Hello </glitch> world", strict=True)

    with pytest.raises(MarkupParseError):
        parse_markup("<glitch>outer <glitch>inner</glitch></glitch>", strict=True)


def test_non_strict_mode_handles_unclosed_stray_and_nested_cleanly() -> None:
    unclosed = parse_markup("Stand by <glitch intensity='1.5'>OVERRIDE", strict=False)
    assert unclosed == [
        Segment(mode=VoiceMode.NORMAL, text="Stand by", intensity=1.0, index=0),
        Segment(mode=VoiceMode.GLITCH, text="OVERRIDE", intensity=1.5, index=1),
    ]

    stray = parse_markup("Hello </glitch>Operator", strict=False)
    assert stray == [
        Segment(mode=VoiceMode.NORMAL, text="Hello Operator", intensity=1.0, index=0),
    ]

    nested_same = parse_markup("<glitch>alpha <glitch>beta</glitch> gamma</glitch>", strict=False)
    assert nested_same == [
        Segment(mode=VoiceMode.GLITCH, text="alpha beta gamma", intensity=1.0, index=0),
    ]

    nested_diff = parse_markup(
        "<glitch intensity='1.0'>alpha <glitch intensity='1.8'>beta</glitch> gamma</glitch>",
        strict=False,
    )
    assert nested_diff == [
        Segment(mode=VoiceMode.GLITCH, text="alpha", intensity=1.0, index=0),
        Segment(mode=VoiceMode.GLITCH, text="beta", intensity=1.8, index=1),
        Segment(mode=VoiceMode.GLITCH, text="gamma", intensity=1.0, index=2),
    ]


def test_split_preserves_short_segments_and_reindexes() -> None:
    segments = [
        Segment(mode=VoiceMode.NORMAL, text="Hello v1.5.", intensity=1.0, index=4),
        Segment(mode=VoiceMode.GLITCH, text="PURGE!", intensity=1.6, index=9),
    ]
    out = split_segments_for_streaming(segments, max_chars=40)
    assert out == [
        Segment(mode=VoiceMode.NORMAL, text="Hello v1.5.", intensity=1.0, index=0),
        Segment(mode=VoiceMode.GLITCH, text="PURGE!", intensity=1.6, index=1),
    ]


def test_split_respects_cn_en_sentences_and_newlines_without_breaking_versions_or_decimals() -> None:
    text = (
        "TennoLedger v1.5 is online! Calibration drift is 0.05 today. "
        "请升级至版本 v2.1.3。检查数值 3.14 是否正常！\n"
        "All systems nominal."
    )
    out = split_segments_for_streaming([Segment(VoiceMode.NORMAL, text, 1.0, 0)], max_chars=36)

    assert len(out) >= 4
    assert all(len(seg.text) <= 36 for seg in out)
    assert [seg.index for seg in out] == list(range(len(out)))
    joined = " ".join(seg.text for seg in out)
    assert "v1.5" in joined
    assert "0.05" in joined
    assert "v2.1.3" in joined
    assert "3.14" in joined
    assert any("v1.5" in seg.text for seg in out)
    assert any("v2.1.3" in seg.text for seg in out)
    assert any("3.14" in seg.text for seg in out)
    assert out[-1].text == "All systems nominal."


def test_split_falls_back_to_clauses_whitespace_and_chars() -> None:
    cn_clauses = "指挥官，星图导航模块已经完成初始化，正在同步轨道舱数据，请稍候片刻。"
    cn_out = split_segments_for_streaming(
        [Segment(VoiceMode.GLITCH, cn_clauses, 1.3, 0)], max_chars=16
    )
    assert len(cn_out) >= 3
    assert all(len(seg.text) <= 16 for seg in cn_out)
    assert all(seg.mode == VoiceMode.GLITCH and seg.intensity == pytest.approx(1.3) for seg in cn_out)
    assert "".join(seg.text for seg in cn_out) == cn_clauses

    en_words = "one two three four five six seven eight"
    en_out = split_segments_for_streaming(
        [Segment(VoiceMode.NORMAL, en_words, 1.0, 0)], max_chars=12
    )
    assert all(len(seg.text) <= 12 for seg in en_out)
    assert " ".join(seg.text for seg in en_out) == en_words

    unbroken = "ABCDEFGHIJKLMNOPQ"
    char_out = split_segments_for_streaming(
        [Segment(VoiceMode.GLITCH, unbroken, 1.7, 0)], max_chars=5
    )
    assert [seg.text for seg in char_out] == ["ABCDE", "FGHIJ", "KLMNO", "PQ"]
    assert [seg.index for seg in char_out] == [0, 1, 2, 3]
    assert all(seg.mode == VoiceMode.GLITCH and seg.intensity == pytest.approx(1.7) for seg in char_out)


def test_split_rejects_non_positive_max_chars() -> None:
    with pytest.raises(ValueError):
        split_segments_for_streaming([Segment(VoiceMode.NORMAL, "Hi")], max_chars=0)
