"""Base protocol and error types for TTS backends."""

from __future__ import annotations

from typing import Protocol, runtime_checkable

from ..models import AudioBuffer, VoiceMode


class TTSError(RuntimeError):
    """Raised when a TTS backend cannot synthesize audio."""


@runtime_checkable
class TTSBackend(Protocol):
    """Protocol implemented by all text-to-speech backends."""

    name: str

    async def synthesize(
        self,
        text: str,
        mode: VoiceMode,
        *,
        sample_rate: int = 24000,
    ) -> AudioBuffer:
        """Synthesize a single text segment in the requested voice mode."""
        ...

    async def aclose(self) -> None:
        """Release any resources held by the backend."""
        ...
