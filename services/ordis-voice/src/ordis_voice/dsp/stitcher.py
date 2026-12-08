"""Mastering, resampling, loudness matching, crossfade stitching, and WAV codec utilities."""

from __future__ import annotations

import io
import math
from collections.abc import Sequence

import numpy as np
import soundfile as sf
from scipy import signal

from ordis_voice.models import AudioBuffer


def resample_audio(buf: AudioBuffer, target_sample_rate: int) -> AudioBuffer:
    """Resample an AudioBuffer to `target_sample_rate` using polyphase filtering."""
    if target_sample_rate <= 0:
        raise ValueError(f"target_sample_rate must be positive, got {target_sample_rate}")
    target_sr = int(target_sample_rate)
    if buf.sample_rate == target_sr:
        return AudioBuffer(samples=buf.samples.copy(), sample_rate=target_sr)
    if buf.num_samples == 0:
        return AudioBuffer(samples=np.empty(0, dtype=np.float32), sample_rate=target_sr)

    gcd = math.gcd(buf.sample_rate, target_sr)
    up = target_sr // gcd
    down = buf.sample_rate // gcd
    resampled = signal.resample_poly(buf.samples.astype(np.float64, copy=False), up, down)
    return AudioBuffer(samples=np.ascontiguousarray(resampled, dtype=np.float32), sample_rate=target_sr)


def trim_silence(
    buf: AudioBuffer,
    threshold_db: float = -42.0,
    pad_ms: float = 15.0,
) -> AudioBuffer:
    """Trim leading and trailing samples below `threshold_db`, keeping `pad_ms` padding."""
    if buf.num_samples == 0:
        return AudioBuffer(samples=np.empty(0, dtype=np.float32), sample_rate=buf.sample_rate)

    threshold = 10.0 ** (float(threshold_db) / 20.0)
    clean = np.nan_to_num(buf.samples, nan=0.0, posinf=0.0, neginf=0.0)
    above = np.flatnonzero(np.abs(clean) > threshold)
    if above.size == 0:
        return AudioBuffer(samples=np.empty(0, dtype=np.float32), sample_rate=buf.sample_rate)

    pad_samples = max(0, round(max(0.0, pad_ms) * buf.sample_rate / 1000.0))
    start = max(0, int(above[0]) - pad_samples)
    end = min(buf.num_samples, int(above[-1]) + 1 + pad_samples)
    return AudioBuffer(samples=np.ascontiguousarray(clean[start:end], dtype=np.float32), sample_rate=buf.sample_rate)


def match_rms(
    buf: AudioBuffer,
    target_rms_db: float = -16.0,
    max_gain_db: float = 18.0,
) -> AudioBuffer:
    """Scale buffer RMS level toward `target_rms_db`, capping upward gain at `max_gain_db`."""
    if buf.num_samples == 0:
        return AudioBuffer(samples=np.empty(0, dtype=np.float32), sample_rate=buf.sample_rate)

    x = np.nan_to_num(
        buf.samples.astype(np.float64, copy=False),
        nan=0.0,
        posinf=0.0,
        neginf=0.0,
    )
    rms = float(np.sqrt(np.mean(np.square(x))))
    if not math.isfinite(rms) or rms <= 1e-12:
        return AudioBuffer(
            samples=np.ascontiguousarray(x, dtype=np.float32),
            sample_rate=buf.sample_rate,
        )

    current_db = 20.0 * math.log10(rms)
    gain_db = min(float(target_rms_db) - current_db, float(max_gain_db))
    gain = 10.0 ** (gain_db / 20.0)
    scaled = np.ascontiguousarray(x * gain, dtype=np.float32)
    return AudioBuffer(samples=scaled, sample_rate=buf.sample_rate)


def apply_peak_limiter(buf: AudioBuffer, ceiling_db: float = -1.0) -> AudioBuffer:
    """Apply smooth soft-knee limiting with a strict finite ceiling <= 10**(ceiling_db/20)."""
    if buf.num_samples == 0:
        return AudioBuffer(samples=np.empty(0, dtype=np.float32), sample_rate=buf.sample_rate)

    ceiling = float(10.0 ** (float(ceiling_db) / 20.0))
    ceiling_f32 = np.float32(ceiling)
    if float(ceiling_f32) > ceiling:
        ceiling_f32 = np.nextafter(ceiling_f32, np.float32(0.0))

    x = np.nan_to_num(
        buf.samples.astype(np.float64, copy=False),
        nan=0.0,
        posinf=ceiling,
        neginf=-ceiling,
    )
    peak = float(np.max(np.abs(x)))
    if peak <= float(ceiling_f32):
        return AudioBuffer(samples=np.ascontiguousarray(x, dtype=np.float32), sample_rate=buf.sample_rate)

    knee = 0.85 * ceiling
    headroom = max(ceiling - knee, 1e-12)
    abs_x = np.abs(x)
    over = abs_x > knee
    y = x.copy()
    y[over] = np.sign(x[over]) * (knee + headroom * np.tanh((abs_x[over] - knee) / headroom))
    y_f32 = np.clip(y.astype(np.float32), -ceiling_f32, ceiling_f32)
    return AudioBuffer(samples=np.ascontiguousarray(y_f32, dtype=np.float32), sample_rate=buf.sample_rate)


def crossfade_concat(
    buffers: Sequence[AudioBuffer],
    crossfade_ms: float = 20.0,
) -> AudioBuffer:
    """Concatenate AudioBuffers with equal-power cosine/sine crossfades."""
    if not buffers:
        return AudioBuffer(samples=np.empty(0, dtype=np.float32), sample_rate=24000)

    base_sr = buffers[0].sample_rate
    non_empty = [b for b in buffers if b.num_samples > 0]
    if not non_empty:
        return AudioBuffer(samples=np.empty(0, dtype=np.float32), sample_rate=base_sr)
    if len(non_empty) == 1:
        only = non_empty[0]
        if only.sample_rate != base_sr:
            return resample_audio(only, base_sr)
        return AudioBuffer(samples=only.samples.copy(), sample_rate=base_sr)

    fade_samples = max(0, round(max(0.0, crossfade_ms) * base_sr / 1000.0))
    first = non_empty[0]
    if first.sample_rate != base_sr:
        first = resample_audio(first, base_sr)
    acc = first.samples.astype(np.float64, copy=True)

    for buf in non_empty[1:]:
        current = buf if buf.sample_rate == base_sr else resample_audio(buf, base_sr)
        nxt = current.samples.astype(np.float64, copy=False)
        n_fade = min(fade_samples, acc.size, nxt.size)
        if n_fade <= 0:
            acc = np.concatenate([acc, nxt])
            continue

        if n_fade == 1:
            theta = np.array([0.25 * math.pi], dtype=np.float64)
        else:
            theta = np.linspace(0.0, 0.5 * math.pi, n_fade, endpoint=True, dtype=np.float64)
        overlap = acc[-n_fade:] * np.cos(theta) + nxt[:n_fade] * np.sin(theta)
        acc = np.concatenate([acc[:-n_fade], overlap, nxt[n_fade:]])

    return AudioBuffer(samples=np.ascontiguousarray(acc, dtype=np.float32), sample_rate=base_sr)


def encode_wav_bytes(buf: AudioBuffer) -> bytes:
    """Encode an AudioBuffer as 16-bit PCM WAV bytes."""
    clean = np.clip(
        np.nan_to_num(buf.samples, nan=0.0, posinf=1.0, neginf=-1.0),
        -1.0,
        1.0,
    ).astype(np.float32, copy=False)
    bio = io.BytesIO()
    sf.write(bio, clean, samplerate=buf.sample_rate, format="WAV", subtype="PCM_16")
    return bio.getvalue()


def decode_wav_bytes(data: bytes) -> AudioBuffer:
    """Decode WAV bytes into a mono float32 AudioBuffer."""
    samples, sr = sf.read(io.BytesIO(data), dtype="float32", always_2d=False)
    return AudioBuffer(samples=np.asarray(samples, dtype=np.float32), sample_rate=int(sr))
