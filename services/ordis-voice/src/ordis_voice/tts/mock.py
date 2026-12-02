"""Deterministic, copyright-free procedural mock TTS backend."""

from __future__ import annotations

import hashlib
import re

import numpy as np

from ..models import AudioBuffer, VoiceMode
from .base import TTSError

_CJK_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]")
_LATIN_WORD_RE = re.compile(r"[A-Za-z0-9]+(?:'[A-Za-z0-9]+)?")

_MIN_DURATION_SEC = 0.35
_MAX_DURATION_SEC = 8.0
_CJK_CHAR_SEC = 0.16
_LATIN_WORD_SEC = 0.22
_PEAK_TARGET = 0.78
_MAX_ABS_AMPLITUDE = 0.85


def _estimate_duration_and_syllables(text: str) -> tuple[float, int]:
    cjk_count = len(_CJK_RE.findall(text))
    latin_words = _LATIN_WORD_RE.findall(text)
    latin_count = len(latin_words)

    raw_duration = cjk_count * _CJK_CHAR_SEC + latin_count * _LATIN_WORD_SEC
    duration = float(np.clip(raw_duration, _MIN_DURATION_SEC, _MAX_DURATION_SEC))

    latin_syllables = sum(max(1, (len(word) + 2) // 3) for word in latin_words)
    estimated_syllables = cjk_count + latin_syllables
    min_syllables = max(2, round(duration * 3.0))
    max_syllables = max(min_syllables, round(duration * 6.5))
    syllables = int(np.clip(estimated_syllables or min_syllables, min_syllables, max_syllables))
    return duration, syllables


def _build_rng(seed: int, text: str, mode: VoiceMode, sample_rate: int) -> np.random.Generator:
    digest = hashlib.blake2b(
        f"{seed}:{mode.value}:{sample_rate}:{text}".encode(),
        digest_size=16,
    ).digest()
    return np.random.default_rng(int.from_bytes(digest, "little"))


def _syllable_boundaries(
    num_samples: int,
    num_syllables: int,
    rng: np.random.Generator,
) -> np.ndarray:
    weights = rng.uniform(0.75, 1.3, size=num_syllables)
    cumulative = np.cumsum(weights) / float(np.sum(weights))
    edges = np.empty(num_syllables + 1, dtype=np.int64)
    edges[0] = 0
    edges[1:-1] = np.clip(
        np.round(cumulative[:-1] * num_samples).astype(np.int64),
        1,
        max(1, num_samples - 1),
    )
    edges[-1] = num_samples
    for idx in range(1, num_syllables):
        if edges[idx] <= edges[idx - 1]:
            edges[idx] = min(num_samples - 1, edges[idx - 1] + 1)
    return edges


def _synthesize_normal(
    num_samples: int,
    sample_rate: int,
    num_syllables: int,
    rng: np.random.Generator,
) -> np.ndarray:
    edges = _syllable_boundaries(num_samples, num_syllables, rng)
    t = np.arange(num_samples, dtype=np.float64) / float(sample_rate)

    f0_contour = np.empty(num_samples, dtype=np.float64)
    envelope = np.zeros(num_samples, dtype=np.float64)
    f1_track = np.empty(num_samples, dtype=np.float64)
    f2_track = np.empty(num_samples, dtype=np.float64)
    f3_track = np.empty(num_samples, dtype=np.float64)

    base_f0 = rng.uniform(210.0, 238.0)
    syllable_pitches = np.linspace(1.04, 0.94, num_syllables) * base_f0 + rng.uniform(
        -15.0, 22.0, size=num_syllables
    )
    syllable_pitches = np.clip(syllable_pitches, 195.0, 265.0)

    for idx in range(num_syllables):
        start = int(edges[idx])
        end = int(edges[idx + 1])
        length = end - start
        if length <= 0:
            continue

        u = np.linspace(0.0, 1.0, length, endpoint=False)
        target_pitch = float(syllable_pitches[idx])
        next_pitch = float(syllable_pitches[min(idx + 1, num_syllables - 1)])
        glide = target_pitch + (next_pitch - target_pitch) * (0.25 * u)
        f0_contour[start:end] = np.clip(glide, 195.0, 265.0)

        active_frac = 0.86
        v = np.clip(u / active_frac, 0.0, 1.0)
        attack = np.clip(v / 0.18, 0.0, 1.0)
        release = np.clip((1.0 - v) / 0.28, 0.0, 1.0)
        shape = 0.5 * (1.0 - np.cos(np.pi * attack)) * 0.5 * (1.0 - np.cos(np.pi * release))
        shape = np.where(u < active_frac, shape, 0.0)
        stress = rng.uniform(0.68, 1.0)
        envelope[start:end] = stress * shape

        f1_track[start:end] = rng.uniform(520.0, 780.0)
        f2_track[start:end] = rng.uniform(1650.0, 2350.0)
        f3_track[start:end] = rng.uniform(2850.0, 3550.0)

    vibrato = 1.0 + 0.012 * np.sin(2.0 * np.pi * 5.4 * t)
    inst_f0 = f0_contour * vibrato
    phase = 2.0 * np.pi * np.cumsum(inst_f0) / float(sample_rate)

    nyquist = 0.45 * sample_rate
    signal = np.zeros(num_samples, dtype=np.float64)
    for harmonic in range(1, 17):
        freq = harmonic * inst_f0
        active = freq < nyquist
        if not np.any(active):
            break
        w1 = np.exp(-0.5 * ((freq - f1_track) / 210.0) ** 2)
        w2 = 0.85 * np.exp(-0.5 * ((freq - f2_track) / 360.0) ** 2)
        w3 = 0.55 * np.exp(-0.5 * ((freq - f3_track) / 480.0) ** 2)
        weight = np.where(active, (0.22 / (harmonic**0.6)) + w1 + w2 + w3, 0.0)
        signal += weight * np.sin(harmonic * phase + 0.17 * harmonic)

    return signal * envelope


def _synthesize_glitch(
    num_samples: int,
    sample_rate: int,
    num_syllables: int,
    rng: np.random.Generator,
) -> np.ndarray:
    edges = _syllable_boundaries(num_samples, num_syllables, rng)

    f0_contour = np.empty(num_samples, dtype=np.float64)
    envelope = np.zeros(num_samples, dtype=np.float64)
    f1_track = np.empty(num_samples, dtype=np.float64)
    f2_track = np.empty(num_samples, dtype=np.float64)

    syllable_pitches = rng.uniform(105.0, 155.0, size=num_syllables)

    for idx in range(num_syllables):
        start = int(edges[idx])
        end = int(edges[idx + 1])
        length = end - start
        if length <= 0:
            continue

        u = np.linspace(0.0, 1.0, length, endpoint=False)
        step_pitch = float(syllable_pitches[idx])
        jitter = rng.uniform(-6.0, 6.0) * (u > 0.55)
        f0_contour[start:end] = np.clip(step_pitch + jitter, 105.0, 155.0)

        active_frac = 0.88
        v = np.clip(u / active_frac, 0.0, 1.0)
        attack = np.clip(v / 0.035, 0.0, 1.0)
        release = np.clip((1.0 - v) / 0.06, 0.0, 1.0)
        shape = np.where(u < active_frac, np.minimum(attack, release), 0.0)
        stress = rng.uniform(0.75, 1.0)
        envelope[start:end] = stress * shape

        f1_track[start:end] = rng.uniform(280.0, 460.0)
        f2_track[start:end] = rng.uniform(760.0, 1180.0)

    phase = 2.0 * np.pi * np.cumsum(f0_contour) / float(sample_rate)
    nyquist = 0.45 * sample_rate
    signal = (
        0.95 * np.sin(0.5 * phase)
        + 0.45 * np.sin(1.5 * phase + 0.4)
        + 0.22 * np.sin(2.5 * phase + 0.9)
    )

    for harmonic in range(1, 9):
        freq = harmonic * f0_contour
        active = freq < nyquist
        if not np.any(active):
            break
        w1 = 1.25 * np.exp(-0.5 * ((freq - f1_track) / 150.0) ** 2)
        w2 = 0.45 * np.exp(-0.5 * ((freq - f2_track) / 220.0) ** 2)
        weight = np.where(active, (0.45 / (harmonic**1.1)) + w1 + w2, 0.0)
        signal += weight * np.sin(harmonic * phase + 0.31 * harmonic)

    peak = float(np.max(np.abs(signal)))
    if peak > 0.0:
        signal = signal / peak
    growl = 1.0 + 0.22 * np.sin(0.5 * phase + 0.2)
    raw = np.tanh(1.4 * signal * growl)
    return raw * envelope


class MockTTSBackend:
    """Offline procedural TTS backend for testing and development."""

    name = "mock"

    def __init__(self, *, seed: int = 42) -> None:
        self._seed = int(seed)

    async def synthesize(
        self,
        text: str,
        mode: VoiceMode,
        *,
        sample_rate: int = 24000,
    ) -> AudioBuffer:
        cleaned = text.strip()
        if not cleaned:
            raise TTSError("Cannot synthesize empty or whitespace-only text")
        if sample_rate <= 0:
            raise TTSError(f"sample_rate must be positive, got {sample_rate}")

        duration_sec, num_syllables = _estimate_duration_and_syllables(cleaned)
        num_samples = max(1, round(duration_sec * sample_rate))
        rng = _build_rng(self._seed, cleaned, mode, sample_rate)

        if mode is VoiceMode.NORMAL:
            wave = _synthesize_normal(num_samples, sample_rate, num_syllables, rng)
        elif mode is VoiceMode.GLITCH:
            wave = _synthesize_glitch(num_samples, sample_rate, num_syllables, rng)
        else:
            raise TTSError(f"Unsupported voice mode: {mode!r}")

        peak = float(np.max(np.abs(wave)))
        if peak > 0.0 and np.isfinite(peak):
            wave = wave * (_PEAK_TARGET / peak)
        wave = np.nan_to_num(wave, nan=0.0, posinf=0.0, neginf=0.0)
        wave = np.clip(wave, -_MAX_ABS_AMPLITUDE, _MAX_ABS_AMPLITUDE).astype(np.float32)
        return AudioBuffer(samples=wave, sample_rate=sample_rate)

    async def aclose(self) -> None:
        return None
