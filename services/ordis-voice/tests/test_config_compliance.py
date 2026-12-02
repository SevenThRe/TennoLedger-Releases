"""Behavior tests for configuration loading, compliance validation, and health redaction."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest

from ordis_voice.config import (
    ConfigError,
    load_config,
    load_dotenv,
    load_presets,
    redacted_health_summary,
    validate_compliance,
)
from ordis_voice.models import FishSpeechConfig, ReferenceClip

SERVICE_ROOT = Path(__file__).resolve().parents[1]


def _make_minimal_project(tmp_path: Path) -> Path:
    (tmp_path / "config").mkdir(parents=True, exist_ok=True)
    shutil.copy2(SERVICE_ROOT / "config" / "presets.toml", tmp_path / "config" / "presets.toml")
    shutil.copy2(SERVICE_ROOT / ".gitignore", tmp_path / ".gitignore")
    (tmp_path / "src").mkdir(exist_ok=True)
    (tmp_path / "tests").mkdir(exist_ok=True)
    return tmp_path


def test_load_dotenv_supports_comments_quotes_export_and_missing_file(tmp_path: Path) -> None:
    assert load_dotenv(tmp_path / "does_not_exist.env") == {}

    env_file = tmp_path / ".env"
    env_file.write_text(
        "# Full-line comment\n"
        "export ORDIS_PORT=9001\n"
        "ORDIS_HOST=0.0.0.0 # inline comment\n"
        'DOUBLE_QUOTED="hello # world\\nnext"\n'
        "SINGLE_QUOTED='literal # \\n text' # trailing comment\n"
        "URL=http://127.0.0.1:8080/v1/tts#frag\n"
        "EMPTY_VAL=\n",
        encoding="utf-8",
    )

    parsed = load_dotenv(env_file)
    assert parsed == {
        "ORDIS_PORT": "9001",
        "ORDIS_HOST": "0.0.0.0",
        "DOUBLE_QUOTED": "hello # world\nnext",
        "SINGLE_QUOTED": "literal # \\n text",
        "URL": "http://127.0.0.1:8080/v1/tts#frag",
        "EMPTY_VAL": "",
    }


def test_load_dotenv_rejects_malformed_lines(tmp_path: Path) -> None:
    bad_line = tmp_path / "bad.env"
    bad_line.write_text("NOT_A_KEY_VALUE_LINE\n", encoding="utf-8")
    with pytest.raises(ConfigError):
        load_dotenv(bad_line)

    unterminated = tmp_path / "unterminated.env"
    unterminated.write_text('KEY="unterminated\n', encoding="utf-8")
    with pytest.raises(ConfigError):
        load_dotenv(unterminated)


def test_load_presets_reads_repo_presets_and_rejects_invalid_files(tmp_path: Path) -> None:
    presets = load_presets(SERVICE_ROOT / "config" / "presets.toml")
    assert set(presets) == {"cloned_enhance", "raw_sculpt", "bypass"}
    assert presets["cloned_enhance"].normal.enabled is True
    assert presets["raw_sculpt"].glitch.downsample_factor == 4
    assert presets["bypass"].normal.enabled is False

    with pytest.raises(ConfigError):
        load_presets(tmp_path / "missing.toml")

    bad_type = tmp_path / "bad_presets.toml"
    bad_type.write_text(
        "[presets.demo]\n[presets.demo.glitch]\ndownsample_factor = true\n",
        encoding="utf-8",
    )
    with pytest.raises(ConfigError):
        load_presets(bad_type)

    unknown_field = tmp_path / "unknown_field.toml"
    unknown_field.write_text(
        "[presets.demo]\n[presets.demo.normal]\nnot_a_real_param = 1.0\n",
        encoding="utf-8",
    )
    with pytest.raises(ConfigError):
        load_presets(unknown_field)


def test_load_config_precedence_and_semicolon_reference_pairing(tmp_path: Path) -> None:
    project = _make_minimal_project(tmp_path)
    env_file = project / ".env"
    env_file.write_text(
        "ORDIS_TTS_BACKEND=mock\n"
        "ORDIS_DSP_PRESET=raw_sculpt\n"
        "ORDIS_SAMPLE_RATE=16000\n"
        "ORDIS_PORT=8800\n"
        "NORMAL_REF_AUDIO=voices/n_zh.wav;voices/n_en.wav\n"
        "NORMAL_REF_TEXT=你好指挥官;Hello Operator\n"
        "GLITCH_REF_AUDIO=voices/g_zh.wav;voices/g_en.wav\n"
        "GLITCH_REF_TEXT=消灭他们\n",
        encoding="utf-8",
    )

    cfg = load_config(
        project_root=project,
        env_path=env_file,
        environ={
            "ORDIS_TTS_BACKEND": "fish_speech",
            "ORDIS_SAMPLE_RATE": "24000",
            "FISH_SPEECH_API_KEY": "super-secret-token",
        },
    )

    assert cfg.backend == "fish_speech"
    assert cfg.preset_name == "raw_sculpt"
    assert cfg.sample_rate == 24000
    assert cfg.port == 8800
    assert cfg.fish_speech.api_key == "super-secret-token"
    assert cfg.fish_speech.normal_references == (
        ReferenceClip(audio_path=(project / "voices/n_zh.wav").resolve(), text="你好指挥官"),
        ReferenceClip(audio_path=(project / "voices/n_en.wav").resolve(), text="Hello Operator"),
    )
    assert cfg.fish_speech.glitch_references == (
        ReferenceClip(audio_path=(project / "voices/g_zh.wav").resolve(), text="消灭他们"),
        ReferenceClip(audio_path=(project / "voices/g_en.wav").resolve(), text=""),
    )


@pytest.mark.parametrize(
    "bad_env",
    [
        {"ORDIS_TTS_BACKEND": "elevenlabs"},
        {"ORDIS_SAMPLE_RATE": "0"},
        {"ORDIS_SAMPLE_RATE": "not-an-int"},
        {"ORDIS_DSP_CHUNK_SIZE": "-16"},
        {"ORDIS_PORT": "0"},
        {"ORDIS_PORT": "70000"},
        {"ORDIS_DSP_PRESET": "nonexistent_preset"},
        {"FISH_SPEECH_TIMEOUT_SEC": "-1"},
        {"NORMAL_REF_AUDIO": "voices/a.wav", "NORMAL_REF_TEXT": "one;two"},
    ],
)
def test_load_config_validation_errors(tmp_path: Path, bad_env: dict[str, str]) -> None:
    project = _make_minimal_project(tmp_path)
    with pytest.raises(ConfigError):
        load_config(project_root=project, environ=bad_env)


def test_validate_compliance_repo_and_fish_speech_rules(tmp_path: Path) -> None:
    repo_cfg = load_config(project_root=SERVICE_ROOT, environ={"ORDIS_TTS_BACKEND": "mock"})
    assert validate_compliance(repo_cfg, repo_root=SERVICE_ROOT) == []

    project = _make_minimal_project(tmp_path)
    missing_refs_cfg = load_config(
        project_root=project,
        environ={
            "ORDIS_TTS_BACKEND": "fish_speech",
            "NORMAL_REF_AUDIO": "voices/missing_normal.wav",
            "GLITCH_REF_AUDIO": "voices/missing_glitch.wav",
        },
    )
    errors = validate_compliance(missing_refs_cfg, repo_root=project)
    assert len(errors) == 2

    voices_dir = project / "voices"
    voices_dir.mkdir()
    normal_wav = voices_dir / "normal.wav"
    glitch_wav = voices_dir / "glitch.wav"
    normal_wav.write_bytes(b"RIFF-fake-content")
    glitch_wav.write_bytes(b"")  # 0-byte file must fail

    empty_clip_cfg = load_config(
        project_root=project,
        environ={
            "ORDIS_TTS_BACKEND": "fish_speech",
            "NORMAL_REF_AUDIO": "voices/normal.wav",
            "GLITCH_REF_AUDIO": "voices/glitch.wav",
        },
    )
    empty_errors = validate_compliance(empty_clip_cfg, repo_root=project)
    assert len(empty_errors) == 1
    assert "glitch" in empty_errors[0].lower()

    glitch_wav.write_bytes(b"RIFF-glitch-content")
    assert validate_compliance(empty_clip_cfg, repo_root=project) == []

    ref_id_cfg = load_config(
        project_root=project,
        environ={
            "ORDIS_TTS_BACKEND": "fish_speech",
            "FISH_SPEECH_NORMAL_REF_ID": "ordis-normal-v1",
            "FISH_SPEECH_GLITCH_REF_ID": "ordis-glitch-v1",
            "NORMAL_REF_AUDIO": "voices/does_not_need_to_exist.wav",
        },
    )
    assert validate_compliance(ref_id_cfg, repo_root=project) == []


def test_validate_compliance_catches_gitignore_gaps_and_forbidden_files(tmp_path: Path) -> None:
    project = _make_minimal_project(tmp_path)
    (project / ".gitignore").write_text(".env\nvoices/\n", encoding="utf-8")
    (project / "src" / "leaked.wav").write_bytes(b"audio")
    (project / "tests" / "weights.safetensors").write_bytes(b"weights")
    (project / "config" / "sample.ogg").write_bytes(b"audio")

    cfg = load_config(project_root=project, environ={"ORDIS_TTS_BACKEND": "mock"})
    errors = validate_compliance(cfg, repo_root=project)

    joined = "\n".join(errors)
    assert "*.wav" in joined
    assert "*.ogg" in joined
    assert "*.pth" in joined
    assert "*.safetensors" in joined
    assert "src/leaked.wav" in joined
    assert "tests/weights.safetensors" in joined
    assert "config/sample.ogg" in joined


def test_redacted_health_summary_never_leaks_secrets_or_paths(tmp_path: Path) -> None:
    project = _make_minimal_project(tmp_path)
    voices_dir = project / "voices"
    voices_dir.mkdir()
    normal_file = voices_dir / "normal.wav"
    normal_file.write_bytes(b"non-empty")

    secret = "sk-top-secret-fish-key-99999"
    cfg = load_config(
        project_root=project,
        environ={
            "ORDIS_TTS_BACKEND": "fish_speech",
            "FISH_SPEECH_API_KEY": secret,
            "NORMAL_REF_AUDIO": str(normal_file),
            "GLITCH_REF_AUDIO": str(voices_dir / "missing_glitch.wav"),
        },
    )
    summary = redacted_health_summary(cfg)
    assert summary == {
        "ok": False,
        "service": "ordis-voice",
        "backend": "fish_speech",
        "preset": "cloned_enhance",
        "sample_rate": 24000,
        "api_key_configured": True,
        "normal_ref_ready": True,
        "glitch_ref_ready": False,
    }

    serialized = json.dumps(summary)
    assert secret not in serialized
    assert str(project) not in serialized
    assert "normal.wav" not in serialized
    assert "missing_glitch.wav" not in serialized

    mock_cfg = load_config(project_root=project, environ={"ORDIS_TTS_BACKEND": "mock"})
    assert isinstance(mock_cfg.fish_speech, FishSpeechConfig)
    mock_summary = redacted_health_summary(mock_cfg)
    assert mock_summary["ok"] is True
    assert mock_summary["api_key_configured"] is False
    assert mock_summary["normal_ref_ready"] is False
    assert mock_summary["glitch_ref_ready"] is False
