"""Behavior tests for TTS backends and backend factory."""

from __future__ import annotations

import base64
import io
import json
from pathlib import Path
from typing import cast

import httpx
import numpy as np
import pytest
import soundfile as sf

from ordis_voice.models import AppConfig, FishSpeechConfig, ReferenceClip, VoiceMode
from ordis_voice.tts import (
    FishSpeechBackend,
    MockTTSBackend,
    TTSBackend,
    TTSError,
    create_backend,
)


def _make_wav_bytes(
    *,
    sample_rate: int = 24000,
    duration_sec: float = 0.25,
    freq_hz: float = 440.0,
    stereo: bool = False,
) -> bytes:
    num_samples = round(sample_rate * duration_sec)
    t = np.arange(num_samples, dtype=np.float32) / float(sample_rate)
    mono = (0.4 * np.sin(2.0 * np.pi * freq_hz * t)).astype(np.float32)
    data = np.column_stack([mono, 0.5 * mono]) if stereo else mono
    buf = io.BytesIO()
    sf.write(buf, data, sample_rate, format="WAV", subtype="PCM_16")
    return buf.getvalue()


def _spectral_centroid_hz(samples: np.ndarray, sample_rate: int) -> float:
    spectrum = np.abs(np.fft.rfft(samples))
    freqs = np.fft.rfftfreq(samples.shape[0], d=1.0 / sample_rate)
    total = float(np.sum(spectrum))
    assert total > 0.0
    return float(np.sum(freqs * spectrum) / total)


def _low_band_energy_ratio(samples: np.ndarray, sample_rate: int, cutoff_hz: float = 300.0) -> float:
    power = np.abs(np.fft.rfft(samples)) ** 2
    freqs = np.fft.rfftfreq(samples.shape[0], d=1.0 / sample_rate)
    total = float(np.sum(power))
    assert total > 0.0
    return float(np.sum(power[freqs <= cutoff_hz]) / total)


def test_protocol_conformance_and_factory() -> None:
    mock_backend = create_backend(AppConfig(backend="mock", dsp_seed=99))
    assert isinstance(mock_backend, MockTTSBackend)
    assert isinstance(mock_backend, TTSBackend)
    assert mock_backend.name == "mock"

    fish_backend = create_backend(AppConfig(backend="fish_speech"))
    assert isinstance(fish_backend, FishSpeechBackend)
    assert isinstance(fish_backend, TTSBackend)
    assert fish_backend.name == "fish_speech"

    bad_config = AppConfig(backend=cast(str, "unknown_engine"))  # type: ignore[arg-type]
    with pytest.raises(TTSError):
        create_backend(bad_config)


async def test_mock_backend_determinism_and_seed_sensitivity() -> None:
    backend_a = MockTTSBackend(seed=42)
    backend_b = MockTTSBackend(seed=42)
    backend_c = MockTTSBackend(seed=7)

    text = "指挥官，Ordis 检测到新的交易行情。"
    buf_a1 = await backend_a.synthesize(text, VoiceMode.NORMAL, sample_rate=24000)
    buf_a2 = await backend_a.synthesize(text, VoiceMode.NORMAL, sample_rate=24000)
    buf_b = await backend_b.synthesize(text, VoiceMode.NORMAL, sample_rate=24000)
    buf_c = await backend_c.synthesize(text, VoiceMode.NORMAL, sample_rate=24000)

    assert np.array_equal(buf_a1.samples, buf_a2.samples)
    assert np.array_equal(buf_a1.samples, buf_b.samples)
    assert not np.array_equal(buf_a1.samples, buf_c.samples)
    await backend_a.aclose()


async def test_mock_backend_duration_scaling_zh_en_and_clamping() -> None:
    backend = MockTTSBackend(seed=42)

    tiny = await backend.synthesize("Hi", VoiceMode.NORMAL)
    assert pytest.approx(tiny.duration_sec, abs=0.01) == 0.35

    mixed_short = await backend.synthesize("指挥官 hello", VoiceMode.NORMAL)
    # 3 CJK * 0.16 + 1 Latin * 0.22 = 0.70s
    assert pytest.approx(mixed_short.duration_sec, abs=0.02) == 0.70

    mixed_long = await backend.synthesize(
        "指挥官，轨道飞行器系统运行正常，Warframe market sync complete.",
        VoiceMode.NORMAL,
    )
    assert mixed_long.duration_sec > mixed_short.duration_sec
    assert 2.0 < mixed_long.duration_sec < 4.5

    huge = await backend.synthesize("指挥官系统警报 " * 80, VoiceMode.GLITCH)
    assert pytest.approx(huge.duration_sec, abs=0.01) == 8.0


async def test_mock_backend_spectral_separation_bounds_and_modulation() -> None:
    backend = MockTTSBackend(seed=42)
    text = "Operator, sensors indicate everything is nominal today. 指挥官一切正常。"

    normal = await backend.synthesize(text, VoiceMode.NORMAL, sample_rate=24000)
    glitch = await backend.synthesize(text, VoiceMode.GLITCH, sample_rate=24000)

    for buf in (normal, glitch):
        assert buf.sample_rate == 24000
        assert buf.samples.dtype == np.float32
        assert np.all(np.isfinite(buf.samples))
        peak = float(np.max(np.abs(buf.samples)))
        assert 0.1 < peak <= 0.85

        # Syllable-modulated speech cadence must have non-trivial frame RMS dynamics
        frame_len = 480
        usable = (buf.num_samples // frame_len) * frame_len
        frames = buf.samples[:usable].reshape(-1, frame_len)
        frame_rms = np.sqrt(np.mean(frames**2, axis=1))
        assert float(np.std(frame_rms)) > 0.05

    normal_centroid = _spectral_centroid_hz(normal.samples, normal.sample_rate)
    glitch_centroid = _spectral_centroid_hz(glitch.samples, glitch.sample_rate)
    assert normal_centroid > glitch_centroid + 350.0

    normal_low = _low_band_energy_ratio(normal.samples, normal.sample_rate)
    glitch_low = _low_band_energy_ratio(glitch.samples, glitch.sample_rate)
    assert glitch_low > normal_low + 0.15


@pytest.mark.parametrize("bad_text", ["", "   ", "\t\n"])
async def test_mock_backend_rejects_empty_text(bad_text: str) -> None:
    backend = MockTTSBackend()
    with pytest.raises(TTSError):
        await backend.synthesize(bad_text, VoiceMode.NORMAL)


async def test_mock_backend_rejects_non_positive_sample_rate() -> None:
    backend = MockTTSBackend()
    with pytest.raises(TTSError):
        await backend.synthesize("Operator", VoiceMode.NORMAL, sample_rate=0)


async def test_fish_speech_local_references_normal_glitch_and_multiref_zh_en(
    tmp_path: Path,
) -> None:
    normal_zh_path = tmp_path / "normal_zh.wav"
    normal_en_path = tmp_path / "normal_en.wav"
    glitch_path = tmp_path / "glitch.wav"

    normal_zh_bytes = _make_wav_bytes(freq_hz=300.0)
    normal_en_bytes = _make_wav_bytes(freq_hz=360.0)
    glitch_bytes = _make_wav_bytes(freq_hz=150.0)
    normal_zh_path.write_bytes(normal_zh_bytes)
    normal_en_path.write_bytes(normal_en_bytes)
    glitch_path.write_bytes(glitch_bytes)

    returned_wav = _make_wav_bytes(sample_rate=44100, duration_sec=0.2, freq_hz=520.0, stereo=True)
    captured: list[tuple[httpx.Request, dict[str, object]]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        captured.append((request, body))
        return httpx.Response(200, content=returned_wav, headers={"content-type": "audio/wav"})

    config = FishSpeechConfig(
        api_url="http://fish.local/v1/tts",
        api_key="secret-token-123",
        normal_references=(
            ReferenceClip(audio_path=normal_zh_path, text="指挥官，系统一切正常。"),
            ReferenceClip(audio_path=normal_en_path, text="Operator, all systems nominal."),
        ),
        glitch_references=(
            ReferenceClip(audio_path=glitch_path, text="消灭所有敌人"),
        ),
    )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        backend = FishSpeechBackend(config, client=client, retry_backoff_sec=0.0)

        normal_buf = await backend.synthesize("指挥官，Hello!", VoiceMode.NORMAL)
        glitch_buf = await backend.synthesize("警告！", VoiceMode.GLITCH)

        # Injected client must NOT be closed by backend.aclose()
        await backend.aclose()
        assert not client.is_closed

    assert normal_buf.sample_rate == 44100
    assert normal_buf.samples.ndim == 1
    assert normal_buf.samples.dtype == np.float32
    assert normal_buf.num_samples == round(44100 * 0.2)
    assert glitch_buf.sample_rate == 44100

    assert len(captured) == 2

    req_norm, body_norm = captured[0]
    assert str(req_norm.url) == "http://fish.local/v1/tts"
    assert req_norm.headers["authorization"] == "Bearer secret-token-123"
    assert body_norm == {
        "text": "指挥官，Hello!",
        "format": "wav",
        "streaming": False,
        "normalize": True,
        "temperature": 0.45,
        "top_p": 0.6,
        "repetition_penalty": 1.15,
        "use_memory_cache": "on",
        "references": [
            {
                "audio": base64.b64encode(normal_zh_bytes).decode("ascii"),
                "text": "指挥官，系统一切正常。",
            },
            {
                "audio": base64.b64encode(normal_en_bytes).decode("ascii"),
                "text": "Operator, all systems nominal.",
            },
        ],
    }

    _, body_glitch = captured[1]
    assert body_glitch["text"] == "警告！"
    assert "reference_id" not in body_glitch
    assert body_glitch["references"] == [
        {
            "audio": base64.b64encode(glitch_bytes).decode("ascii"),
            "text": "消灭所有敌人",
        }
    ]


async def test_fish_speech_reference_id_mode_and_no_auth_header() -> None:
    returned_wav = _make_wav_bytes(sample_rate=24000, duration_sec=0.15)
    seen_headers: list[httpx.Headers] = []
    seen_bodies: list[dict[str, object]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_headers.append(request.headers)
        seen_bodies.append(json.loads(request.content.decode("utf-8")))
        return httpx.Response(200, content=returned_wav)

    config = FishSpeechConfig(
        api_url="http://127.0.0.1:8080/v1/tts",
        api_key="",
        normal_ref_id="cephalon-normal-v1",
        glitch_ref_id="cephalon-glitch-v1",
    )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        backend = FishSpeechBackend(config, client=client, retry_backoff_sec=0.0)
        buf_norm = await backend.synthesize("All clear.", VoiceMode.NORMAL)
        buf_glitch = await backend.synthesize("DESTROY.", VoiceMode.GLITCH)

    assert buf_norm.sample_rate == 24000
    assert buf_glitch.sample_rate == 24000
    assert "authorization" not in seen_headers[0]
    assert seen_bodies[0]["reference_id"] == "cephalon-normal-v1"
    assert "references" not in seen_bodies[0]
    assert seen_bodies[1]["reference_id"] == "cephalon-glitch-v1"
    assert "references" not in seen_bodies[1]


async def test_fish_speech_retries_on_503_and_succeeds() -> None:
    returned_wav = _make_wav_bytes(sample_rate=24000, duration_sec=0.1)
    attempts = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal attempts
        attempts += 1
        if attempts < 3:
            return httpx.Response(503, text="model warming up")
        return httpx.Response(200, content=returned_wav)

    config = FishSpeechConfig(normal_ref_id="normal-id")
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        backend = FishSpeechBackend(
            config,
            client=client,
            max_retries=2,
            retry_backoff_sec=0.0,
        )
        buf = await backend.synthesize("Retry test", VoiceMode.NORMAL)

    assert attempts == 3
    assert buf.num_samples == 2400


async def test_fish_speech_retries_transport_error_and_raises_when_exhausted() -> None:
    attempts = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal attempts
        attempts += 1
        raise httpx.ConnectError("connection refused", request=request)

    config = FishSpeechConfig(normal_ref_id="normal-id")
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        backend = FishSpeechBackend(
            config,
            client=client,
            max_retries=2,
            retry_backoff_sec=0.0,
        )
        with pytest.raises(TTSError):
            await backend.synthesize("Down server", VoiceMode.NORMAL)

    assert attempts == 3


async def test_fish_speech_does_not_retry_on_400() -> None:
    attempts = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal attempts
        attempts += 1
        return httpx.Response(400, text="bad reference payload")

    config = FishSpeechConfig(normal_ref_id="normal-id")
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        backend = FishSpeechBackend(
            config,
            client=client,
            max_retries=2,
            retry_backoff_sec=0.0,
        )
        with pytest.raises(TTSError):
            await backend.synthesize("Bad request", VoiceMode.NORMAL)

    assert attempts == 1


async def test_fish_speech_raises_on_missing_or_empty_local_reference(tmp_path: Path) -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(200, content=_make_wav_bytes())

    missing_path = tmp_path / "does_not_exist.wav"
    empty_path = tmp_path / "empty.wav"
    empty_path.write_bytes(b"")

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        missing_backend = FishSpeechBackend(
            FishSpeechConfig(normal_references=(ReferenceClip(audio_path=missing_path),)),
            client=client,
            retry_backoff_sec=0.0,
        )
        with pytest.raises(TTSError):
            await missing_backend.synthesize("Operator", VoiceMode.NORMAL)

        empty_backend = FishSpeechBackend(
            FishSpeechConfig(normal_references=(ReferenceClip(audio_path=empty_path),)),
            client=client,
            retry_backoff_sec=0.0,
        )
        with pytest.raises(TTSError):
            await empty_backend.synthesize("Operator", VoiceMode.NORMAL)

        unconfigured_backend = FishSpeechBackend(
            FishSpeechConfig(),
            client=client,
            retry_backoff_sec=0.0,
        )
        with pytest.raises(TTSError):
            await unconfigured_backend.synthesize("Operator", VoiceMode.GLITCH)

    assert calls == 0


@pytest.mark.parametrize("payload", [b"", b"not-a-valid-wav-file"])
async def test_fish_speech_raises_on_corrupt_or_empty_wav(payload: bytes) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=payload)

    config = FishSpeechConfig(normal_ref_id="normal-id")
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        backend = FishSpeechBackend(config, client=client, retry_backoff_sec=0.0)
        with pytest.raises(TTSError):
            await backend.synthesize("Operator", VoiceMode.NORMAL)


async def test_fish_speech_rejects_empty_text_and_closes_owned_client() -> None:
    backend = FishSpeechBackend(FishSpeechConfig(normal_ref_id="normal-id"))
    with pytest.raises(TTSError):
        await backend.synthesize("   ", VoiceMode.NORMAL)

    # Calling aclose on owned backend is safe and idempotent
    await backend.aclose()
    await backend.aclose()
