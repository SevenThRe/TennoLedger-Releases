"""Normal Cephalon voice DSP processor (clean metallic presence + soft compression)."""

from __future__ import annotations

import numpy as np

from ordis_voice.dsp.stateful import (
    StatefulBiquadChain,
    StatefulCombResonator,
    StatefulCompressor,
    StatefulPitchShifter,
    process_in_chunks,
)
from ordis_voice.models import NormalDspConfig


class NormalCephalonProcessor:
    """Stateful chunkable DSP chain for polite Cephalon speech."""

    def __init__(self, sample_rate: int, config: NormalDspConfig) -> None:
        if sample_rate <= 0:
            raise ValueError(f"sample_rate must be positive, got {sample_rate}")
        self._sample_rate = int(sample_rate)
        self._config = config
        self._pitch = StatefulPitchShifter(
            self._sample_rate,
            semitones=config.pitch_semitones,
            wet=1.0,
        )
        self._eq = StatefulBiquadChain(
            self._sample_rate,
            highpass_hz=config.highpass_hz,
            lowpass_hz=config.lowpass_hz,
            peaking_eqs=[
                (config.presence_hz, config.presence_gain_db, config.presence_q),
            ],
        )
        self._comb = StatefulCombResonator(
            self._sample_rate,
            delay_ms=config.comb_delay_ms,
            feedback=config.comb_feedback,
            wet=config.comb_wet,
        )
        self._comp = StatefulCompressor(
            self._sample_rate,
            threshold_db=config.comp_threshold_db,
            ratio=config.comp_ratio,
        )

    def reset(self) -> None:
        self._pitch.reset()
        self._eq.reset()
        self._comb.reset()
        self._comp.reset()

    def process_chunk(self, chunk: np.ndarray) -> np.ndarray:
        arr = np.asarray(chunk, dtype=np.float32)
        if arr.size == 0:
            return np.empty(0, dtype=np.float32)
        if not self._config.enabled:
            return np.array(arr, dtype=np.float32, copy=True)

        y = self._pitch.process_chunk(arr)
        y = self._eq.process_chunk(y)
        y = self._comb.process_chunk(y)
        y = self._comp.process_chunk(y)
        return y

    def process(self, samples: np.ndarray, chunk_size: int = 1024) -> np.ndarray:
        return process_in_chunks(self, samples, chunk_size=chunk_size)
