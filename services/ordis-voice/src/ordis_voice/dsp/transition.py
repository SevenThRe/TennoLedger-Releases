"""Procedural copyright-free Cephalon state transition SFX generator."""

from __future__ import annotations

import math

import numpy as np
from scipy import signal

from ordis_voice.models import AudioBuffer, TransitionDspConfig


def generate_transition_zap(
    sample_rate: int,
    config: TransitionDspConfig,
    *,
    seed: int = 42,
) -> AudioBuffer:
    """Synthesize a short deterministic digital static/chirp zap via pure math."""
    if sample_rate <= 0:
        raise ValueError(f"sample_rate must be positive, got {sample_rate}")
    if not config.enabled or config.duration_ms <= 0.0:
        return AudioBuffer(samples=np.empty(0, dtype=np.float32), sample_rate=int(sample_rate))

    sr = int(sample_rate)
    n_samples = round(config.duration_ms * sr / 1000.0)
    if n_samples <= 0:
        return AudioBuffer(samples=np.empty(0, dtype=np.float32), sample_rate=sr)

    rng = np.random.default_rng(int(seed))
    nyquist = 0.5 * float(sr)

    # 1. Bandpass-filtered digital noise bed.
    noise = rng.standard_normal(n_samples)
    low_hz = min(650.0, nyquist * 0.25)
    high_hz = min(5600.0, nyquist * 0.85)
    if low_hz < high_hz and n_samples >= 12:
        sos = signal.butter(
            2,
            [low_hz / nyquist, high_hz / nyquist],
            btype="bandpass",
            output="sos",
        )
        bp_noise = signal.sosfilt(sos, noise)
    else:
        bp_noise = noise
    noise_peak = float(np.max(np.abs(bp_noise)))
    if noise_peak > 1e-12:
        bp_noise = bp_noise / noise_peak

    # 2. Rapid descending chirp with erratic frequency jitter.
    u = np.linspace(0.0, 1.0, n_samples, endpoint=False, dtype=np.float64)
    f_start = min(3600.0, nyquist * 0.72)
    f_end = min(280.0, nyquist * 0.12)
    base_freq = f_start * np.power(max(f_end / max(f_start, 1.0), 1e-4), u)
    step_count = max(4, min(16, n_samples // 16 or 1))
    jitter_steps = rng.uniform(-0.22, 0.22, size=step_count)
    jitter = np.repeat(jitter_steps, math.ceil(n_samples / step_count))[:n_samples]
    inst_freq = np.clip(base_freq * (1.0 + jitter), 20.0, nyquist * 0.92)
    phase = 2.0 * math.pi * np.cumsum(inst_freq) / float(sr)
    chirp = np.sin(phase)

    # 3. Sparse impulse crackle scaled by crackle_density.
    density = float(np.clip(config.crackle_density, 0.0, 1.0))
    crackle_mask = rng.random(n_samples) < (density * 0.16)
    crackle = np.where(crackle_mask, rng.uniform(-1.0, 1.0, size=n_samples), 0.0)

    raw = 0.45 * bp_noise + 0.35 * chirp + 0.40 * crackle

    # 4. Sharp attack and smooth zero-terminating decay envelope.
    attack_len = max(1, min(n_samples, round(0.08 * n_samples)))
    env = np.empty(n_samples, dtype=np.float64)
    env[:attack_len] = np.linspace(0.0, 1.0, attack_len, endpoint=True, dtype=np.float64)
    if attack_len < n_samples:
        decay_u = np.linspace(0.0, 1.0, n_samples - attack_len, endpoint=True, dtype=np.float64)
        env[attack_len:] = np.exp(-4.2 * decay_u) * (1.0 - decay_u)

    shaped = raw * env
    peak = float(np.max(np.abs(shaped)))
    if peak > 1e-12:
        shaped = shaped / peak

    gain = 10.0 ** (float(config.gain_db) / 20.0)
    out = np.ascontiguousarray(shaped * gain, dtype=np.float32)
    return AudioBuffer(samples=out, sample_rate=sr)
