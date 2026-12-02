"""Unit tests for per-process audio capture and VAD utterance splitting."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from ordis_voice.capture import (
    CaptureError,
    UtteranceSegmenter,
    parse_tasklist_csv,
    pcm_bytes_to_mono_float32,
    record_process_audio,
    split_audio_file,
)
from ordis_voice.cli import main


def _tone(sr: int, duration_sec: float, freq_hz: float = 320.0, amp: float = 0.25) -> np.ndarray:
    t = np.arange(round(sr * duration_sec), dtype=np.float32) / float(sr)
    return (amp * np.sin(2.0 * np.pi * freq_hz * t)).astype(np.float32)


def _silence(sr: int, duration_sec: float) -> np.ndarray:
    return np.zeros(round(sr * duration_sec), dtype=np.float32)


def test_parse_tasklist_csv_matches_case_insensitively() -> None:
    sample = (
        '"System Idle Process","0","Services","0","8 K"\n'
        '"Warframe.x64.exe","18420","Console","1","3,210,000 K"\n'
        '"chrome.exe","9921","Console","1","120,000 K"\n'
    )
    assert parse_tasklist_csv(sample, "warframe.x64.exe") == [18420]
    assert parse_tasklist_csv(sample, "Warframe.x64") == [18420]
    assert parse_tasklist_csv(sample, "missing.exe") == []


@pytest.mark.parametrize("chunk_size", [256, 1024, 4096])
def test_utterance_segmenter_splits_utterances_and_drops_short_clicks(chunk_size: int) -> None:
    sr = 24000
    stream = np.concatenate(
        [
            _silence(sr, 0.3),
            _tone(sr, 0.08, amp=0.3),  # too short (<0.6s), should be dropped
            _silence(sr, 0.8),
            _tone(sr, 1.1, freq_hz=260.0, amp=0.25),  # utterance 1
            _silence(sr, 0.9),
            _tone(sr, 0.9, freq_hz=410.0, amp=0.22),  # utterance 2
            _silence(sr, 0.8),
        ]
    )

    seg = UtteranceSegmenter(
        sr,
        threshold_db=-38.0,
        silence_ms=500.0,
        pre_roll_ms=120.0,
        min_duration_sec=0.6,
    )
    clips: list[np.ndarray] = []
    for i in range(0, stream.size, chunk_size):
        clips.extend(seg.push(stream[i : i + chunk_size]))
    trailing = seg.flush()
    if trailing is not None:
        clips.append(trailing)

    assert len(clips) == 2
    assert 1.0 <= clips[0].size / sr <= 1.5
    assert 0.85 <= clips[1].size / sr <= 1.35


def test_utterance_segmenter_flushes_trailing_and_enforces_max_duration() -> None:
    sr = 16000
    seg = UtteranceSegmenter(sr, min_duration_sec=0.4, max_duration_sec=1.2, silence_ms=400.0)
    long_speech = _tone(sr, 2.0, amp=0.25)
    out = seg.push(long_speech)
    trailing = seg.flush()
    assert len(out) == 1
    assert trailing is not None
    assert 1.1 <= out[0].size / sr <= 1.3
    assert 0.6 <= trailing.size / sr <= 1.0


def test_pcm_bytes_to_mono_float32_downmixes_stereo() -> None:
    left = np.array([0.5, -0.5, 0.2], dtype=np.float32)
    right = np.array([0.1, -0.5, 0.4], dtype=np.float32)
    stereo = np.column_stack([left, right]).astype(np.float32).tobytes()
    mono = pcm_bytes_to_mono_float32(stereo + b"\x00\x00", channels=2)
    assert np.allclose(mono, np.array([0.3, -0.5, 0.3], dtype=np.float32))


def test_split_audio_file_and_cli_split(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    sr = 48000
    mono = np.concatenate(
        [
            _silence(sr, 0.25),
            _tone(sr, 1.0, freq_hz=280.0),
            _silence(sr, 0.8),
            _tone(sr, 0.9, freq_hz=350.0),
            _silence(sr, 0.2),
        ]
    )
    src = tmp_path / "session.wav"
    sf.write(src, np.column_stack([mono, mono]), sr, subtype="PCM_16")

    out_dir = tmp_path / "clips"
    clips = split_audio_file(src, out_dir, prefix="zh", target_sample_rate=44100)
    assert len(clips) == 2
    assert clips[0].path.name == "zh_001.wav"
    assert clips[1].path.name == "zh_002.wav"
    for clip in clips:
        data, read_sr = sf.read(clip.path, dtype="float32")
        assert read_sr == 44100
        assert data.ndim == 1
        assert np.all(np.isfinite(data))

    # CLI split appends next index cleanly
    code = main(["split", str(src), "--out-dir", str(out_dir), "--prefix", "zh"])
    captured = capsys.readouterr()
    assert code == 0
    assert "done clips=2" in captured.out
    assert (out_dir / "zh_003.wav").is_file()
    assert (out_dir / "zh_004.wav").is_file()


class _FakePcmSource:
    def __init__(self, chunks: list[bytes]) -> None:
        self._chunks = list(chunks)
        self.started = False
        self.stopped = False

    def start(self) -> None:
        self.started = True

    def stop(self) -> None:
        self.stopped = True

    def read(self, timeout: float = 1.0) -> bytes | None:
        if not self._chunks:
            raise KeyboardInterrupt
        return self._chunks.pop(0)


def test_record_process_audio_with_fake_source(tmp_path: Path) -> None:
    sr = 48000
    mono = np.concatenate(
        [
            _silence(sr, 0.2),
            _tone(sr, 0.9, freq_hz=300.0, amp=0.3),
            _silence(sr, 0.8),
            _tone(sr, 0.8, freq_hz=220.0, amp=0.25),
            _silence(sr, 0.1),
        ]
    )
    stereo = np.column_stack([mono, mono]).astype(np.float32)
    step = 1920  # 40ms frames
    chunks = [stereo[i : i + step].tobytes() for i in range(0, stereo.shape[0], step)]
    fake = _FakePcmSource(chunks)

    seen_callbacks: list[Path] = []
    out_dir = tmp_path / "captured"
    clips = record_process_audio(
        pid=12345,
        output_dir=out_dir,
        prefix="zh",
        target_sample_rate=44100,
        silence_ms=500.0,
        min_duration_sec=0.5,
        on_clip=lambda c: seen_callbacks.append(c.path),
        source_factory=lambda _pid: (fake, sr, 2),
    )

    assert fake.started is True
    assert fake.stopped is True
    assert len(clips) == 2
    assert len(seen_callbacks) == 2
    assert clips[0].sample_rate == 44100
    assert clips[1].path.is_file()

    with pytest.raises(CaptureError):
        record_process_audio(pid=0, output_dir=out_dir, source_factory=lambda _pid: (fake, sr, 2))
