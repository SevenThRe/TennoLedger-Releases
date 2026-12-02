"""Fish Speech HTTP API backend for dual-state voice synthesis."""

from __future__ import annotations

import asyncio
import base64
import io
from typing import Any

import httpx
import numpy as np
import soundfile as sf

from ..models import AudioBuffer, FishSpeechConfig, ReferenceClip, VoiceMode
from .base import TTSError


def _encode_reference_clips(
    clips: tuple[ReferenceClip, ...],
    mode: VoiceMode,
) -> list[dict[str, str]]:
    if not clips:
        raise TTSError(
            f"Fish Speech backend requires a reference_id or at least one local "
            f"reference clip for mode '{mode.value}'"
        )

    encoded: list[dict[str, str]] = []
    for clip in clips:
        path = clip.audio_path
        if not path.is_file():
            raise TTSError(
                f"Reference audio file for mode '{mode.value}' does not exist: {path}"
            )
        try:
            raw_bytes = path.read_bytes()
        except OSError as exc:
            raise TTSError(
                f"Failed to read reference audio file for mode '{mode.value}': {path}"
            ) from exc
        if not raw_bytes:
            raise TTSError(
                f"Reference audio file for mode '{mode.value}' is empty: {path}"
            )
        encoded.append(
            {
                "audio": base64.b64encode(raw_bytes).decode("ascii"),
                "text": clip.text,
            }
        )
    return encoded


def _decode_wav_response(content: bytes) -> AudioBuffer:
    if not content:
        raise TTSError("Fish Speech API returned an empty audio payload")
    try:
        samples, sample_rate = sf.read(io.BytesIO(content), dtype="float32")
    except (sf.LibsndfileError, RuntimeError, ValueError) as exc:
        raise TTSError(f"Fish Speech API returned corrupt WAV audio: {exc}") from exc

    arr = np.asarray(samples, dtype=np.float32)
    if arr.size == 0 or sample_rate <= 0:
        raise TTSError("Fish Speech API returned empty or invalid WAV audio")
    if not np.all(np.isfinite(arr)):
        raise TTSError("Fish Speech API returned audio containing NaN or Inf values")

    return AudioBuffer(samples=arr, sample_rate=int(sample_rate))


class FishSpeechBackend:
    """Async HTTP client backend targeting the Fish Speech `/v1/tts` API."""

    name = "fish_speech"

    def __init__(
        self,
        config: FishSpeechConfig,
        *,
        client: httpx.AsyncClient | None = None,
        max_retries: int = 2,
        retry_backoff_sec: float = 0.2,
    ) -> None:
        if max_retries < 0:
            raise ValueError(f"max_retries must be non-negative, got {max_retries}")
        if retry_backoff_sec < 0.0:
            raise ValueError(f"retry_backoff_sec must be non-negative, got {retry_backoff_sec}")
        self._config = config
        self._client = client
        self._owns_client = client is None
        self._max_retries = max_retries
        self._retry_backoff_sec = retry_backoff_sec

    def _get_client(self) -> httpx.AsyncClient:
        if self._client is None:
            self._client = httpx.AsyncClient(timeout=self._config.timeout_sec)
        return self._client

    def _build_payload(self, text: str, mode: VoiceMode) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "text": text,
            "format": "wav",
            "streaming": False,
            "normalize": True,
            "temperature": self._config.temperature,
            "top_p": self._config.top_p,
            "repetition_penalty": self._config.repetition_penalty,
            "use_memory_cache": self._config.use_memory_cache,
        }
        if mode is VoiceMode.NORMAL:
            ref_id = self._config.normal_ref_id.strip()
            clips = self._config.normal_references
        elif mode is VoiceMode.GLITCH:
            ref_id = self._config.glitch_ref_id.strip()
            clips = self._config.glitch_references
        else:
            raise TTSError(f"Unsupported voice mode: {mode!r}")

        if ref_id:
            payload["reference_id"] = ref_id
        else:
            payload["references"] = _encode_reference_clips(clips, mode)
        return payload

    def _build_headers(self) -> dict[str, str]:
        headers: dict[str, str] = {}
        api_key = self._config.api_key.strip()
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        return headers

    async def synthesize(
        self,
        text: str,
        mode: VoiceMode,
        *,
        sample_rate: int = 24000,
    ) -> AudioBuffer:
        cleaned = text.strip()
        if not cleaned:
            raise TTSError("Cannot synthesize empty or whitespace-only text")
        if sample_rate <= 0:
            raise TTSError(f"sample_rate must be positive, got {sample_rate}")
        api_url = self._config.api_url.strip()
        if not api_url:
            raise TTSError("Fish Speech api_url must not be empty")

        payload = self._build_payload(cleaned, mode)
        headers = self._build_headers()
        client = self._get_client()

        attempts = self._max_retries + 1
        last_error: Exception | None = None
        response: httpx.Response | None = None

        for attempt in range(attempts):
            try:
                response = await client.post(api_url, json=payload, headers=headers)
            except httpx.TransportError as exc:
                last_error = exc
                if attempt < self._max_retries:
                    delay = self._retry_backoff_sec * (2**attempt)
                    if delay > 0.0:
                        await asyncio.sleep(delay)
                    continue
                raise TTSError(
                    f"Fish Speech request failed after {attempts} attempt(s): {exc}"
                ) from exc

            if 500 <= response.status_code < 600:
                if attempt < self._max_retries:
                    delay = self._retry_backoff_sec * (2**attempt)
                    if delay > 0.0:
                        await asyncio.sleep(delay)
                    continue
                snippet = response.text[:200].strip()
                raise TTSError(
                    f"Fish Speech API returned HTTP {response.status_code} "
                    f"after {attempts} attempt(s): {snippet}"
                )

            if response.status_code < 200 or response.status_code >= 300:
                snippet = response.text[:200].strip()
                raise TTSError(
                    f"Fish Speech API returned HTTP {response.status_code}: {snippet}"
                )

            return _decode_wav_response(response.content)

        raise TTSError("Fish Speech request failed without a response") from last_error

    async def aclose(self) -> None:
        if self._owns_client and self._client is not None:
            await self._client.aclose()
            self._client = None
