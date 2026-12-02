"""TTS backend implementations and factory."""

from __future__ import annotations

from ..models import AppConfig
from .base import TTSBackend, TTSError
from .fish_speech import FishSpeechBackend
from .mock import MockTTSBackend


def create_backend(config: AppConfig) -> TTSBackend:
    """Instantiate the configured TTS backend."""
    if config.backend == "mock":
        return MockTTSBackend(seed=config.dsp_seed)
    if config.backend == "fish_speech":
        return FishSpeechBackend(config.fish_speech)
    raise TTSError(f"Unsupported TTS backend: {config.backend!r}")


__all__ = [
    "FishSpeechBackend",
    "MockTTSBackend",
    "TTSBackend",
    "TTSError",
    "create_backend",
]
