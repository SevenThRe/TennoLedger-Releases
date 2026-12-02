"""End-to-end Cephalon dual-state voice synthesis pipeline."""

from __future__ import annotations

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
from .tts import TTSBackend, create_backend


class VoicePipeline:
    """Orchestrates markup parsing, dual-state TTS, DSP, transition SFX, and mastering."""

    def __init__(self, config: AppConfig, backend: TTSBackend | None = None) -> None:
        self.config = config
        self._owns_backend = backend is None
        self.backend: TTSBackend = create_backend(config) if backend is None else backend
        self._closed = False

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
        """Close the underlying TTS backend if owned or explicitly requested."""
        if self._closed:
            return
        if self._owns_backend or close_backend:
            await self.backend.aclose()
            self._closed = True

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

    async def _render_segment(self, seg: Segment, preset: DspPreset) -> AudioBuffer:
        raw = await self.backend.synthesize(
            seg.text,
            seg.mode,
            sample_rate=self.config.sample_rate,
        )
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

    async def synthesize(
        self,
        text: str,
        *,
        preset_name: str | None = None,
        strict_markup: bool = False,
    ) -> AudioBuffer:
        """Synthesize full markup text into a mastered AudioBuffer."""
        preset, segments = self._prepare_segments(
            text,
            preset_name=preset_name,
            strict_markup=strict_markup,
        )

        buffers: list[AudioBuffer] = []
        prev_mode: VoiceMode | None = None

        for seg in segments:
            if prev_mode is not None and prev_mode != seg.mode and preset.transition.enabled:
                zap = generate_transition_zap(
                    self.config.sample_rate,
                    preset.transition,
                    seed=self.config.dsp_seed + 1000 + seg.index,
                )
                if zap.num_samples > 0:
                    buffers.append(zap)

            buffers.append(await self._render_segment(seg, preset))
            prev_mode = seg.mode

        stitched = crossfade_concat(buffers, crossfade_ms=preset.mastering.crossfade_ms)
        return apply_peak_limiter(stitched, ceiling_db=preset.mastering.limiter_ceiling_db)

    async def synthesize_wav(
        self,
        text: str,
        *,
        preset_name: str | None = None,
        strict_markup: bool = False,
    ) -> bytes:
        """Synthesize markup text and encode the result as 16-bit PCM WAV bytes."""
        buf = await self.synthesize(
            text,
            preset_name=preset_name,
            strict_markup=strict_markup,
        )
        return encode_wav_bytes(buf)

    async def synthesize_stream(
        self,
        text: str,
        *,
        preset_name: str | None = None,
        strict_markup: bool = False,
        max_chars: int = 80,
    ) -> AsyncIterator[SynthesisStreamFrame]:
        """Yield ready-to-play WAV frames for streaming synthesis."""
        preset, chunks = self.prepare_stream_segments(
            text,
            preset_name=preset_name,
            strict_markup=strict_markup,
            max_chars=max_chars,
        )

        frame_index = 0
        prev_mode: VoiceMode | None = None

        for seg in chunks:
            if prev_mode is not None and prev_mode != seg.mode and preset.transition.enabled:
                zap = generate_transition_zap(
                    self.config.sample_rate,
                    preset.transition,
                    seed=self.config.dsp_seed + 1000 + seg.index,
                )
                if zap.num_samples > 0:
                    limited_zap = apply_peak_limiter(
                        zap,
                        ceiling_db=preset.mastering.limiter_ceiling_db,
                    )
                    yield SynthesisStreamFrame(
                        index=frame_index,
                        mode=seg.mode,
                        text="",
                        sample_rate=limited_zap.sample_rate,
                        duration_sec=limited_zap.duration_sec,
                        wav_bytes=encode_wav_bytes(limited_zap),
                        is_transition=True,
                    )
                    frame_index += 1

            leveled = await self._render_segment(seg, preset)
            limited = apply_peak_limiter(
                leveled,
                ceiling_db=preset.mastering.limiter_ceiling_db,
            )
            yield SynthesisStreamFrame(
                index=frame_index,
                mode=seg.mode,
                text=seg.text,
                sample_rate=limited.sample_rate,
                duration_sec=limited.duration_sec,
                wav_bytes=encode_wav_bytes(limited),
                is_transition=False,
            )
            frame_index += 1
            prev_mode = seg.mode
