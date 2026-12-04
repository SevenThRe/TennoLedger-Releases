"""End-to-end tests for VoicePipeline across mock and HTTP-mocked Fish Speech backends."""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path

import httpx
import numpy as np
import pytest

from ordis_voice.config import load_config
from ordis_voice.dsp import decode_wav_bytes, encode_wav_bytes
from ordis_voice.models import AppConfig, AudioBuffer, FishSpeechConfig, VoiceMode
from ordis_voice.parser import MarkupParseError
from ordis_voice.pipeline import VoicePipeline
from ordis_voice.tts import FishSpeechBackend, MockTTSBackend, TTSError

SERVICE_ROOT = Path(__file__).resolve().parents[1]


def _make_config(**overrides: object) -> AppConfig:
    base = load_config(project_root=SERVICE_ROOT, environ={})
    return replace(base, **overrides)


class _TrackingBackend:
    name = "tracking"

    def __init__(self, sample_rate: int = 16000) -> None:
        self.sample_rate = sample_rate
        self.calls: list[tuple[str, VoiceMode, int]] = []
        self.closed = False

    async def synthesize(
        self,
        text: str,
        mode: VoiceMode,
        *,
        sample_rate: int = 24000,
    ) -> AudioBuffer:
        self.calls.append((text, mode, sample_rate))
        n = int(self.sample_rate * 0.25)
        t = np.arange(n, dtype=np.float32) / float(self.sample_rate)
        freq = 220.0 if mode is VoiceMode.NORMAL else 120.0
        wave = (0.4 * np.sin(2.0 * np.pi * freq * t)).astype(np.float32)
        return AudioBuffer(samples=wave, sample_rate=self.sample_rate)

    async def aclose(self) -> None:
        self.closed = True


@pytest.mark.asyncio
async def test_pipeline_synthesizes_bilingual_dual_state_wav_deterministically() -> None:
    cfg = _make_config(backend="mock", preset_name="raw_sculpt", sample_rate=24000, dsp_seed=77)
    text = 'Operator, 系统一切正常。<glitch intensity="1.5">撕碎他们！Destroy!</glitch>请忽略杂音。'

    async with VoicePipeline(cfg) as pipeline:
        buf = await pipeline.synthesize(text)
        wav_first = await pipeline.synthesize_wav(text)
        wav_second = await pipeline.synthesize_wav(text)

    assert buf.sample_rate == 24000
    assert buf.num_samples > 0
    assert np.all(np.isfinite(buf.samples))

    ceiling = 10.0 ** (cfg.get_preset("raw_sculpt").mastering.limiter_ceiling_db / 20.0)
    assert float(np.max(np.abs(buf.samples))) <= ceiling + 1e-5

    assert wav_first == wav_second
    assert wav_first[:4] == b"RIFF"
    decoded = decode_wav_bytes(wav_first)
    assert decoded.sample_rate == 24000
    assert decoded.num_samples == buf.num_samples


@pytest.mark.asyncio
async def test_pipeline_stream_emits_transitions_and_splits_long_text() -> None:
    cfg = _make_config(backend="mock", preset_name="cloned_enhance", sample_rate=24000)
    text = (
        "指挥官，系统已完成扫描。状态稳定，没有任何异常。"
        "<glitch>立刻净化全部入侵者！</glitch>"
        "Ordis is fine."
    )

    async with VoicePipeline(cfg) as pipeline:
        frames = [
            frame
            async for frame in pipeline.synthesize_stream(
                text,
                preset_name="cloned_enhance",
                max_chars=18,
            )
        ]

    assert [f.index for f in frames] == list(range(len(frames)))
    transitions = [f for f in frames if f.is_transition]
    spoken = [f for f in frames if not f.is_transition]

    # Mode switches normal -> glitch -> normal produce exactly two transition frames.
    assert len(transitions) == 2
    assert all(f.text == "" for f in transitions)
    assert [f.mode for f in transitions] == [VoiceMode.GLITCH, VoiceMode.NORMAL]

    # First normal sentence is split into multiple chunks <= 18 chars.
    normal_leading = [f for f in spoken if f.index < transitions[0].index]
    assert len(normal_leading) >= 2
    assert all(len(f.text) <= 18 for f in normal_leading)

    ceiling = 10.0 ** (cfg.get_preset("cloned_enhance").mastering.limiter_ceiling_db / 20.0)
    for frame in frames:
        assert frame.sample_rate == 24000
        assert frame.duration_sec > 0.0
        decoded = decode_wav_bytes(frame.wav_bytes)
        assert decoded.sample_rate == 24000
        assert decoded.num_samples > 0
        assert float(np.max(np.abs(decoded.samples))) <= ceiling + 1e-3


@pytest.mark.asyncio
async def test_pipeline_bypass_preset_skips_transition_frames() -> None:
    cfg = _make_config(backend="mock", preset_name="bypass", sample_rate=24000)
    text = "正常状态。<glitch>故障状态！</glitch>恢复正常。"

    async with VoicePipeline(cfg) as pipeline:
        frames = [frame async for frame in pipeline.synthesize_stream(text, preset_name="bypass")]

    assert len(frames) == 3
    assert all(not f.is_transition for f in frames)
    assert [f.mode for f in frames] == [VoiceMode.NORMAL, VoiceMode.GLITCH, VoiceMode.NORMAL]


@pytest.mark.asyncio
async def test_pipeline_resamples_backend_output_and_respects_backend_ownership() -> None:
    cfg = _make_config(backend="mock", preset_name="cloned_enhance", sample_rate=24000)
    injected = _TrackingBackend(sample_rate=16000)

    async with VoicePipeline(cfg, backend=injected) as pipeline:
        buf = await pipeline.synthesize("Hello <glitch>world</glitch>")
        frames = [f async for f in pipeline.synthesize_stream("Hello <glitch>world</glitch>")]

    assert buf.sample_rate == 24000
    assert all(f.sample_rate == 24000 for f in frames)
    assert len(injected.calls) == 4
    # Injected backend must not be closed automatically on exit.
    assert injected.closed is False

    await pipeline.aclose(close_backend=True)
    assert injected.closed is True


@pytest.mark.asyncio
async def test_pipeline_validation_errors() -> None:
    cfg = _make_config(backend="mock")

    async with VoicePipeline(cfg) as pipeline:
        with pytest.raises(MarkupParseError):
            await pipeline.synthesize("   <glitch>   </glitch>  ")

        with pytest.raises(MarkupParseError):
            await pipeline.synthesize("Hello <glitch>unclosed", strict_markup=True)

        with pytest.raises(KeyError):
            await pipeline.synthesize("Hello", preset_name="nonexistent_preset")

        with pytest.raises(ValueError):
            async for _ in pipeline.synthesize_stream("Hello", max_chars=0):
                pass


@pytest.mark.asyncio
async def test_pipeline_integrates_with_fish_speech_backend_over_mock_transport() -> None:
    recorded_ref_ids: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        import json

        payload = json.loads(request.content.decode("utf-8"))
        recorded_ref_ids.append(payload["reference_id"])
        sr = 22050
        n = int(sr * 0.2)
        t = np.arange(n, dtype=np.float32) / float(sr)
        freq = 210.0 if payload["reference_id"] == "ordis-normal" else 130.0
        wav = encode_wav_bytes(AudioBuffer(0.5 * np.sin(2.0 * np.pi * freq * t), sr))
        return httpx.Response(200, content=wav, headers={"content-type": "audio/wav"})

    fish_cfg = FishSpeechConfig(
        api_url="http://127.0.0.1:8080/v1/tts",
        normal_ref_id="ordis-normal",
        glitch_ref_id="ordis-glitch",
    )
    cfg = _make_config(
        backend="fish_speech",
        preset_name="cloned_enhance",
        sample_rate=24000,
        fish_speech=fish_cfg,
    )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        backend = FishSpeechBackend(fish_cfg, client=client, max_retries=0)
        async with VoicePipeline(cfg, backend=backend) as pipeline:
            wav = await pipeline.synthesize_wav("指挥官，准备好了吗？<glitch>消灭他们！</glitch>")

    assert recorded_ref_ids == ["ordis-normal", "ordis-glitch"]
    decoded = decode_wav_bytes(wav)
    assert decoded.sample_rate == 24000
    assert decoded.duration_sec > 0.3


@pytest.mark.asyncio
async def test_pipeline_propagates_tts_error() -> None:
    class _FailingBackend(MockTTSBackend):
        async def synthesize(
            self,
            text: str,
            mode: VoiceMode,
            *,
            sample_rate: int = 24000,
        ) -> AudioBuffer:
            raise TTSError("upstream unavailable")

    cfg = _make_config(backend="mock")
    async with VoicePipeline(cfg, backend=_FailingBackend()) as pipeline:
        with pytest.raises(TTSError):
            await pipeline.synthesize("hello")


@pytest.mark.asyncio
async def test_pipeline_lru_cache_avoids_redundant_backend_calls_and_evicts_oldest() -> None:
    cfg = _make_config(backend="mock", preset_name="cloned_enhance", sample_rate=24000)
    injected = _TrackingBackend(sample_rate=16000)

    async with VoicePipeline(cfg, backend=injected, cache_size=2) as pipeline:
        wav_a1 = await pipeline.synthesize_wav("Line A")
        wav_a2 = await pipeline.synthesize_wav("Line A")
        assert wav_a1 == wav_a2
        assert len(injected.calls) == 1

        await pipeline.synthesize_wav("Line B")
        assert len(injected.calls) == 2

        # Touch Line A so Line B becomes least-recently-used.
        await pipeline.synthesize_wav("Line A")
        assert len(injected.calls) == 2

        # Adding Line C evicts Line B, keeping Line A cached.
        await pipeline.synthesize_wav("Line C")
        assert len(injected.calls) == 3

        await pipeline.synthesize_wav("Line A")
        assert len(injected.calls) == 3

        await pipeline.synthesize_wav("Line B")
        assert len(injected.calls) == 4

        stats = pipeline.cache_stats()
        assert stats["capacity"] == 2
        assert stats["wav_entries"] == 2
        assert stats["hits"] == 3
        assert stats["misses"] == 4

        # Streaming synthesis also caches repeated identical requests.
        s1 = [f async for f in pipeline.synthesize_stream("Stream line")]
        calls_after_s1 = len(injected.calls)
        s2 = [f async for f in pipeline.synthesize_stream("Stream line")]
        assert len(injected.calls) == calls_after_s1
        assert len(s1) == len(s2)
