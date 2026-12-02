"""Cephalon-style dual-state TTS and streaming DSP pipeline."""

from .models import (
    AppConfig,
    AudioBuffer,
    DspPreset,
    FishSpeechConfig,
    GlitchDspConfig,
    MasteringConfig,
    NormalDspConfig,
    ReferenceClip,
    Segment,
    SynthesisStreamFrame,
    TransitionDspConfig,
    VoiceMode,
)

__version__ = "0.1.0"

__all__ = [
    "AppConfig",
    "AudioBuffer",
    "DspPreset",
    "FishSpeechConfig",
    "GlitchDspConfig",
    "MasteringConfig",
    "NormalDspConfig",
    "ReferenceClip",
    "Segment",
    "SynthesisStreamFrame",
    "TransitionDspConfig",
    "VoiceMode",
    "__version__",
]
