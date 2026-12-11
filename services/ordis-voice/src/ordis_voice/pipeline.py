"""End-to-end Cephalon dual-state voice synthesis pipeline."""

from __future__ import annotations

import asyncio
from collections import OrderedDict
from collections.abc import AsyncIterator
from types import TracebackType
from typing import Self

from .dsp import (
    apply_peak_limiter,
    crossfade_concat,
    encode_wav_bytes,
    generate_transition_zap,
    match_rms,
    process_segment_audio,
    resample_audio,
    trim_silence,
)
from .models import (
    AppConfig,
    AudioBuffer,
    DspPreset,
    Segment,
    SynthesisStreamFrame,
    VoiceMode,
)
from .parser import MarkupParseError, parse_markup, split_segments_for_streaming
from .tts import TTSBackend, TTSError, create_backend

DEFAULT_MAX_CACHE_BYTES = 64 * 1024 * 1024


class VoicePipeline:
    """Orchestrates markup parsing, dual-state TTS, DSP, transition SFX, and mastering."""

    def __init__(
        self,
        config: AppConfig,
        backend: TTSBackend | None = None,
        *,
        cache_size: int = 64,
        max_cache_bytes: int = DEFAULT_MAX_CACHE_BYTES,
    ) -> None:
        self.config = config
        self._owns_backend = backend is None
        self.backend: TTSBackend = create_backend(config) if backend is None else backend
        self._closed = False
        self._backend_closed = False
        self._cache_size = max(0, int(cache_size))
        self._max_cache_bytes = max(0, int(max_cache_bytes))
        self._wav_cache: OrderedDict[tuple[str, str, bool], bytes] = OrderedDict()
        self._stream_cache: OrderedDict[
            tuple[str, str, bool, int], tuple[SynthesisStreamFrame, ...]
        ] = OrderedDict()
        self._lru_order: OrderedDict[tuple[str, tuple[object, ...]], int] = OrderedDict()
        self._cache_bytes = 0
        self._cache_hits = 0
        self._cache_misses = 0

    def _ensure_open(self) -> None:
        if self._closed:
            raise TTSError("VoicePipeline is closed")

    @staticmethod
    def _stream_frames_byte_size(frames: tuple[SynthesisStreamFrame, ...]) -> int:
        return sum(len(frame.wav_bytes) for frame in frames)

    def _remove_wav_entry(self, key: tuple[str, str, bool]) -> None:
        self._wav_cache.pop(key, None)
        removed_bytes = self._lru_order.pop(("wav", key), 0)
        self._cache_bytes = max(0, self._cache_bytes - removed_bytes)

    def _remove_stream_entry(self, key: tuple[str, str, bool, int]) -> None:
        self._stream_cache.pop(key, None)
        removed_bytes = self._lru_order.pop(("stream", key), 0)
        self._cache_bytes = max(0, self._cache_bytes - removed_bytes)

    def _evict_cache_to_limits(self) -> None:
        while len(self._wav_cache) > self._cache_size:
            oldest_key = next(iter(self._wav_cache))
            self._remove_wav_entry(oldest_key)
        while len(self._stream_cache) > self._cache_size:
            oldest_key = next(iter(self._stream_cache))
            self._remove_stream_entry(oldest_key)
        while self._cache_bytes > self._max_cache_bytes and self._lru_order:
            (kind, raw_key), _size = next(iter(self._lru_order.items()))
            if kind == "wav":
                self._remove_wav_entry(raw_key)  # type: ignore[arg-type]
            else:
                self._remove_stream_entry(raw_key)  # type: ignore[arg-type]

    def cache_stats(self) -> dict[str, int]:
        """Return current LRU synthesis cache statistics."""
        return {
            "capacity": self._cache_size,
            "max_bytes": self._max_cache_bytes,
            "bytes": self._cache_bytes,
            "wav_entries": len(self._wav_cache),
            "stream_entries": len(self._stream_cache),
            "hits": self._cache_hits,
            "misses": self._cache_misses,
        }

    def clear_cache(self) -> None:
        """Clear all cached synthesis audio entries."""
        self._wav_cache.clear()
        self._stream_cache.clear()
        self._lru_order.clear()
        self._cache_bytes = 0

    def _wav_cache_peek(self, key: tuple[str, str, bool]) -> bytes | None:
        if self._cache_size <= 0 or self._max_cache_bytes <= 0:
            return None
        cached = self._wav_cache.get(key)
        if cached is not None:
            self._wav_cache.move_to_end(key)
            if ("wav", key) in self._lru_order:
                self._lru_order.move_to_end(("wav", key))
            self._cache_hits += 1
            return cached
        return None

    def _wav_cache_get(self, key: tuple[str, str, bool]) -> bytes | None:
        if self._cache_size <= 0 or self._max_cache_bytes <= 0:
            return None
        cached = self._wav_cache_peek(key)
        if cached is not None:
            return cached
        self._cache_misses += 1
        return None

    def _wav_cache_put(self, key: tuple[str, str, bool], wav_bytes: bytes) -> None:
        if self._cache_size <= 0 or self._max_cache_bytes <= 0:
            return
        entry_bytes = len(wav_bytes)
        self._remove_wav_entry(key)
        if entry_bytes > self._max_cache_bytes:
            return
        self._wav_cache[key] = wav_bytes
        self._wav_cache.move_to_end(key)
        self._lru_order[("wav", key)] = entry_bytes
        self._lru_order.move_to_end(("wav", key))
        self._cache_bytes += entry_bytes
        self._evict_cache_to_limits()

    def _stream_cache_peek(
        self, key: tuple[str, str, bool, int]
    ) -> tuple[SynthesisStreamFrame, ...] | None:
        if self._cache_size <= 0 or self._max_cache_bytes <= 0:
            return None
        cached = self._stream_cache.get(key)
        if cached is not None:
            self._stream_cache.move_to_end(key)
            if ("stream", key) in self._lru_order:
                self._lru_order.move_to_end(("stream", key))
            self._cache_hits += 1
            return cached
        return None

    def _stream_cache_get(
        self, key: tuple[str, str, bool, int]
    ) -> tuple[SynthesisStreamFrame, ...] | None:
        if self._cache_size <= 0 or self._max_cache_bytes <= 0:
            return None
        cached = self._stream_cache_peek(key)
        if cached is not None:
            return cached
        self._cache_misses += 1
        return None

    def _stream_cache_put(
        self, key: tuple[str, str, bool, int], frames: tuple[SynthesisStreamFrame, ...]
    ) -> None:
        if self._cache_size <= 0 or self._max_cache_bytes <= 0:
            return
        entry_bytes = self._stream_frames_byte_size(frames)
        self._remove_stream_entry(key)
        if entry_bytes > self._max_cache_bytes:
            return
        self._stream_cache[key] = frames
        self._stream_cache.move_to_end(key)
        self._lru_order[("stream", key)] = entry_bytes
        self._lru_order.move_to_end(("stream", key))
        self._cache_bytes += entry_bytes
        self._evict_cache_to_limits()

    def get_cached_wav(
        self,
        text: str,
        *,
        preset_name: str | None = None,
        strict_markup: bool = False,
    ) -> bytes | None:
        """Return cached WAV bytes if present without triggering synthesis."""
        self._ensure_open()
        preset = self.config.get_preset(preset_name)
        return self._wav_cache_peek((text, preset.name, strict_markup))

    def get_cached_stream(
        self,
        text: str,
        *,
        preset_name: str | None = None,
        strict_markup: bool = False,
        max_chars: int = 80,
    ) -> tuple[SynthesisStreamFrame, ...] | None:
        """Return cached stream frames if present without triggering synthesis."""
        self._ensure_open()
        preset = self.config.get_preset(preset_name)
        return self._stream_cache_peek((text, preset.name, strict_markup, max_chars))

    async def __aenter__(self) -> Self:
        return self

    async def __aexit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        await self.aclose()

    async def aclose(self, *, close_backend: bool = False) -> None:
        """Mark the pipeline closed and close the backend if owned or explicitly requested."""
        self._closed = True
        if not self._backend_closed and (self._owns_backend or close_backend):
            self._backend_closed = True
            await self.backend.aclose()

    def _prepare_segments(
        self,
        text: str,
        *,
        preset_name: str | None = None,
        strict_markup: bool = False,
    ) -> tuple[DspPreset, list[Segment]]:
        preset = self.config.get_preset(preset_name)
        segments = parse_markup(text, strict=strict_markup)
        if not segments:
            raise MarkupParseError("No speakable text segments found in input")
        return preset, segments

    def prepare_stream_segments(
        self,
        text: str,
        *,
        preset_name: str | None = None,
        strict_markup: bool = False,
        max_chars: int = 80,
    ) -> tuple[DspPreset, list[Segment]]:
        """Validate preset, markup, and streaming chunk size before streaming begins."""
        preset, segments = self._prepare_segments(
            text,
            preset_name=preset_name,
            strict_markup=strict_markup,
        )
        chunks = split_segments_for_streaming(segments, max_chars=max_chars)
        if not chunks:
            raise MarkupParseError("No speakable text segments found in input")
        return preset, chunks

    def _process_segment_sync(
        self,
        raw: AudioBuffer,
        seg: Segment,
        preset: DspPreset,
    ) -> AudioBuffer:
        resampled = resample_audio(raw, self.config.sample_rate)
        processed = process_segment_audio(
            resampled,
            seg.mode,
            preset,
            intensity=seg.intensity,
            chunk_size=self.config.dsp_chunk_size,
            seed=self.config.dsp_seed + seg.index,
        )
        trimmed = trim_silence(
            processed,
            threshold_db=preset.mastering.trim_silence_db,
            pad_ms=preset.mastering.trim_pad_ms,
        )
        if trimmed.num_samples == 0 and processed.num_samples > 0:
            trimmed = processed
        return match_rms(trimmed, target_rms_db=preset.mastering.target_rms_db)

    def _master_buffers_sync(
        self,
        buffers: list[AudioBuffer],
        preset: DspPreset,
    ) -> AudioBuffer:
        stitched = crossfade_concat(buffers, crossfade_ms=preset.mastering.crossfade_ms)
        return apply_peak_limiter(stitched, ceiling_db=preset.mastering.limiter_ceiling_db)

    def _limit_and_encode_sync(
        self,
        buf: AudioBuffer,
        ceiling_db: float,
    ) -> tuple[AudioBuffer, bytes]:
        limited = apply_peak_limiter(buf, ceiling_db=ceiling_db)
        return limited, encode_wav_bytes(limited)

    async def _render_segment(self, seg: Segment, preset: DspPreset) -> AudioBuffer:
        raw = await self.backend.synthesize(
            seg.text,
            seg.mode,
            sample_rate=self.config.sample_rate,
        )
        return await asyncio.to_thread(self._process_segment_sync, raw, seg, preset)

    async def synthesize(
        self,
        text: str,
        *,
        preset_name: str | None = None,
        strict_markup: bool = False,
    ) -> AudioBuffer:
        """Synthesize full markup text into a mastered AudioBuffer."""
        self._ensure_open()
        preset, segments = self._prepare_segments(
            text,
            preset_name=preset_name,
            strict_markup=strict_markup,
        )

        buffers: list[AudioBuffer] = []
        prev_mode: VoiceMode | None = None

        for seg in segments:
            if prev_mode is not None and prev_mode != seg.mode and preset.transition.enabled:
                zap = await asyncio.to_thread(
                    generate_transition_zap,
                    self.config.sample_rate,
                    preset.transition,
                    seed=self.config.dsp_seed + 1000 + seg.index,
                )
                if zap.num_samples > 0:
                    buffers.append(zap)

            buffers.append(await self._render_segment(seg, preset))
            prev_mode = seg.mode

        return await asyncio.to_thread(self._master_buffers_sync, buffers, preset)

    async def synthesize_wav_with_cache_status(
        self,
        text: str,
        *,
        preset_name: str | None = None,
        strict_markup: bool = False,
    ) -> tuple[bytes, bool]:
        """Synthesize markup text and return `(wav_bytes, cache_hit)`."""
        self._ensure_open()
        preset = self.config.get_preset(preset_name)
        cache_key = (text, preset.name, strict_markup)
        cached = self._wav_cache_get(cache_key)
        if cached is not None:
            return cached, True
        buf = await self.synthesize(
            text,
            preset_name=preset.name,
            strict_markup=strict_markup,
        )
        wav_bytes = await asyncio.to_thread(encode_wav_bytes, buf)
        self._wav_cache_put(cache_key, wav_bytes)
        return wav_bytes, False

    async def synthesize_wav(
        self,
        text: str,
        *,
        preset_name: str | None = None,
        strict_markup: bool = False,
    ) -> bytes:
        """Synthesize markup text and encode the result as 16-bit PCM WAV bytes."""
        wav_bytes, _hit = await self.synthesize_wav_with_cache_status(
            text,
            preset_name=preset_name,
            strict_markup=strict_markup,
        )
        return wav_bytes

    async def synthesize_stream(
        self,
        text: str,
        *,
        preset_name: str | None = None,
        strict_markup: bool = False,
        max_chars: int = 80,
        segment_semaphore: asyncio.Semaphore | None = None,
    ) -> AsyncIterator[SynthesisStreamFrame]:
        """Yield ready-to-play WAV frames for streaming synthesis."""
        self._ensure_open()
        preset, chunks = self.prepare_stream_segments(
            text,
            preset_name=preset_name,
            strict_markup=strict_markup,
            max_chars=max_chars,
        )

        cache_key = (text, preset.name, strict_markup, max_chars)
        cached_frames = self._stream_cache_get(cache_key)
        if cached_frames is not None:
            for frame in cached_frames:
                yield frame
            return

        produced: list[SynthesisStreamFrame] = []
        frame_index = 0
        prev_mode: VoiceMode | None = None

        for seg in chunks:
            zap_frame: SynthesisStreamFrame | None = None
            if segment_semaphore is not None:
                await segment_semaphore.acquire()
            try:
                if prev_mode is not None and prev_mode != seg.mode and preset.transition.enabled:
                    zap = await asyncio.to_thread(
                        generate_transition_zap,
                        self.config.sample_rate,
                        preset.transition,
                        seed=self.config.dsp_seed + 1000 + seg.index,
                    )
                    if zap.num_samples > 0:
                        limited_zap, zap_wav = await asyncio.to_thread(
                            self._limit_and_encode_sync,
                            zap,
                            preset.mastering.limiter_ceiling_db,
                        )
                        zap_frame = SynthesisStreamFrame(
                            index=frame_index,
                            mode=seg.mode,
                            text="",
                            sample_rate=limited_zap.sample_rate,
                            duration_sec=limited_zap.duration_sec,
                            wav_bytes=zap_wav,
                            is_transition=True,
                        )
                        produced.append(zap_frame)
                        frame_index += 1

                leveled = await self._render_segment(seg, preset)
                limited, seg_wav = await asyncio.to_thread(
                    self._limit_and_encode_sync,
                    leveled,
                    preset.mastering.limiter_ceiling_db,
                )
                seg_frame = SynthesisStreamFrame(
                    index=frame_index,
                    mode=seg.mode,
                    text=seg.text,
                    sample_rate=limited.sample_rate,
                    duration_sec=limited.duration_sec,
                    wav_bytes=seg_wav,
                    is_transition=False,
                )
                produced.append(seg_frame)
                frame_index += 1
            finally:
                if segment_semaphore is not None:
                    segment_semaphore.release()

            if zap_frame is not None:
                yield zap_frame
            yield seg_frame
            prev_mode = seg.mode

        if produced:
            self._stream_cache_put(cache_key, tuple(produced))
