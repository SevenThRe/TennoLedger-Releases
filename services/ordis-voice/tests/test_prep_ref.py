"""Behavior tests for local reference audio preprocessing."""

from __future__ import annotations

import math
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from ordis_voice.prep_ref import RefPrepReport, prepare_reference_audio


def _sine_wave(
    duration_sec: float,
    sample_rate: int,
    freq_hz: float = 440.0,
    amplitude: float = 0.25,
) -> np.ndarray:
    num_samples = round(duration_sec * sample_rate)
    t = np.arange(num_samples, dtype=np.float32) / float(sample_rate)
    return (amplitude * np.sin(2.0 * math.pi * freq_hz * t)).astype(np.float32)


def test_prepare_reference_audio_resamples_stereo_trims_joins_and_normalizes(
    tmp_path: Path,
) -> None:
    sr_in = 48000
    silence = np.zeros(int(0.4 * sr_in), dtype=np.float32)
    tone_a = _sine_wave(2.5, sr_in, freq_hz=330.0, amplitude=0.2)
    tone_b = _sine_wave(2.5, sr_in, freq_hz=550.0, amplitude=0.35)

    clip_a_stereo = np.column_stack(
        [np.concatenate([silence, tone_a, silence]), np.concatenate([silence, tone_a * 0.8, silence])]
    )
    clip_b_mono = np.concatenate([silence, tone_b, silence])

    in_wav = tmp_path / "in_a.wav"
    in_flac = tmp_path / "in_b.flac"
    sf.write(in_wav, clip_a_stereo, sr_in, format="WAV", subtype="PCM_16")
    sf.write(in_flac, clip_b_mono, sr_in, format="FLAC")

    out_wav = tmp_path / "nested" / "voices" / "normal.wav"
    report = prepare_reference_audio(
        [in_wav, in_flac],
        out_wav,
        target_sample_rate=24000,
        gap_ms=200.0,
        trim_silence_db=-42.0,
        target_peak_db=-3.0,
    )

    assert isinstance(report, RefPrepReport)
    assert report.output_path == out_wav
    assert report.input_count == 2
    assert report.sample_rate == 24000
    assert report.duration_sec == pytest.approx(5.2, abs=0.05)
    assert report.peak_db == pytest.approx(-3.0, abs=0.05)
    assert report.rms_db < report.peak_db
    assert report.clipped_samples == 0
    assert report.warnings == ()

    info = sf.info(out_wav)
    assert info.samplerate == 24000
    assert info.channels == 1
    assert info.subtype == "PCM_16"

    out_samples, out_sr = sf.read(out_wav, dtype="float32")
    assert out_sr == 24000
    assert out_samples.ndim == 1
    measured_peak_db = 20.0 * math.log10(float(np.max(np.abs(out_samples))))
    assert measured_peak_db == pytest.approx(-3.0, abs=0.05)


def test_prepare_reference_audio_supports_ogg_and_emits_short_and_clipping_warnings(
    tmp_path: Path,
) -> None:
    sr_in = 24000
    clipped = np.clip(_sine_wave(1.2, sr_in, freq_hz=400.0, amplitude=1.5), -1.0, 1.0)
    in_ogg = tmp_path / "short_clipped.ogg"
    sf.write(in_ogg, clipped, sr_in, format="OGG", subtype="VORBIS")

    # Also test exact clipping detection on PCM WAV where sample values remain >= 0.999
    in_wav = tmp_path / "short_clipped.wav"
    sf.write(in_wav, clipped, sr_in, format="WAV", subtype="FLOAT")

    out_ogg_wav = tmp_path / "from_ogg.wav"
    ogg_report = prepare_reference_audio([in_ogg], out_ogg_wav)
    assert ogg_report.sample_rate == 24000
    assert ogg_report.duration_sec == pytest.approx(1.2, abs=0.05)
    assert any("3.0s" in warning for warning in ogg_report.warnings)

    out_clipped_wav = tmp_path / "from_clipped.wav"
    clipped_report = prepare_reference_audio([in_wav], out_clipped_wav)
    assert clipped_report.clipped_samples > 0
    assert any("3.0s" in warning for warning in clipped_report.warnings)
    assert any("clipped" in warning.lower() for warning in clipped_report.warnings)


def test_prepare_reference_audio_emits_long_duration_warning(tmp_path: Path) -> None:
    sr_in = 24000
    long_tone = _sine_wave(16.0, sr_in, freq_hz=300.0, amplitude=0.3)
    in_wav = tmp_path / "long.wav"
    sf.write(in_wav, long_tone, sr_in, format="WAV", subtype="PCM_16")

    out_wav = tmp_path / "long_out.wav"
    report = prepare_reference_audio([in_wav], out_wav)
    assert report.duration_sec == pytest.approx(16.0, abs=0.05)
    assert report.clipped_samples == 0
    assert len(report.warnings) == 1
    assert "15.0s" in report.warnings[0]


def test_prepare_reference_audio_boundary_errors(tmp_path: Path) -> None:
    out_wav = tmp_path / "out.wav"

    with pytest.raises(ValueError):
        prepare_reference_audio([], out_wav)

    with pytest.raises(FileNotFoundError):
        prepare_reference_audio([tmp_path / "missing.wav"], out_wav)

    silent_wav = tmp_path / "silent.wav"
    sf.write(silent_wav, np.zeros(24000, dtype=np.float32), 24000, format="WAV", subtype="PCM_16")
    with pytest.raises(ValueError):
        prepare_reference_audio([silent_wav], out_wav)

    valid_wav = tmp_path / "valid.wav"
    sf.write(valid_wav, _sine_wave(1.0, 24000), 24000, format="WAV", subtype="PCM_16")
    with pytest.raises(ValueError):
        prepare_reference_audio([valid_wav], out_wav, target_sample_rate=0)
    with pytest.raises(ValueError):
        prepare_reference_audio([valid_wav], out_wav, gap_ms=-1.0)
    with pytest.raises(ValueError):
        prepare_reference_audio([valid_wav], out_wav, target_peak_db=1.0)
