"""Stateful, chunk-invariant DSP building blocks for real-time Cephalon processing."""

from __future__ import annotations

import math
from collections.abc import Sequence
from typing import Protocol, runtime_checkable

import numpy as np
from scipy import signal


@runtime_checkable
class AudioProcessor(Protocol):
    """Streaming-capable mono float32 audio processor."""

    def process_chunk(self, chunk: np.ndarray) -> np.ndarray: ...

    def reset(self) -> None: ...

    def process(self, samples: np.ndarray, chunk_size: int = 1024) -> np.ndarray: ...


def process_in_chunks(
    processor: AudioProcessor,
    samples: np.ndarray,
    chunk_size: int = 1024,
) -> np.ndarray:
    """Process a 1D mono signal by streaming fixed-size chunks through `processor`."""
    if chunk_size <= 0:
        raise ValueError(f"chunk_size must be positive, got {chunk_size}")
    arr = np.asarray(samples, dtype=np.float32)
    if arr.ndim != 1:
        raise ValueError(f"Expected 1D audio array, got shape {arr.shape}")
    if arr.size == 0:
        return np.empty(0, dtype=np.float32)
    chunks = [
        processor.process_chunk(arr[start : start + chunk_size])
        for start in range(0, arr.size, chunk_size)
    ]
    return np.ascontiguousarray(np.concatenate(chunks), dtype=np.float32)


def _rbj_peaking_sos(
    sample_rate: int,
    center_hz: float,
    gain_db: float,
    q: float,
) -> np.ndarray | None:
    """Build a single RBJ peaking EQ second-order section safely below Nyquist."""
    if abs(gain_db) < 1e-6 or q <= 0.0 or center_hz <= 0.0:
        return None
    nyquist = 0.5 * float(sample_rate)
    if center_hz >= nyquist * 0.98:
        return None
    f0 = min(max(center_hz, 1.0), nyquist * 0.95)
    a_amp = 10.0 ** (gain_db / 40.0)
    w0 = 2.0 * math.pi * f0 / float(sample_rate)
    alpha = math.sin(w0) / (2.0 * q)
    cos_w0 = math.cos(w0)

    b0 = 1.0 + alpha * a_amp
    b1 = -2.0 * cos_w0
    b2 = 1.0 - alpha * a_amp
    a0 = 1.0 + alpha / a_amp
    a1 = -2.0 * cos_w0
    a2 = 1.0 - alpha / a_amp

    return np.array(
        [[b0 / a0, b1 / a0, b2 / a0, 1.0, a1 / a0, a2 / a0]],
        dtype=np.float64,
    )


class StatefulBiquadChain:
    """Cascaded Butterworth HPF/LPF and RBJ peaking EQ chain with continuous SOS state."""

    def __init__(
        self,
        sample_rate: int,
        *,
        highpass_hz: float | None = None,
        lowpass_hz: float | None = None,
        peaking_eqs: Sequence[tuple[float, float, float]] = (),
        highpass_order: int = 2,
        lowpass_order: int = 2,
    ) -> None:
        if sample_rate <= 0:
            raise ValueError(f"sample_rate must be positive, got {sample_rate}")
        self._sample_rate = int(sample_rate)
        nyquist = 0.5 * float(self._sample_rate)
        sections: list[np.ndarray] = []

        if highpass_hz is not None and highpass_hz > 0.0:
            wn = min(highpass_hz / nyquist, 0.95)
            if wn > 1e-4:
                sections.append(
                    signal.butter(highpass_order, wn, btype="highpass", output="sos").astype(
                        np.float64,
                        copy=False,
                    )
                )

        if lowpass_hz is not None and lowpass_hz > 0.0:
            wn = lowpass_hz / nyquist
            if 1e-4 < wn < 0.98:
                sections.append(
                    signal.butter(lowpass_order, wn, btype="lowpass", output="sos").astype(
                        np.float64,
                        copy=False,
                    )
                )

        for center_hz, gain_db, q in peaking_eqs:
            eq_sos = _rbj_peaking_sos(self._sample_rate, center_hz, gain_db, q)
            if eq_sos is not None:
                sections.append(eq_sos)

        self._sos: np.ndarray | None = (
            np.vstack(sections) if sections else None
        )
        self._zi: np.ndarray | None = None
        self.reset()

    def reset(self) -> None:
        if self._sos is not None:
            self._zi = np.zeros((self._sos.shape[0], 2), dtype=np.float64)
        else:
            self._zi = None

    def process_chunk(self, chunk: np.ndarray) -> np.ndarray:
        arr = np.asarray(chunk, dtype=np.float32)
        if arr.size == 0:
            return np.empty(0, dtype=np.float32)
        if self._sos is None or self._zi is None:
            return np.array(arr, dtype=np.float32, copy=True)
        out, self._zi = signal.sosfilt(
            self._sos,
            arr.astype(np.float64, copy=False),
            zi=self._zi,
        )
        return np.ascontiguousarray(out, dtype=np.float32)

    def process(self, samples: np.ndarray, chunk_size: int = 1024) -> np.ndarray:
        return process_in_chunks(self, samples, chunk_size=chunk_size)


class StatefulCombResonator:
    """Sample-accurate ring-buffer feedback comb resonator stateful across chunks."""

    def __init__(
        self,
        sample_rate: int,
        *,
        delay_ms: float = 5.5,
        feedback: float = 0.22,
        wet: float = 0.06,
    ) -> None:
        if sample_rate <= 0:
            raise ValueError(f"sample_rate must be positive, got {sample_rate}")
        self._sample_rate = int(sample_rate)
        self._delay_samples = max(1, round(max(0.0, delay_ms) * self._sample_rate / 1000.0))
        self._feedback = float(np.clip(feedback, -0.95, 0.95))
        self._wet = float(np.clip(wet, 0.0, 1.0))
        self._enabled = delay_ms > 0.0 and self._wet > 0.0
        self._ring = np.zeros(self._delay_samples, dtype=np.float64)
        self._idx = 0

    def reset(self) -> None:
        self._ring.fill(0.0)
        self._idx = 0

    def process_chunk(self, chunk: np.ndarray) -> np.ndarray:
        arr = np.asarray(chunk, dtype=np.float32)
        if arr.size == 0:
            return np.empty(0, dtype=np.float32)
        if not self._enabled:
            return np.array(arr, dtype=np.float32, copy=True)

        x = arr.astype(np.float64, copy=False)
        n = x.size
        out = np.empty(n, dtype=np.float64)
        ring = self._ring
        delay = self._delay_samples
        fb = self._feedback
        wet = self._wet
        dry = 1.0 - wet
        idx = self._idx

        pos = 0
        while pos < n:
            # Since step <= delay, every delayed read comes from the prior ring rotation.
            step = min(n - pos, delay - idx)
            x_sub = x[pos : pos + step]
            y_sub = x_sub + fb * ring[idx : idx + step]
            ring[idx : idx + step] = y_sub
            out[pos : pos + step] = dry * x_sub + wet * y_sub
            idx += step
            if idx == delay:
                idx = 0
            pos += step

        self._idx = idx
        return np.ascontiguousarray(out, dtype=np.float32)

    def process(self, samples: np.ndarray, chunk_size: int = 1024) -> np.ndarray:
        return process_in_chunks(self, samples, chunk_size=chunk_size)


class StatefulCompressor:
    """Smooth attack/release envelope-follower compressor stateful across chunks."""

    def __init__(
        self,
        sample_rate: int,
        *,
        threshold_db: float = -14.0,
        ratio: float = 2.2,
        attack_ms: float = 5.0,
        release_ms: float = 60.0,
        makeup_gain_db: float = 0.0,
    ) -> None:
        if sample_rate <= 0:
            raise ValueError(f"sample_rate must be positive, got {sample_rate}")
        self._sample_rate = int(sample_rate)
        self._threshold_db = float(threshold_db)
        self._ratio = max(1.0, float(ratio))
        self._makeup_gain_db = float(makeup_gain_db)
        self._attack_coeff = math.exp(
            -1.0 / max(1.0, max(0.0, attack_ms) * self._sample_rate / 1000.0)
        )
        self._release_coeff = math.exp(
            -1.0 / max(1.0, max(0.0, release_ms) * self._sample_rate / 1000.0)
        )
        self._env = 0.0

    def reset(self) -> None:
        self._env = 0.0

    def process_chunk(self, chunk: np.ndarray) -> np.ndarray:
        arr = np.asarray(chunk, dtype=np.float32)
        if arr.size == 0:
            return np.empty(0, dtype=np.float32)
        if self._ratio <= 1.0 and abs(self._makeup_gain_db) < 1e-9:
            return np.array(arr, dtype=np.float32, copy=True)

        x = arr.astype(np.float64, copy=False)
        abs_samples = np.abs(x).tolist()
        env = self._env
        a_coeff = self._attack_coeff
        r_coeff = self._release_coeff
        one_minus_a = 1.0 - a_coeff
        one_minus_r = 1.0 - r_coeff

        env_out = [0.0] * len(abs_samples)
        for i, level in enumerate(abs_samples):
            if level > env:
                env = a_coeff * env + one_minus_a * level
            else:
                env = r_coeff * env + one_minus_r * level
            env_out[i] = env
        self._env = env

        env_arr = np.asarray(env_out, dtype=np.float64)
        env_db = 20.0 * np.log10(np.maximum(env_arr, 1e-12))
        over_db = np.maximum(0.0, env_db - self._threshold_db)
        gain_reduction_db = over_db * (1.0 - 1.0 / self._ratio)
        gain = np.power(10.0, (-gain_reduction_db + self._makeup_gain_db) / 20.0)
        return np.ascontiguousarray(x * gain, dtype=np.float32)

    def process(self, samples: np.ndarray, chunk_size: int = 1024) -> np.ndarray:
        return process_in_chunks(self, samples, chunk_size=chunk_size)


class StatefulPitchShifter:
    """Real-time chunk-invariant dual-head granular delay-line pitch shifter."""

    def __init__(
        self,
        sample_rate: int,
        *,
        semitones: float = 0.0,
        wet: float = 1.0,
        window_ms: float = 42.0,
    ) -> None:
        if sample_rate <= 0:
            raise ValueError(f"sample_rate must be positive, got {sample_rate}")
        self._sample_rate = int(sample_rate)
        self._semitones = float(np.clip(semitones, -12.0, 12.0))
        self._wet = float(np.clip(wet, 0.0, 1.0))
        self._ratio = 2.0 ** (self._semitones / 12.0)
        self._enabled = abs(self._semitones) > 1e-4 and self._wet > 0.0
        self._win = max(64, round(max(12.0, window_ms) * self._sample_rate / 1000.0))
        # Buffer must be strictly larger than max delay (self._win + 2) for interpolation.
        self._buf_len = self._win * 2 + 8
        self._buf = np.zeros(self._buf_len, dtype=np.float64)
        self._write_idx = 0
        self._phase = 0.0

    def reset(self) -> None:
        self._buf.fill(0.0)
        self._write_idx = 0
        self._phase = 0.0

    def process_chunk(self, chunk: np.ndarray) -> np.ndarray:
        arr = np.asarray(chunk, dtype=np.float32)
        if arr.size == 0:
            return np.empty(0, dtype=np.float32)
        if not self._enabled:
            return np.array(arr, dtype=np.float32, copy=True)

        x = arr.astype(np.float64, copy=False)
        n = x.size
        buf = self._buf
        buf_len = self._buf_len
        win = float(self._win)
        rate = (1.0 - self._ratio) / win
        wet = self._wet
        dry = 1.0 - wet
        w_idx = self._write_idx
        phase = self._phase

        out = np.empty(n, dtype=np.float64)
        two_pi = 2.0 * math.pi
        for i in range(n):
            sample = float(x[i])
            buf[w_idx] = sample

            p0 = phase
            p1 = phase + 0.5
            if p1 >= 1.0:
                p1 -= 1.0

            d0 = p0 * win + 1.0
            d1 = p1 * win + 1.0

            r0 = w_idx - d0
            if r0 < 0.0:
                r0 += buf_len
            i0 = int(r0)
            f0 = r0 - i0
            i0_next = i0 + 1
            if i0_next >= buf_len:
                i0_next = 0
            s0 = buf[i0] + f0 * (buf[i0_next] - buf[i0])

            r1 = w_idx - d1
            if r1 < 0.0:
                r1 += buf_len
            i1 = int(r1)
            f1 = r1 - i1
            i1_next = i1 + 1
            if i1_next >= buf_len:
                i1_next = 0
            s1 = buf[i1] + f1 * (buf[i1_next] - buf[i1])

            g0 = 0.5 * (1.0 - math.cos(two_pi * p0))
            g1 = 0.5 * (1.0 - math.cos(two_pi * p1))
            shifted = g0 * s0 + g1 * s1
            out[i] = dry * sample + wet * shifted

            w_idx += 1
            if w_idx == buf_len:
                w_idx = 0
            phase = (phase + rate) % 1.0

        self._write_idx = w_idx
        self._phase = phase
        return np.ascontiguousarray(out, dtype=np.float32)

    def process(self, samples: np.ndarray, chunk_size: int = 1024) -> np.ndarray:
        return process_in_chunks(self, samples, chunk_size=chunk_size)
