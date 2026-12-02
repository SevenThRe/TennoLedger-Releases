"""Glitch Cephalon voice DSP processor (bitcrush, ring mod, overdrive, micro-stutter)."""

from __future__ import annotations

import math

import numpy as np

from ordis_voice.dsp.stateful import (
    StatefulBiquadChain,
    StatefulCombResonator,
    StatefulPitchShifter,
    process_in_chunks,
)
from ordis_voice.models import GlitchDspConfig


class GlitchCephalonProcessor:
    """Stateful chunkable DSP chain for fractured Cephalon glitch outbursts."""

    def __init__(
        self,
        sample_rate: int,
        config: GlitchDspConfig,
        *,
        intensity: float = 1.0,
        seed: int = 42,
    ) -> None:
        if sample_rate <= 0:
            raise ValueError(f"sample_rate must be positive, got {sample_rate}")
        self._sample_rate = int(sample_rate)
        self._config = config
        self._intensity = float(max(0.0, intensity))
        self._seed = int(seed)
        self._active = bool(config.enabled and self._intensity > 0.0)

        scaled_semitones = float(np.clip(config.pitch_semitones * self._intensity, -12.0, 12.0))
        self._pitch = StatefulPitchShifter(
            self._sample_rate,
            semitones=scaled_semitones,
            wet=float(np.clip(config.pitch_wet, 0.0, 1.0)),
        )

        low_boost_db = min(15.0, config.low_boost_db * self._intensity)
        mid_boost_db = min(15.0, config.mid_boost_db * self._intensity)
        peaking: list[tuple[float, float, float]] = [
            (config.low_boost_hz, low_boost_db, 1.0),
            (config.mid_boost_hz, mid_boost_db, 1.1),
        ]
        self._eq = StatefulBiquadChain(
            self._sample_rate,
            highpass_hz=config.highpass_hz,
            lowpass_hz=config.lowpass_hz,
            peaking_eqs=peaking,
        )
        self._comb = StatefulCombResonator(
            self._sample_rate,
            delay_ms=config.comb_delay_ms,
            feedback=config.comb_feedback,
            wet=float(np.clip(config.comb_wet * min(self._intensity, 1.3), 0.0, 1.0)),
        )
        self._secondary_comb = StatefulCombResonator(
            self._sample_rate,
            delay_ms=config.secondary_comb_delay_ms,
            feedback=config.secondary_comb_feedback,
            wet=float(np.clip(config.secondary_comb_wet * self._intensity, 0.0, 1.0)),
        )

        self._downsample_factor = max(
            1,
            round(1.0 + max(0, config.downsample_factor - 1) * self._intensity),
        )
        self._bit_depth = float(
            np.clip(16.0 - (16.0 - config.bit_depth) * self._intensity, 2.0, 16.0)
        )
        self._ring_mod_hz = max(0.0, float(config.ring_mod_hz))
        self._ring_mod_wet = float(np.clip(config.ring_mod_wet * self._intensity, 0.0, 1.0))
        self._drive = max(1.0, 1.0 + max(0.0, config.drive - 1.0) * self._intensity)
        self._drive_norm = math.tanh(self._drive) if self._drive > 1.0 else 1.0

        self._stutter_prob = float(np.clip(config.stutter_prob * self._intensity, 0.0, 0.95))
        self._stutter_len = max(
            1,
            round(max(1.0, config.stutter_ms) * self._sample_rate / 1000.0),
        )
        self._stutter_repeats = max(
            1,
            round(max(1, config.stutter_repeats) * max(1.0, self._intensity)),
        )
        self._grain_window = self._build_grain_window(self._stutter_len)

        self._sh_counter = 0
        self._sh_held = 0.0
        self._ring_sample_idx = 0
        self._rng = np.random.default_rng(self._seed)
        self._history = np.zeros(self._stutter_len, dtype=np.float64)
        self._hist_pos = 0
        self._hist_filled = 0
        self._grid_pos = 0
        self._stutter_grain = np.zeros(self._stutter_len, dtype=np.float64)
        self._stutter_repeats_left = 0
        self._stutter_read_pos = 0

    @staticmethod
    def _build_grain_window(length: int) -> np.ndarray:
        window = np.ones(length, dtype=np.float64)
        taper = min(16, length // 8)
        if taper > 0:
            ramp = 0.5 - 0.5 * np.cos(np.linspace(0.0, math.pi, taper, dtype=np.float64))
            window[:taper] = ramp
            window[-taper:] = ramp[::-1]
        return window

    def reset(self) -> None:
        self._pitch.reset()
        self._eq.reset()
        self._comb.reset()
        self._secondary_comb.reset()
        self._sh_counter = 0
        self._sh_held = 0.0
        self._ring_sample_idx = 0
        self._rng = np.random.default_rng(self._seed)
        self._history.fill(0.0)
        self._hist_pos = 0
        self._hist_filled = 0
        self._grid_pos = 0
        self._stutter_grain.fill(0.0)
        self._stutter_repeats_left = 0
        self._stutter_read_pos = 0

    def _apply_sample_and_hold(self, x: np.ndarray) -> np.ndarray:
        factor = self._downsample_factor
        if factor <= 1:
            return x
        n = x.size
        out = np.empty(n, dtype=np.float64)
        offset = self._sh_counter % factor
        lead = 0
        if offset > 0:
            lead = min(n, factor - offset)
            out[:lead] = self._sh_held

        rem = x[lead:]
        if rem.size > 0:
            held_vals = rem[::factor]
            repeated = np.repeat(held_vals, factor)[: rem.size]
            out[lead:] = repeated
            self._sh_held = float(held_vals[-1])

        self._sh_counter = (self._sh_counter + n) % factor
        return out

    def _apply_bitcrush(self, x: np.ndarray) -> np.ndarray:
        if self._bit_depth >= 16.0:
            return x
        levels = 2.0 ** (self._bit_depth - 1.0)
        return np.round(x * levels) / levels

    def _apply_ring_mod(self, x: np.ndarray) -> np.ndarray:
        if self._ring_mod_hz <= 0.0 or self._ring_mod_wet <= 0.0:
            return x
        n = x.size
        indices = self._ring_sample_idx + np.arange(n, dtype=np.float64)
        self._ring_sample_idx += n
        carrier = np.sin(2.0 * math.pi * self._ring_mod_hz * indices / float(self._sample_rate))
        wet = self._ring_mod_wet
        return (1.0 - wet) * x + wet * (x * carrier)

    def _apply_overdrive(self, x: np.ndarray) -> np.ndarray:
        if self._drive <= 1.0:
            return x
        return np.tanh(x * self._drive) / self._drive_norm

    def _push_history(self, segment: np.ndarray) -> None:
        m = segment.size
        if m == 0:
            return
        cap = self._stutter_len
        if m >= cap:
            self._history[:] = segment[-cap:]
            self._hist_pos = 0
            self._hist_filled = cap
            return

        first = min(m, cap - self._hist_pos)
        self._history[self._hist_pos : self._hist_pos + first] = segment[:first]
        rem = m - first
        if rem > 0:
            self._history[:rem] = segment[first:]
        self._hist_pos = (self._hist_pos + m) % cap
        self._hist_filled = min(cap, self._hist_filled + m)

    def _snapshot_history(self) -> np.ndarray:
        pos = self._hist_pos
        if pos == 0:
            return self._history.copy()
        return np.concatenate([self._history[pos:], self._history[:pos]])

    def _apply_stutter(self, x: np.ndarray) -> np.ndarray:
        if self._stutter_prob <= 0.0 or self._config.stutter_ms <= 0.0:
            return x
        n = x.size
        out = np.empty(n, dtype=np.float64)
        stutter_len = self._stutter_len
        pos = 0

        while pos < n:
            if self._stutter_repeats_left > 0:
                step = min(n - pos, stutter_len - self._stutter_read_pos)
                out[pos : pos + step] = self._stutter_grain[
                    self._stutter_read_pos : self._stutter_read_pos + step
                ]
                self._push_history(x[pos : pos + step])
                self._stutter_read_pos += step
                self._grid_pos = (self._grid_pos + step) % stutter_len
                if self._stutter_read_pos == stutter_len:
                    self._stutter_read_pos = 0
                    self._stutter_repeats_left -= 1
                pos += step
            else:
                step = min(n - pos, stutter_len - self._grid_pos)
                seg = x[pos : pos + step]
                out[pos : pos + step] = seg
                self._push_history(seg)
                self._grid_pos += step
                pos += step
                if self._grid_pos == stutter_len:
                    self._grid_pos = 0
                    if self._hist_filled >= stutter_len:
                        draw = float(self._rng.random())
                        if draw < self._stutter_prob:
                            grain = self._snapshot_history()
                            if float(np.max(np.abs(grain))) > 1e-4:
                                self._stutter_grain[:] = grain * self._grain_window
                                self._stutter_repeats_left = self._stutter_repeats
                                self._stutter_read_pos = 0
        return out

    def process_chunk(self, chunk: np.ndarray) -> np.ndarray:
        arr = np.asarray(chunk, dtype=np.float32)
        if arr.size == 0:
            return np.empty(0, dtype=np.float32)
        if not self._active:
            return np.array(arr, dtype=np.float32, copy=True)

        y_f32 = self._pitch.process_chunk(arr)
        y_f32 = self._eq.process_chunk(y_f32)
        y_f32 = self._comb.process_chunk(y_f32)
        y_f32 = self._secondary_comb.process_chunk(y_f32)
        y = y_f32.astype(np.float64, copy=False)
        y = self._apply_sample_and_hold(y)
        y = self._apply_bitcrush(y)
        y = self._apply_ring_mod(y)
        y = self._apply_overdrive(y)
        y = self._apply_stutter(y)
        return np.ascontiguousarray(y, dtype=np.float32)

    def process(self, samples: np.ndarray, chunk_size: int = 1024) -> np.ndarray:
        return process_in_chunks(self, samples, chunk_size=chunk_size)
