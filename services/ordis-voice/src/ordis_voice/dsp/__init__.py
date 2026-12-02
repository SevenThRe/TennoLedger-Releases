"""Cephalon dual-state streaming DSP engine, transition SFX, and mastering utilities."""

from __future__ import annotations

from ordis_voice.dsp.glitch import GlitchCephalonProcessor
from ordis_voice.dsp.normal import NormalCephalonProcessor
from ordis_voice.dsp.stateful import (
    AudioProcessor,
    StatefulBiquadChain,
    StatefulCombResonator,
    StatefulCompressor,
    StatefulPitchShifter,
    process_in_chunks,
)
from ordis_voice.dsp.stitcher import (
    apply_peak_limiter,
    crossfade_concat,
    decode_wav_bytes,
    encode_wav_bytes,
    match_rms,
    resample_audio,
    trim_silence,
)
from ordis_voice.dsp.transition import generate_transition_zap
from ordis_voice.models import AudioBuffer, DspPreset, VoiceMode

__all__ = [
    "AudioProcessor",
    "GlitchCephalonProcessor",
    "NormalCephalonProcessor",
    "StatefulBiquadChain",
    "StatefulCombResonator",
    "StatefulCompressor",
    "StatefulPitchShifter",
    "apply_peak_limiter",
    "crossfade_concat",
    "decode_wav_bytes",
    "encode_wav_bytes",
    "generate_transition_zap",
    "match_rms",
    "process_in_chunks",
    "process_segment_audio",
    "resample_audio",
    "trim_silence",
]


def process_segment_audio(
    buf: AudioBuffer,
    mode: VoiceMode,
    preset: DspPreset,
    *,
    intensity: float = 1.0,
    chunk_size: int = 1024,
    seed: int = 42,
) -> AudioBuffer:
    """Process a single segment buffer using the preset chain for `mode`."""
    processor: AudioProcessor
    if mode is VoiceMode.NORMAL:
        processor = NormalCephalonProcessor(buf.sample_rate, preset.normal)
    elif mode is VoiceMode.GLITCH:
        processor = GlitchCephalonProcessor(
            buf.sample_rate,
            preset.glitch,
            intensity=intensity,
            seed=seed,
        )
    else:
        raise ValueError(f"Unsupported VoiceMode: {mode!r}")

    processed = processor.process(buf.samples, chunk_size=chunk_size)
    return AudioBuffer(samples=processed, sample_rate=buf.sample_rate)
