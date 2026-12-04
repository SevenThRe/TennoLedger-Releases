"""Shared data contracts for the Cephalon dual-state voice synthesis pipeline."""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from pathlib import Path
from typing import Literal

import numpy as np


class VoiceMode(str, Enum):
    NORMAL = "normal"
    GLITCH = "glitch"


@dataclass(frozen=True, slots=True)
class Segment:
    mode: VoiceMode
    text: str
    intensity: float = 1.0
    index: int = 0

    def __post_init__(self) -> None:
        if not 0.0 <= self.intensity <= 2.0:
            raise ValueError(f"intensity must be within [0.0, 2.0], got {self.intensity}")


@dataclass(slots=True)
class AudioBuffer:
    samples: np.ndarray
    sample_rate: int

    def __post_init__(self) -> None:
        if self.sample_rate <= 0:
            raise ValueError(f"sample_rate must be positive, got {self.sample_rate}")
        arr = np.asarray(self.samples, dtype=np.float32)
        if arr.ndim == 2:
            arr = arr.mean(axis=1, dtype=np.float32)
        elif arr.ndim != 1:
            raise ValueError(f"AudioBuffer expects 1D or 2D array, got shape {arr.shape}")
        self.samples = np.ascontiguousarray(arr, dtype=np.float32)

    @property
    def num_samples(self) -> int:
        return int(self.samples.shape[0])

    @property
    def duration_sec(self) -> float:
        return self.num_samples / float(self.sample_rate)


@dataclass(frozen=True, slots=True)
class ReferenceClip:
    audio_path: Path
    text: str = ""


@dataclass(frozen=True, slots=True)
class NormalDspConfig:
    enabled: bool = True
    pitch_semitones: float = 0.0
    highpass_hz: float = 130.0
    lowpass_hz: float = 9500.0
    presence_hz: float = 3200.0
    presence_gain_db: float = 2.5
    presence_q: float = 1.1
    comb_delay_ms: float = 14.83
    comb_feedback: float = 0.31
    comb_wet: float = 0.58
    comp_threshold_db: float = -14.0
    comp_ratio: float = 2.4


@dataclass(frozen=True, slots=True)
class GlitchDspConfig:
    enabled: bool = True
    pitch_semitones: float = -3.0
    pitch_wet: float = 0.85
    highpass_hz: float = 100.0
    lowpass_hz: float = 6500.0
    mid_boost_hz: float = 1850.0
    mid_boost_db: float = 6.5
    comb_delay_ms: float = 14.83
    comb_feedback: float = 0.36
    comb_wet: float = 0.60
    secondary_comb_delay_ms: float = 9.46
    secondary_comb_feedback: float = 0.28
    secondary_comb_wet: float = 0.25
    bit_depth: float = 8.5
    downsample_factor: int = 2
    ring_mod_hz: float = 42.0
    ring_mod_wet: float = 0.18
    drive: float = 2.8
    stutter_prob: float = 0.10
    stutter_ms: float = 26.0
    stutter_repeats: int = 2
    low_boost_hz: float = 180.0
    low_boost_db: float = 3.0


@dataclass(frozen=True, slots=True)
class TransitionDspConfig:
    enabled: bool = True
    duration_ms: float = 42.0
    gain_db: float = -14.0
    crackle_density: float = 0.18


@dataclass(frozen=True, slots=True)
class MasteringConfig:
    target_rms_db: float = -16.0
    crossfade_ms: float = 20.0
    trim_silence_db: float = -42.0
    trim_pad_ms: float = 18.0
    limiter_ceiling_db: float = -1.0


@dataclass(frozen=True, slots=True)
class DspPreset:
    name: str
    description: str
    normal: NormalDspConfig
    glitch: GlitchDspConfig
    transition: TransitionDspConfig
    mastering: MasteringConfig


@dataclass(frozen=True, slots=True)
class FishSpeechConfig:
    api_url: str = "http://127.0.0.1:8080/v1/tts"
    api_key: str = ""
    timeout_sec: float = 60.0
    normal_ref_id: str = ""
    glitch_ref_id: str = ""
    normal_references: tuple[ReferenceClip, ...] = ()
    glitch_references: tuple[ReferenceClip, ...] = ()
    temperature: float = 0.45
    top_p: float = 0.6
    repetition_penalty: float = 1.15
    use_memory_cache: Literal["on", "off"] = "on"


@dataclass(frozen=True, slots=True)
class AppConfig:
    backend: Literal["mock", "fish_speech"] = "mock"
    preset_name: str = "cloned_enhance"
    sample_rate: int = 24000
    dsp_chunk_size: int = 1024
    dsp_seed: int = 42
    host: str = "127.0.0.1"
    port: int = 8789
    auth_token: str = ""
    presets_path: Path = Path("config/presets.toml")
    fish_speech: FishSpeechConfig = field(default_factory=FishSpeechConfig)
    presets: dict[str, DspPreset] = field(default_factory=dict)

    def get_preset(self, name: str | None = None) -> DspPreset:
        key = name or self.preset_name
        if key not in self.presets:
            available = ", ".join(sorted(self.presets)) or "<none>"
            raise KeyError(f"Unknown DSP preset '{key}'. Available: {available}")
        return self.presets[key]


@dataclass(frozen=True, slots=True)
class SynthesisStreamFrame:
    index: int
    mode: VoiceMode
    text: str
    sample_rate: int
    duration_sec: float
    wav_bytes: bytes
    is_transition: bool = False
