"""Tests for the FastAPI HTTP server and minimalist CLI."""

from __future__ import annotations

import base64
import json
from dataclasses import replace
from pathlib import Path
from typing import Any

import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient

from ordis_voice.cli import main
from ordis_voice.config import load_config
from ordis_voice.dsp import decode_wav_bytes
from ordis_voice.models import AppConfig, AudioBuffer, FishSpeechConfig, ReferenceClip, VoiceMode
from ordis_voice.server import create_app
from ordis_voice.tts import TTSError

SERVICE_ROOT = Path(__file__).resolve().parents[1]


def _make_config(**overrides: object) -> AppConfig:
    base = load_config(project_root=SERVICE_ROOT, environ={})
    return replace(base, **overrides)


def _write_tone_wav(path: Path, sample_rate: int = 16000, duration_sec: float = 0.6) -> None:
    t = np.arange(int(sample_rate * duration_sec), dtype=np.float32) / float(sample_rate)
    wave = (0.45 * np.sin(2.0 * np.pi * 260.0 * t)).astype(np.float32)
    path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(path, wave, sample_rate, subtype="PCM_16", format="WAV")


def test_server_health_redacts_secrets_and_paths(tmp_path: Path) -> None:
    secret_key = "sk-top-secret-key-987654"
    normal_wav = tmp_path / "private_voice_folder" / "normal_secret.wav"
    _write_tone_wav(normal_wav)

    cfg = _make_config(
        backend="fish_speech",
        fish_speech=FishSpeechConfig(
            api_url="http://127.0.0.1:8080/v1/tts",
            api_key=secret_key,
            normal_references=(ReferenceClip(audio_path=normal_wav, text="hello"),),
            glitch_references=(),
        ),
    )
    app = create_app(cfg)

    with TestClient(app) as client:
        resp = client.get("/health", headers={"Origin": "http://tauri.localhost"})

    assert resp.status_code == 200
    assert resp.headers.get("access-control-allow-origin") == "http://tauri.localhost"

    raw_body = resp.text
    assert secret_key not in raw_body
    assert "private_voice_folder" not in raw_body
    assert "normal_secret.wav" not in raw_body

    data = resp.json()
    assert data["service"] == "ordis-voice"
    assert data["backend"] == "fish_speech"
    assert data["api_key_configured"] is True
    assert data["normal_ref_ready"] is True
    assert data["glitch_ref_ready"] is False
    assert data["compliance_ok"] is False
    assert data["compliance_issue_count"] >= 1


def test_server_presets_and_synthesize_endpoints() -> None:
    cfg = _make_config(backend="mock", preset_name="cloned_enhance", sample_rate=24000)
    app = create_app(cfg)

    with TestClient(app) as client:
        presets_resp = client.get("/api/presets")
        assert presets_resp.status_code == 200
        presets_body = presets_resp.json()
        assert presets_body["default"] == "cloned_enhance"
        names = {item["name"] for item in presets_body["presets"]}
        assert {"cloned_enhance", "raw_sculpt", "bypass"}.issubset(names)

        synth_resp = client.post(
            "/api/synthesize",
            json={
                "text": "指挥官，<glitch>启动防卫协议！</glitch>完毕。",
                "preset": "raw_sculpt",
                "strict": True,
            },
        )
        assert synth_resp.status_code == 200
        assert synth_resp.headers["content-type"].startswith("audio/wav")
        assert synth_resp.headers["X-Ordis-Backend"] == "mock"
        assert synth_resp.headers["X-Ordis-Preset"] == "raw_sculpt"
        assert synth_resp.headers["X-Ordis-Sample-Rate"] == "24000"

        decoded = decode_wav_bytes(synth_resp.content)
        assert decoded.sample_rate == 24000
        assert decoded.duration_sec > 0.3

        bad_preset = client.post(
            "/api/synthesize",
            json={"text": "hello", "preset": "does_not_exist"},
        )
        assert bad_preset.status_code == 400

        bad_markup = client.post(
            "/api/synthesize",
            json={"text": "hello <glitch>unclosed", "strict": True},
        )
        assert bad_markup.status_code == 400

        empty_text = client.post(
            "/api/synthesize",
            json={"text": "   "},
        )
        assert empty_text.status_code == 400


def test_server_synthesize_maps_tts_error_to_502() -> None:
    class _BrokenBackend:
        name = "broken"

        async def synthesize(
            self,
            text: str,
            mode: VoiceMode,
            *,
            sample_rate: int = 24000,
        ) -> AudioBuffer:
            raise TTSError("fish speech timeout")

        async def aclose(self) -> None:
            return None

    cfg = _make_config(backend="mock")
    app = create_app(cfg, backend=_BrokenBackend())

    with TestClient(app) as client:
        resp = client.post("/api/synthesize", json={"text": "hello"})

    assert resp.status_code == 502


def test_server_synthesize_stream_ndjson_and_prevalidation() -> None:
    cfg = _make_config(backend="mock", preset_name="cloned_enhance", sample_rate=24000)
    app = create_app(cfg)

    with TestClient(app) as client:
        bad_preset = client.post(
            "/api/synthesize/stream",
            json={"text": "hello", "preset": "unknown"},
        )
        assert bad_preset.status_code == 400

        bad_markup = client.post(
            "/api/synthesize/stream",
            json={"text": "<glitch>unclosed", "strict": True},
        )
        assert bad_markup.status_code == 400

        bad_max_chars = client.post(
            "/api/synthesize/stream",
            json={"text": "hello", "max_chars": 0},
        )
        assert bad_max_chars.status_code == 422

        too_small_max_chars = client.post(
            "/api/synthesize/stream",
            json={"text": "hello", "max_chars": 15},
        )
        assert too_small_max_chars.status_code == 422

        too_large_max_chars = client.post(
            "/api/synthesize/stream",
            json={"text": "hello", "max_chars": 501},
        )
        assert too_large_max_chars.status_code == 422

        stream_resp = client.post(
            "/api/synthesize/stream",
            json={
                "text": "系统正常。<glitch>立刻反击！</glitch>校准完成。",
                "preset": "cloned_enhance",
                "strict": True,
                "max_chars": 40,
            },
        )
        assert stream_resp.status_code == 200
        assert stream_resp.headers["content-type"].startswith("application/x-ndjson")

        lines = [line for line in stream_resp.text.splitlines() if line.strip()]
        frames = [json.loads(line) for line in lines]

    expected_keys = {
        "index",
        "mode",
        "text",
        "sample_rate",
        "duration_sec",
        "is_transition",
        "audio_wav_b64",
    }
    assert len(frames) == 5
    assert [f["index"] for f in frames] == [0, 1, 2, 3, 4]
    assert [f["is_transition"] for f in frames] == [False, True, False, True, False]

    for frame in frames:
        assert set(frame.keys()) == expected_keys
        wav_bytes = base64.b64decode(frame["audio_wav_b64"])
        decoded = decode_wav_bytes(wav_bytes)
        assert decoded.sample_rate == 24000
        assert decoded.num_samples > 0


def test_cli_synth_and_errors(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("ORDIS_SAMPLE_RATE", "24000")
    out_wav = tmp_path / "nested" / "cli_out.wav"
    code = main(
        [
            "synth",
            "指挥官，<glitch>测试故障音！</glitch>",
            "-o",
            str(out_wav),
            "--backend",
            "mock",
            "--preset",
            "raw_sculpt",
            "--strict",
        ]
    )
    captured = capsys.readouterr()
    assert code == 0
    assert out_wav.is_file()
    assert "wrote" in captured.out
    decoded = decode_wav_bytes(out_wav.read_bytes())
    assert decoded.sample_rate == 24000
    assert decoded.duration_sec > 0.3

    err_code = main(
        [
            "synth",
            "hello <glitch>unclosed",
            "-o",
            str(tmp_path / "fail.wav"),
            "--strict",
        ]
    )
    err_captured = capsys.readouterr()
    assert err_code == 1
    assert "error:" in err_captured.err
    assert not (tmp_path / "fail.wav").exists()


def test_cli_prep_ref(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    clip1 = tmp_path / "clip1.wav"
    clip2 = tmp_path / "clip2.wav"
    out_wav = tmp_path / "ref_combined.wav"
    _write_tone_wav(clip1, sample_rate=16000, duration_sec=0.8)
    _write_tone_wav(clip2, sample_rate=44100, duration_sec=0.8)

    code = main(
        [
            "prep-ref",
            "--inputs",
            str(clip1),
            str(clip2),
            "-o",
            str(out_wav),
            "--sample-rate",
            "24000",
            "--gap-ms",
            "150",
        ]
    )
    captured = capsys.readouterr()
    assert code == 0
    assert out_wav.is_file()
    assert "wrote" in captured.out
    decoded = decode_wav_bytes(out_wav.read_bytes())
    assert decoded.sample_rate == 24000
    assert decoded.duration_sec > 1.5


def test_cli_check_passes_clean_repo_and_fails_forbidden_file(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    ok_code = main(["check", "--root", str(SERVICE_ROOT)])
    ok_out = capsys.readouterr()
    assert ok_code == 0
    assert ok_out.out.startswith("ok ")

    # Build a minimal bad repo inside tmp_path with a forbidden .wav in src/.
    bad_root = tmp_path / "bad_repo"
    (bad_root / "config").mkdir(parents=True)
    (bad_root / "src").mkdir(parents=True)
    (bad_root / "config" / "presets.toml").write_text(
        (SERVICE_ROOT / "config" / "presets.toml").read_text(encoding="utf-8"),
        encoding="utf-8",
    )
    (bad_root / ".gitignore").write_text(
        (SERVICE_ROOT / ".gitignore").read_text(encoding="utf-8"),
        encoding="utf-8",
    )
    (bad_root / "src" / "leak.wav").write_bytes(b"RIFF0000WAVE")

    bad_code = main(["check", "--root", str(bad_root)])
    bad_out = capsys.readouterr()
    assert bad_code == 1
    assert "leak.wav" in bad_out.err


def test_cli_serve_invokes_uvicorn_with_overrides(monkeypatch: pytest.MonkeyPatch) -> None:
    called: dict[str, Any] = {}

    def fake_run(app: Any, *, host: str, port: int) -> None:
        called["app"] = app
        called["host"] = host
        called["port"] = port

    monkeypatch.setattr("ordis_voice.cli.uvicorn.run", fake_run)

    code = main(
        [
            "serve",
            "--host",
            "127.0.0.1",
            "--port",
            "9123",
            "--backend",
            "mock",
            "--preset",
            "bypass",
        ]
    )
    assert code == 0
    assert called["host"] == "127.0.0.1"
    assert called["port"] == 9123
    assert called["app"].state.config.preset_name == "bypass"
    assert called["app"].state.config.backend == "mock"


def test_server_strict_cors_blocks_external_origins_and_allows_localhost() -> None:
    cfg = _make_config(backend="mock")
    app = create_app(cfg)

    with TestClient(app) as client:
        for origin in (
            "http://127.0.0.1:5173",
            "http://localhost:1420",
            "http://tauri.localhost",
            "https://tauri.localhost",
        ):
            r = client.get("/health", headers={"Origin": origin})
            assert r.status_code == 200
            assert r.headers.get("access-control-allow-origin") == origin

        blocked = client.get("/health", headers={"Origin": "https://evil.example"})
        assert blocked.status_code == 200
        assert blocked.headers.get("access-control-allow-origin") is None


def test_server_bearer_auth_and_text_length_and_cache_header() -> None:
    cfg = _make_config(backend="mock")
    secret = "ordis-session-secret-token-42"
    app = create_app(cfg, auth_token=secret, max_text_chars=50)

    with TestClient(app) as client:
        health = client.get("/health")
        assert health.status_code == 200
        assert health.json()["auth_required"] is True
        assert secret not in health.text

        unauth_presets = client.get("/api/presets")
        assert unauth_presets.status_code == 401

        bad_synth = client.post(
            "/api/synthesize",
            headers={"Authorization": "Bearer wrong-token"},
            json={"text": "Hello Operator"},
        )
        assert bad_synth.status_code == 401

        auth_headers = {"Authorization": f"Bearer {secret}"}
        ok_presets = client.get("/api/presets", headers=auth_headers)
        assert ok_presets.status_code == 200

        too_long = client.post(
            "/api/synthesize",
            headers=auth_headers,
            json={"text": "a" * 51},
        )
        assert too_long.status_code == 400

        too_long_stream = client.post(
            "/api/synthesize/stream",
            headers=auth_headers,
            json={"text": "b" * 51},
        )
        assert too_long_stream.status_code == 400

        first = client.post(
            "/api/synthesize",
            headers=auth_headers,
            json={"text": "Operator, systems nominal."},
        )
        assert first.status_code == 200
        assert first.headers.get("X-Ordis-Cache") == "MISS"

        second = client.post(
            "/api/synthesize",
            headers=auth_headers,
            json={"text": "Operator, systems nominal."},
        )
        assert second.status_code == 200
        assert second.headers.get("X-Ordis-Cache") == "HIT"
        assert second.content == first.content


@pytest.mark.asyncio
async def test_server_concurrency_semaphore_caps_parallel_syntheses() -> None:
    import asyncio

    import httpx

    active = 0
    peak = 0

    class _SlowBackend:
        name = "slow"

        async def synthesize(
            self,
            text: str,
            mode: VoiceMode,
            *,
            sample_rate: int = 24000,
        ) -> AudioBuffer:
            nonlocal active, peak
            active += 1
            peak = max(peak, active)
            try:
                await asyncio.sleep(0.05)
                samples = np.zeros(int(sample_rate * 0.1), dtype=np.float32)
                return AudioBuffer(samples=samples, sample_rate=sample_rate)
            finally:
                active -= 1

        async def aclose(self) -> None:
            return None

    cfg = _make_config(backend="mock")
    app = create_app(cfg, backend=_SlowBackend(), max_concurrent=2)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1:8789") as client:
        responses = await asyncio.gather(
            *[
                client.post("/api/synthesize", json={"text": f"Unique line {idx}"})
                for idx in range(5)
            ]
        )

    assert all(r.status_code == 200 for r in responses)
    assert peak <= 2


def test_server_loads_auth_token_from_dotenv_and_env_override(tmp_path: Path) -> None:
    env_file = tmp_path / ".env"
    env_file.write_text("ORDIS_VOICE_TOKEN=dotenv-secret-token\n", encoding="utf-8")

    cfg_from_dotenv = load_config(project_root=SERVICE_ROOT, env_path=env_file, environ={})
    assert cfg_from_dotenv.auth_token == "dotenv-secret-token"

    app_dotenv = create_app(cfg_from_dotenv)
    with TestClient(app_dotenv) as client:
        assert client.get("/api/presets").status_code == 401
        ok = client.get(
            "/api/presets",
            headers={"Authorization": "Bearer dotenv-secret-token"},
        )
        assert ok.status_code == 200

    cfg_from_env = load_config(
        project_root=SERVICE_ROOT,
        env_path=env_file,
        environ={"ORDIS_VOICE_TOKEN": "env-override-token"},
    )
    assert cfg_from_env.auth_token == "env-override-token"


def test_server_stream_yields_structured_error_frame_on_tts_error() -> None:
    class _BrokenStreamBackend:
        name = "broken-stream"

        async def synthesize(
            self,
            text: str,
            mode: VoiceMode,
            *,
            sample_rate: int = 24000,
        ) -> AudioBuffer:
            raise TTSError("upstream backend crashed mid-stream")

        async def aclose(self) -> None:
            return None

    cfg = _make_config(backend="mock")
    app = create_app(cfg, backend=_BrokenStreamBackend())

    with TestClient(app) as client:
        resp = client.post(
            "/api/synthesize/stream",
            json={"text": "Operator, testing stream error."},
        )

    assert resp.status_code == 200
    lines = [line for line in resp.text.splitlines() if line.strip()]
    assert len(lines) == 1
    frame = json.loads(lines[0])
    assert frame["type"] == "error"
    assert frame["error"] == "tts_error"
    assert "upstream backend crashed mid-stream" in frame["detail"]


def test_server_rejects_request_body_over_64kib_with_413() -> None:
    cfg = _make_config(backend="mock")
    app = create_app(cfg)
    oversized = b'{"text":"' + (b"a" * (64 * 1024 + 128)) + b'"}'

    with TestClient(app) as client:
        resp = client.post(
            "/api/synthesize",
            content=oversized,
            headers={
                "Content-Type": "application/json",
                "Origin": "http://tauri.localhost",
            },
        )

    assert resp.status_code == 413
    assert resp.headers.get("access-control-allow-origin") == "http://tauri.localhost"
    assert "65536" in resp.json()["detail"]


@pytest.mark.asyncio
async def test_server_reports_accurate_per_request_cache_header_under_concurrency() -> None:
    import asyncio

    from httpx import ASGITransport, AsyncClient

    cfg = _make_config(backend="mock")
    app = create_app(cfg, auth_token="test-token-123", max_concurrent=2)

    async with app.router.lifespan_context(app):
        pipeline = app.state.pipeline
        await pipeline.synthesize_wav("Operator, cached line.")

        orig_synth = pipeline.backend.synthesize

        async def slow_synth(*args, **kwargs):
            await asyncio.sleep(0.08)
            return await orig_synth(*args, **kwargs)

        pipeline.backend.synthesize = slow_synth

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = {"Authorization": "Bearer test-token-123"}

            async def req_miss():
                return await client.post(
                    "/api/synthesize",
                    json={"text": "Brand new uncached line."},
                    headers=headers,
                )

            async def req_hit():
                await asyncio.sleep(0.02)
                return await client.post(
                    "/api/synthesize",
                    json={"text": "Operator, cached line."},
                    headers=headers,
                )

            resp_miss, resp_hit = await asyncio.gather(req_miss(), req_hit())
            assert resp_miss.status_code == 200
            assert resp_hit.status_code == 200
            assert resp_miss.headers.get("X-Ordis-Cache") == "MISS"
            assert resp_hit.headers.get("X-Ordis-Cache") == "HIT"


@pytest.mark.asyncio
async def test_server_cache_hit_bypasses_semaphore_and_stream_releases_semaphore_before_yield() -> None:
    import asyncio

    from httpx import ASGITransport, AsyncClient

    class _BlockingOnceBackend:
        name = "blocking-once"

        def __init__(self) -> None:
            self.started = asyncio.Event()
            self.release = asyncio.Event()
            self.calls: list[str] = []

        async def synthesize(
            self,
            text: str,
            mode: VoiceMode,
            *,
            sample_rate: int = 24000,
        ) -> AudioBuffer:
            self.calls.append(text)
            if text.startswith("Slow block"):
                self.started.set()
                await self.release.wait()
            samples = np.zeros(int(sample_rate * 0.05), dtype=np.float32)
            return AudioBuffer(samples=samples, sample_rate=sample_rate)

        async def aclose(self) -> None:
            return None

    backend = _BlockingOnceBackend()
    cfg = _make_config(backend="mock")
    app = create_app(cfg, backend=backend, max_concurrent=1)

    async with app.router.lifespan_context(app):
        pipeline = app.state.pipeline
        await pipeline.synthesize_wav("Prewarmed wav line.")
        _ = [f async for f in pipeline.synthesize_stream("Prewarmed stream line.")]

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            slow_task = asyncio.create_task(
                client.post("/api/synthesize", json={"text": "Slow block line."})
            )
            await asyncio.wait_for(backend.started.wait(), timeout=2.0)

            # While semaphore(1) is saturated by slow_task, both /api/synthesize and /api/synthesize/stream
            # cache HITs must complete without waiting on synth_semaphore.
            hit_wav = await asyncio.wait_for(
                client.post("/api/synthesize", json={"text": "Prewarmed wav line."}),
                timeout=1.0,
            )
            assert hit_wav.status_code == 200
            assert hit_wav.headers.get("X-Ordis-Cache") == "HIT"

            hit_stream = await asyncio.wait_for(
                client.post("/api/synthesize/stream", json={"text": "Prewarmed stream line."}),
                timeout=1.0,
            )
            assert hit_stream.status_code == 200
            assert len([ln for ln in hit_stream.text.splitlines() if ln.strip()]) >= 1

            backend.release.set()
            slow_resp = await asyncio.wait_for(slow_task, timeout=2.0)
            assert slow_resp.status_code == 200

            # Open streaming response and pause before consuming all lines: semaphore is ALREADY released after segment 0.
            async with client.stream(
                "POST",
                "/api/synthesize/stream",
                json={"text": "Stream segment one. Stream segment two.", "max_chars": 20},
            ) as stream_resp:
                assert stream_resp.status_code == 200
                line_iter = stream_resp.aiter_lines()
                first_line = await asyncio.wait_for(anext(line_iter), timeout=1.0)
                assert json.loads(first_line)["index"] == 0
                assert app.state.synth_semaphore._value == 1

                other_resp = await asyncio.wait_for(
                    client.post("/api/synthesize", json={"text": "Concurrent non-blocked line."}),
                    timeout=1.0,
                )
                assert other_resp.status_code == 200
                second_line = await asyncio.wait_for(anext(line_iter), timeout=1.0)
                assert json.loads(second_line)["index"] == 1


@pytest.mark.asyncio
async def test_pipeline_shared_byte_cap_evicts_across_wav_and_stream_and_aclose_guards_reuse() -> None:
    from ordis_voice.pipeline import VoicePipeline
    from ordis_voice.tts import MockTTSBackend

    class _ExternalBackend(MockTTSBackend):
        def __init__(self) -> None:
            super().__init__()
            self.closed = False

        async def aclose(self) -> None:
            self.closed = True

    ext = _ExternalBackend()
    cfg = _make_config(backend="mock", sample_rate=16000)
    # 30 KiB cap holds 1 short WAV entry (~21 KiB), forcing cross-cache LRU eviction on the stream entry.
    pipeline = VoicePipeline(cfg, backend=ext, cache_size=16, max_cache_bytes=30_000)
    wav_one = await pipeline.synthesize_wav("Short clip one.")
    assert pipeline.cache_stats()["bytes"] == len(wav_one)
    assert pipeline.cache_stats()["wav_entries"] == 1

    _frames = [f async for f in pipeline.synthesize_stream("Short stream clip.", max_chars=40)]
    stats = pipeline.cache_stats()
    assert stats["bytes"] <= stats["max_bytes"]
    assert stats["wav_entries"] == 0
    assert stats["stream_entries"] == 1

    # aclose() must mark _closed = True even when _owns_backend is False, while keeping external backend open.
    await pipeline.aclose()
    assert ext.closed is False
    with pytest.raises(RuntimeError):
        await pipeline.synthesize("after close")
    with pytest.raises(RuntimeError):
        await pipeline.synthesize_wav("after close")
    with pytest.raises(RuntimeError):
        async for _ in pipeline.synthesize_stream("after close"):
            pass

    # Explicit close_backend=True still closes injected backend once.
    await pipeline.aclose(close_backend=True)
    assert ext.closed is True


def test_server_redacts_urls_secrets_and_paths_in_tts_error_responses() -> None:
    class _LeakingErrorBackend:
        name = "leaking"

        async def synthesize(
            self,
            text: str,
            mode: VoiceMode,
            *,
            sample_rate: int = 24000,
        ) -> AudioBuffer:
            raise TTSError(
                r"Failed POST https://alice:pass123@tts.internal.local:8443/v1/tts?api_key=sk-secret-key-9988 "
                r"Bearer tok_secret_556677 reading C:\Users\Alice\voices\ref.wav and /home/alice/weights/model.pth"
            )

        async def aclose(self) -> None:
            return None

    cfg = _make_config(backend="mock")
    app = create_app(cfg, backend=_LeakingErrorBackend())
    with TestClient(app) as client:
        resp_wav = client.post("/api/synthesize", json={"text": "Hello Ordis."})
        assert resp_wav.status_code == 502
        detail_wav = resp_wav.json()["detail"]
        for leaked in [
            "alice:pass123",
            "tts.internal.local",
            "sk-secret-key-9988",
            "tok_secret_556677",
            r"C:\Users\Alice",
            "/home/alice/weights/model.pth",
        ]:
            assert leaked not in detail_wav, f"leaked {leaked} in {detail_wav}"
        assert "[REDACTED_URL]" in detail_wav
        assert "[REDACTED_PATH]" in detail_wav

        resp_stream = client.post("/api/synthesize/stream", json={"text": "Hello Ordis."})
        assert resp_stream.status_code == 200
        err_frame = json.loads(resp_stream.text.splitlines()[0])
        assert err_frame["type"] == "error"
        detail_stream = err_frame["detail"]
        for leaked in [
            "alice:pass123",
            "tts.internal.local",
            "sk-secret-key-9988",
            "tok_secret_556677",
            r"C:\Users\Alice",
            "/home/alice/weights/model.pth",
        ]:
            assert leaked not in detail_stream, f"leaked {leaked} in {detail_stream}"
        assert "[REDACTED_URL]" in detail_stream
        assert "[REDACTED_PATH]" in detail_stream


def test_server_non_ascii_bearer_token_returns_401_not_500() -> None:
    import httpx

    cfg = _make_config(backend="mock")
    app = create_app(cfg, auth_token="ascii-secret-token")

    with TestClient(app) as client:
        raw_headers = httpx.Headers([(b"authorization", b"Bearer caf\xe9-token")])
        resp = client.get("/api/presets", headers=raw_headers)
        assert resp.status_code == 401

    app_unicode = create_app(cfg, auth_token="秘密-token")
    with TestClient(app_unicode) as client:
        resp_bad = client.get("/api/presets", headers={"Authorization": "Bearer wrong"})
        assert resp_bad.status_code == 401



