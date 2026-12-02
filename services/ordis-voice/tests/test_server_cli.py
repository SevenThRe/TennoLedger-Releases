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
    assert resp.headers.get("access-control-allow-origin") == "*"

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
        assert bad_max_chars.status_code == 400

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
