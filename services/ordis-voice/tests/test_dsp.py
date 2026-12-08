"""Unit tests for the Cephalon dual-state streaming DSP engine and stitcher."""

from __future__ import annotations

import math
import tomllib
from pathlib import Path

import numpy as np
import pytest

from ordis_voice.dsp import (
    AudioProcessor,
    GlitchCephalonProcessor,
    NormalCephalonProcessor,
    StatefulBiquadChain,
    StatefulCombResonator,
    StatefulCompressor,
    apply_peak_limiter,
    crossfade_concat,
    decode_wav_bytes,
    encode_wav_bytes,
    generate_transition_zap,
    match_rms,
    process_segment_audio,
    resample_audio,
    trim_silence,
)
from ordis_voice.models import (
    AudioBuffer,
    DspPreset,
    GlitchDspConfig,
    MasteringConfig,
    NormalDspConfig,
    TransitionDspConfig,
    VoiceMode,
)

PRESETS_PATH = Path(__file__).resolve().parents[1] / "config" / "presets.toml"


def _load_presets_from_toml() -> dict[str, DspPreset]:
    raw = tomllib.loads(PRESETS_PATH.read_text(encoding="utf-8"))
    presets: dict[str, DspPreset] = {}
    for name, cfg in raw["presets"].items():
        presets[name] = DspPreset(
            name=name,
            description=cfg["description"],
            normal=NormalDspConfig(**cfg["normal"]),
            glitch=GlitchDspConfig(**cfg["glitch"]),
            transition=TransitionDspConfig(**cfg["transition"]),
            mastering=MasteringConfig(**cfg["mastering"]),
        )
    return presets


def _make_speech_like_signal(sample_rate: int = 24000, duration_sec: float = 0.8) -> np.ndarray:
    """Deterministic multi-harmonic voiced waveform with smooth amplitude envelope."""
    n = round(sample_rate * duration_sec)
    t = np.arange(n, dtype=np.float64) / float(sample_rate)
    fundamental = 175.0 + 35.0 * np.sin(2.0 * math.pi * 2.5 * t)
    phase = 2.0 * math.pi * np.cumsum(fundamental) / float(sample_rate)
    sig = (
        0.35 * np.sin(phase)
        + 0.22 * np.sin(2.0 * phase + 0.4)
        + 0.14 * np.sin(5.0 * phase)
        + 0.08 * np.sin(2.0 * math.pi * 3100.0 * t)
    )
    envelope = 0.55 + 0.45 * np.sin(2.0 * math.pi * 3.0 * t - 0.5)
    return np.ascontiguousarray(sig * envelope * 0.5, dtype=np.float32)


def _rms(samples: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.square(samples.astype(np.float64)))))


def test_stateful_primitives_chunk_invariance_and_reset() -> None:
    sr = 24000
    x = _make_speech_like_signal(sr, duration_sec=0.4)

    processors: list[AudioProcessor] = [
        StatefulBiquadChain(
            sr,
            highpass_hz=180.0,
            lowpass_hz=7200.0,
            peaking_eqs=[(3000.0, 4.0, 1.2)],
        ),
        StatefulCombResonator(sr, delay_ms=5.8, feedback=0.35, wet=0.2),
        StatefulCompressor(sr, threshold_db=-16.0, ratio=3.0, attack_ms=4.0, release_ms=50.0),
    ]

    for proc in processors:
        assert isinstance(proc, AudioProcessor)
        proc.reset()
        whole = proc.process(x, chunk_size=x.size)
        for chunk_size in (137, 256, 512, 1024):
            proc.reset()
            streamed = proc.process(x, chunk_size=chunk_size)
            assert streamed.shape == x.shape
            assert streamed.dtype == np.float32
            assert np.allclose(streamed, whole, atol=1e-5, rtol=1e-5)


@pytest.mark.parametrize("chunk_size", [256, 512, 1024])
def test_normal_processor_chunked_equals_whole_buffer(chunk_size: int) -> None:
    sr = 24000
    x = _make_speech_like_signal(sr, duration_sec=0.5)
    presets = _load_presets_from_toml()
    cfg = presets["raw_sculpt"].normal

    whole_proc = NormalCephalonProcessor(sr, cfg)
    chunk_proc = NormalCephalonProcessor(sr, cfg)

    whole = whole_proc.process(x, chunk_size=x.size)
    chunked = chunk_proc.process(x, chunk_size=chunk_size)

    assert chunked.shape == x.shape
    assert chunked.dtype == np.float32
    assert np.all(np.isfinite(chunked))
    assert np.allclose(chunked, whole, atol=1e-5, rtol=1e-5)

    # Confirm actual coloring happened relative to dry signal.
    assert not np.allclose(whole, x, atol=1e-2)


@pytest.mark.parametrize("chunk_size", [256, 512, 1024])
def test_glitch_processor_chunked_equals_whole_without_stutter(chunk_size: int) -> None:
    sr = 24000
    x = _make_speech_like_signal(sr, duration_sec=0.5)
    cfg = GlitchDspConfig(
        enabled=True,
        highpass_hz=110.0,
        lowpass_hz=5000.0,
        bit_depth=7.5,
        downsample_factor=3,
        ring_mod_hz=45.0,
        ring_mod_wet=0.25,
        drive=3.0,
        stutter_prob=0.0,
        stutter_ms=26.0,
        stutter_repeats=2,
        low_boost_hz=170.0,
        low_boost_db=4.0,
    )

    whole = GlitchCephalonProcessor(sr, cfg, intensity=1.0, seed=42).process(x, chunk_size=x.size)
    chunked = GlitchCephalonProcessor(sr, cfg, intensity=1.0, seed=42).process(
        x,
        chunk_size=chunk_size,
    )

    assert chunked.shape == x.shape
    assert chunked.dtype == np.float32
    assert np.all(np.isfinite(chunked))
    assert np.allclose(chunked, whole, atol=1e-5, rtol=1e-5)


@pytest.mark.parametrize("chunk_size", [256, 512, 1024])
def test_glitch_processor_stutter_determinism_and_chunk_continuity(chunk_size: int) -> None:
    sr = 24000
    x = _make_speech_like_signal(sr, duration_sec=0.7)
    cfg = GlitchDspConfig(
        enabled=True,
        stutter_prob=0.45,
        stutter_ms=25.0,
        stutter_repeats=2,
    )

    proc_whole = GlitchCephalonProcessor(sr, cfg, intensity=1.0, seed=123)
    whole = proc_whole.process(x, chunk_size=x.size)

    proc_chunk = GlitchCephalonProcessor(sr, cfg, intensity=1.0, seed=123)
    chunked = proc_chunk.process(x, chunk_size=chunk_size)

    # Identical length and bit-accurate chunk invariance even with active stutter.
    assert chunked.shape == x.shape
    assert np.allclose(chunked, whole, atol=1e-5, rtol=1e-5)

    # Reset reproduces the exact same deterministic stream.
    proc_chunk.reset()
    repeated = proc_chunk.process(x, chunk_size=chunk_size)
    assert np.allclose(repeated, chunked, atol=1e-6, rtol=1e-6)

    # A different seed produces a distinct stutter sequence.
    diff_seed = GlitchCephalonProcessor(sr, cfg, intensity=1.0, seed=999).process(
        x,
        chunk_size=chunk_size,
    )
    assert not np.allclose(diff_seed, whole, atol=1e-4)

    # Stutter actually altered the output compared to stutter_prob=0.
    no_stutter_cfg = GlitchDspConfig(enabled=True, stutter_prob=0.0, stutter_ms=25.0)
    no_stutter = GlitchCephalonProcessor(sr, no_stutter_cfg, intensity=1.0, seed=123).process(
        x,
        chunk_size=chunk_size,
    )
    assert not np.allclose(whole, no_stutter, atol=1e-4)


def test_presets_bypass_and_cloned_enhance_gentler_than_raw_sculpt() -> None:
    sr = 24000
    x = _make_speech_like_signal(sr, duration_sec=0.6)
    buf = AudioBuffer(samples=x, sample_rate=sr)
    presets = _load_presets_from_toml()

    # Bypass leaves both NORMAL and GLITCH uncolored and returns a separate copy.
    for mode in (VoiceMode.NORMAL, VoiceMode.GLITCH):
        out_bypass = process_segment_audio(buf, mode, presets["bypass"], chunk_size=512)
        assert np.array_equal(out_bypass.samples, buf.samples)
        assert out_bypass.samples is not buf.samples

    # cloned_enhance must deviate less from dry input than raw_sculpt in both modes.
    for mode in (VoiceMode.NORMAL, VoiceMode.GLITCH):
        out_cloned = process_segment_audio(buf, mode, presets["cloned_enhance"], seed=42)
        out_raw = process_segment_audio(buf, mode, presets["raw_sculpt"], seed=42)
        diff_cloned = _rms(out_cloned.samples - x)
        diff_raw = _rms(out_raw.samples - x)
        assert diff_cloned > 0.0
        assert diff_cloned < diff_raw


def test_glitch_intensity_scaling() -> None:
    sr = 24000
    x = _make_speech_like_signal(sr, duration_sec=0.5)
    cfg = GlitchDspConfig(
        enabled=True,
        bit_depth=9.0,
        downsample_factor=2,
        ring_mod_hz=40.0,
        ring_mod_wet=0.18,
        drive=2.2,
        stutter_prob=0.0,
        low_boost_hz=180.0,
        low_boost_db=3.5,
    )

    out_0 = GlitchCephalonProcessor(sr, cfg, intensity=0.0, seed=42).process(x, chunk_size=512)
    out_1 = GlitchCephalonProcessor(sr, cfg, intensity=1.0, seed=42).process(x, chunk_size=512)
    out_16 = GlitchCephalonProcessor(sr, cfg, intensity=1.6, seed=42).process(x, chunk_size=512)

    assert np.array_equal(out_0, x)
    diff_1 = _rms(out_1 - x)
    diff_16 = _rms(out_16 - x)
    assert diff_1 > 0.01
    assert diff_16 > diff_1
    assert np.all(np.isfinite(out_16))


def test_nyquist_safety_at_low_sample_rate() -> None:
    sr = 8000
    x = _make_speech_like_signal(sr, duration_sec=0.3)
    normal = NormalCephalonProcessor(sr, NormalDspConfig(lowpass_hz=9500.0, presence_hz=3200.0))
    glitch = GlitchCephalonProcessor(sr, GlitchDspConfig(lowpass_hz=6200.0), intensity=1.2)

    y_n = normal.process(x, chunk_size=256)
    y_g = glitch.process(x, chunk_size=256)
    assert y_n.shape == x.shape and np.all(np.isfinite(y_n))
    assert y_g.shape == x.shape and np.all(np.isfinite(y_g))


def test_transition_zap_determinism_length_and_disabled() -> None:
    sr = 24000
    cfg = TransitionDspConfig(enabled=True, duration_ms=42.0, gain_db=-14.0, crackle_density=0.2)

    zap_a = generate_transition_zap(sr, cfg, seed=77)
    zap_b = generate_transition_zap(sr, cfg, seed=77)
    zap_c = generate_transition_zap(sr, cfg, seed=88)

    expected_len = round(42.0 * sr / 1000.0)
    assert zap_a.sample_rate == sr
    assert zap_a.num_samples == expected_len
    assert np.array_equal(zap_a.samples, zap_b.samples)
    assert not np.array_equal(zap_a.samples, zap_c.samples)
    assert np.all(np.isfinite(zap_a.samples))

    expected_peak = 10.0 ** (cfg.gain_db / 20.0)
    assert math.isclose(float(np.max(np.abs(zap_a.samples))), expected_peak, rel_tol=1e-4)
    assert abs(float(zap_a.samples[0])) < 1e-4
    assert abs(float(zap_a.samples[-1])) < 1e-4

    disabled = generate_transition_zap(sr, TransitionDspConfig(enabled=False, duration_ms=42.0))
    assert disabled.num_samples == 0
    assert disabled.sample_rate == sr

    zero_dur = generate_transition_zap(sr, TransitionDspConfig(enabled=True, duration_ms=0.0))
    assert zero_dur.num_samples == 0


def test_resample_audio() -> None:
    sr_in = 16000
    sr_out = 24000
    t = np.arange(sr_in // 2, dtype=np.float32) / float(sr_in)
    tone = 0.5 * np.sin(2.0 * math.pi * 440.0 * t).astype(np.float32)
    buf = AudioBuffer(samples=tone, sample_rate=sr_in)

    up = resample_audio(buf, sr_out)
    assert up.sample_rate == sr_out
    assert up.num_samples == sr_out // 2
    assert math.isclose(up.duration_sec, buf.duration_sec, abs_tol=1e-3)

    # Verify dominant frequency remains 440 Hz after resampling.
    freqs = np.fft.rfftfreq(up.num_samples, d=1.0 / sr_out)
    peak_freq = float(freqs[int(np.argmax(np.abs(np.fft.rfft(up.samples))))])
    assert abs(peak_freq - 440.0) < 5.0

    same = resample_audio(buf, sr_in)
    assert np.array_equal(same.samples, buf.samples)
    assert same.samples is not buf.samples


def test_trim_silence() -> None:
    sr = 24000
    lead = np.zeros(int(0.2 * sr), dtype=np.float32)
    body = 0.4 * np.sin(2.0 * math.pi * 300.0 * np.arange(int(0.1 * sr)) / sr).astype(np.float32)
    trail = np.zeros(int(0.2 * sr), dtype=np.float32)
    buf = AudioBuffer(samples=np.concatenate([lead, body, trail]), sample_rate=sr)

    trimmed = trim_silence(buf, threshold_db=-40.0, pad_ms=15.0)
    pad = round(15.0 * sr / 1000.0)
    assert trimmed.sample_rate == sr
    assert trimmed.num_samples < buf.num_samples
    assert abs(trimmed.num_samples - (body.size + 2 * pad)) <= 4

    silent = AudioBuffer(samples=np.zeros(1000, dtype=np.float32), sample_rate=sr)
    assert trim_silence(silent).num_samples == 0


def test_match_rms() -> None:
    sr = 24000
    t = np.arange(sr // 2, dtype=np.float32) / float(sr)
    quiet = AudioBuffer(samples=(0.02 * np.sin(2.0 * math.pi * 220.0 * t)).astype(np.float32), sample_rate=sr)

    matched = match_rms(quiet, target_rms_db=-16.0, max_gain_db=30.0)
    matched_db = 20.0 * math.log10(_rms(matched.samples))
    assert abs(matched_db - (-16.0)) < 0.1

    # Cap upward gain when max_gain_db is lower than needed boost.
    capped = match_rms(quiet, target_rms_db=-6.0, max_gain_db=6.0)
    expected_db = 20.0 * math.log10(_rms(quiet.samples)) + 6.0
    assert abs(20.0 * math.log10(_rms(capped.samples)) - expected_db) < 0.1

    # Pure silence stays untouched.
    silent = AudioBuffer(samples=np.zeros(512, dtype=np.float32), sample_rate=sr)
    assert np.array_equal(match_rms(silent).samples, silent.samples)


def test_apply_peak_limiter_ceiling_and_non_finite() -> None:
    sr = 24000
    ceiling_db = -1.0
    ceiling_linear = 10.0 ** (ceiling_db / 20.0)

    hot = np.linspace(-3.5, 3.5, 4096, dtype=np.float32)
    hot[10] = np.nan
    hot[20] = np.inf
    hot[30] = -np.inf
    limited = apply_peak_limiter(AudioBuffer(samples=hot, sample_rate=sr), ceiling_db=ceiling_db)

    assert np.all(np.isfinite(limited.samples))
    assert float(np.max(np.abs(limited.samples))) <= ceiling_linear

    # Quiet signal below ceiling passes through intact.
    gentle = AudioBuffer(samples=np.full(512, 0.25, dtype=np.float32), sample_rate=sr)
    out_gentle = apply_peak_limiter(gentle, ceiling_db=ceiling_db)
    assert np.allclose(out_gentle.samples, gentle.samples, atol=1e-7)


def test_crossfade_concat_edge_cases_and_smooth_join() -> None:
    sr = 24000

    # Empty list & single buffer & short buffers.
    empty_out = crossfade_concat([], crossfade_ms=20.0)
    assert empty_out.num_samples == 0

    single = AudioBuffer(samples=np.ones(200, dtype=np.float32) * 0.3, sample_rate=sr)
    single_out = crossfade_concat([single], crossfade_ms=20.0)
    assert np.array_equal(single_out.samples, single.samples)

    tiny_a = AudioBuffer(samples=np.full(10, 0.4, dtype=np.float32), sample_rate=sr)
    tiny_b = AudioBuffer(samples=np.full(12, -0.4, dtype=np.float32), sample_rate=sr)
    tiny_out = crossfade_concat([tiny_a, tiny_b], crossfade_ms=20.0)
    assert tiny_out.num_samples == 12
    assert np.all(np.isfinite(tiny_out.samples))

    # Equal-power crossfade between two opposite-polarity DC blocks transitions smoothly (no jump).
    a = AudioBuffer(samples=np.full(2000, 0.5, dtype=np.float32), sample_rate=sr)
    b = AudioBuffer(samples=np.full(2000, -0.5, dtype=np.float32), sample_rate=sr)
    fade_ms = 20.0
    n_fade = round(fade_ms * sr / 1000.0)
    joined = crossfade_concat([a, b], crossfade_ms=fade_ms)

    assert joined.num_samples == a.num_samples + b.num_samples - n_fade
    max_step = float(np.max(np.abs(np.diff(joined.samples))))
    # Without crossfade the step would be 1.0; with 480-sample cosine/sine fade max step is ~0.003.
    assert max_step < 0.01


def test_wav_bytes_round_trip() -> None:
    sr = 24000
    x = _make_speech_like_signal(sr, duration_sec=0.25)
    buf = AudioBuffer(samples=x, sample_rate=sr)

    wav_bytes = encode_wav_bytes(buf)
    assert wav_bytes[:4] == b"RIFF"
    assert wav_bytes[8:12] == b"WAVE"

    decoded = decode_wav_bytes(wav_bytes)
    assert decoded.sample_rate == sr
    assert decoded.num_samples == buf.num_samples
    assert np.allclose(decoded.samples, buf.samples, atol=2e-4)

    # Empty buffer round-trip.
    empty_wav = encode_wav_bytes(AudioBuffer(samples=np.empty(0, dtype=np.float32), sample_rate=sr))
    decoded_empty = decode_wav_bytes(empty_wav)
    assert decoded_empty.sample_rate == sr
    assert decoded_empty.num_samples == 0


def test_stateful_pitch_shifter_chunk_invariance_and_pitch_drop() -> None:
    from ordis_voice.dsp import StatefulPitchShifter

    sr = 24000
    t = np.arange(int(sr * 0.5), dtype=np.float64) / sr
    sine = (0.5 * np.sin(2.0 * np.pi * 220.0 * t)).astype(np.float32)

    shifter_whole = StatefulPitchShifter(sr, semitones=-4.0, wet=1.0)
    shifter_chunk = StatefulPitchShifter(sr, semitones=-4.0, wet=1.0)

    whole = shifter_whole.process(sine, chunk_size=sine.size)
    chunked = shifter_chunk.process(sine, chunk_size=257)
    assert np.allclose(chunked, whole, atol=1e-5, rtol=1e-5)
    assert np.all(np.isfinite(whole))

    # Steady-state tail dominant frequency should shift downward from 220 Hz toward ~174.6 Hz.
    tail = whole[sr // 10 :]
    freqs = np.fft.rfftfreq(tail.size, 1.0 / sr)
    peak_hz = float(freqs[int(np.argmax(np.abs(np.fft.rfft(tail))))])
    assert 155.0 <= peak_hz <= 195.0


def test_match_rms_sanitizes_nan_without_poisoning_buffer() -> None:
    audio = np.full(1000, 0.25, dtype=np.float32)
    audio[500] = np.nan
    out = match_rms(AudioBuffer(samples=audio, sample_rate=24000), target_rms_db=-16.0)
    assert int(np.isnan(out.samples).sum()) == 0
    assert np.all(np.isfinite(out.samples))
    assert float(np.max(np.abs(out.samples))) > 0.05
