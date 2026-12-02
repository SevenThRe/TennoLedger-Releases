"""Reference audio preprocessing utilities for Fish Speech voice cloning."""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly

_CLIPPING_THRESHOLD = 0.999
_MIN_RECOMMENDED_DURATION_SEC = 3.0
_MAX_RECOMMENDED_DURATION_SEC = 15.0
_DB_FLOOR = 1e-12


@dataclass(frozen=True, slots=True)
class RefPrepReport:
    output_path: Path
    input_count: int
    sample_rate: int
    duration_sec: float
    peak_db: float
    rms_db: float
    clipped_samples: int
    warnings: tuple[str, ...]


def _db_to_linear(db: float) -> float:
    return float(10.0 ** (db / 20.0))


def _linear_to_db(amplitude: float) -> float:
    return float(20.0 * math.log10(max(amplitude, _DB_FLOOR)))


def _trim_silence(samples: np.ndarray, threshold: float) -> np.ndarray:
    active = np.flatnonzero(np.abs(samples) > threshold)
    if active.size == 0:
        return np.empty(0, dtype=np.float32)
    return samples[int(active[0]) : int(active[-1]) + 1]


def prepare_reference_audio(
    input_paths: Sequence[Path],
    output_path: Path,
    *,
    target_sample_rate: int = 24000,
    gap_ms: float = 180.0,
    trim_silence_db: float = -42.0,
    target_peak_db: float = -3.0,
) -> RefPrepReport:
    """Convert, trim, join, and peak-normalize local reference clips to 16-bit mono WAV."""
    paths = [Path(p) for p in input_paths]
    if not paths:
        raise ValueError("input_paths must contain at least one audio file")
    if target_sample_rate <= 0:
        raise ValueError(f"target_sample_rate must be positive, got {target_sample_rate}")
    if gap_ms < 0.0:
        raise ValueError(f"gap_ms must be non-negative, got {gap_ms}")
    if target_peak_db > 0.0:
        raise ValueError(f"target_peak_db must be <= 0.0 dBFS, got {target_peak_db}")

    trim_threshold = _db_to_linear(trim_silence_db)
    clipped_samples = 0
    processed_clips: list[np.ndarray] = []

    for path in paths:
        if not path.is_file():
            raise FileNotFoundError(f"Reference input file not found: {path}")

        raw_audio, sample_rate = sf.read(path, dtype="float32", always_2d=False)
        raw_array = np.asarray(raw_audio, dtype=np.float32)
        clipped_samples += int(np.count_nonzero(np.abs(raw_array) >= _CLIPPING_THRESHOLD))

        if raw_array.ndim == 2:
            mono = raw_array.mean(axis=1, dtype=np.float32)
        elif raw_array.ndim == 1:
            mono = raw_array
        else:
            raise ValueError(f"Unsupported audio dimensions {raw_array.shape} in {path}")

        if int(sample_rate) != target_sample_rate:
            divisor = math.gcd(target_sample_rate, int(sample_rate))
            up = target_sample_rate // divisor
            down = int(sample_rate) // divisor
            mono = resample_poly(mono, up, down).astype(np.float32, copy=False)

        trimmed = _trim_silence(mono, trim_threshold)
        if trimmed.size > 0:
            processed_clips.append(np.ascontiguousarray(trimmed, dtype=np.float32))

    if not processed_clips:
        raise ValueError("All input audio clips were silent or empty after trimming")

    gap_samples = round(target_sample_rate * gap_ms / 1000.0)
    if len(processed_clips) == 1 or gap_samples == 0:
        joined = np.concatenate(processed_clips)
    else:
        silence = np.zeros(gap_samples, dtype=np.float32)
        interleaved: list[np.ndarray] = []
        for idx, clip in enumerate(processed_clips):
            if idx > 0:
                interleaved.append(silence)
            interleaved.append(clip)
        joined = np.concatenate(interleaved)

    peak = float(np.max(np.abs(joined)))
    target_peak = _db_to_linear(target_peak_db)
    if peak > 0.0:
        normalized = np.clip(joined * (target_peak / peak), -1.0, 1.0).astype(np.float32)
    else:
        normalized = joined.astype(np.float32, copy=False)

    resolved_output = Path(output_path)
    resolved_output.parent.mkdir(parents=True, exist_ok=True)
    sf.write(
        resolved_output,
        normalized,
        target_sample_rate,
        subtype="PCM_16",
        format="WAV",
    )

    duration_sec = float(normalized.shape[0]) / float(target_sample_rate)
    out_peak = float(np.max(np.abs(normalized)))
    out_rms = float(np.sqrt(np.mean(np.square(normalized, dtype=np.float64))))
    peak_db = _linear_to_db(out_peak)
    rms_db = _linear_to_db(out_rms)

    warnings: list[str] = []
    if duration_sec < _MIN_RECOMMENDED_DURATION_SEC:
        warnings.append(
            f"Reference duration is {duration_sec:.2f}s (< 3.0s); Fish Speech voice cloning "
            "works best with 5-10s of clean speech."
        )
    if duration_sec > _MAX_RECOMMENDED_DURATION_SEC:
        warnings.append(
            f"Reference duration is {duration_sec:.2f}s (> 15.0s); overly long references "
            "may increase latency or cause prosody drift."
        )
    if clipped_samples > 0:
        warnings.append(
            f"Detected {clipped_samples} clipped input sample(s) (|x| >= 0.999); "
            "use cleaner unclipped recordings for better clone quality."
        )

    return RefPrepReport(
        output_path=resolved_output,
        input_count=len(paths),
        sample_rate=target_sample_rate,
        duration_sec=duration_sec,
        peak_db=peak_db,
        rms_db=rms_db,
        clipped_samples=clipped_samples,
        warnings=tuple(warnings),
    )
