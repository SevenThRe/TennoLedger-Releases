"""Configuration loading, compliance validation, and safe health reporting."""

from __future__ import annotations

import math
import os
import tomllib
from collections.abc import Mapping
from dataclasses import fields
from pathlib import Path
from typing import Any, Literal, TypeVar

from .models import (
    AppConfig,
    DspPreset,
    FishSpeechConfig,
    GlitchDspConfig,
    MasteringConfig,
    NormalDspConfig,
    ReferenceClip,
    TransitionDspConfig,
)

_T = TypeVar("_T")

_VALID_BACKENDS: frozenset[str] = frozenset({"mock", "fish_speech"})
_REQUIRED_GITIGNORE_PATTERNS: tuple[str, ...] = (
    ".env",
    "voices/",
    "*.wav",
    "*.ogg",
    "*.pth",
    "*.safetensors",
)
_FORBIDDEN_REPO_EXTENSIONS: frozenset[str] = frozenset(
    {
        ".wav",
        ".mp3",
        ".ogg",
        ".flac",
        ".m4a",
        ".aac",
        ".pcm",
        ".pth",
        ".pt",
        ".ckpt",
        ".safetensors",
        ".onnx",
        ".bin",
    }
)
_COMPLIANCE_SCAN_DIRS: tuple[str, ...] = ("src", "tests", "config")


class ConfigError(ValueError):
    """Raised when configuration files or environment variables are invalid."""


def _parse_dotenv_value(raw_value: str, lineno: int) -> str:
    value = raw_value.strip()
    if not value:
        return ""

    quote = value[0]
    if quote in {"'", '"'}:
        escaped = False
        chars: list[str] = []
        closed = False
        idx = 1
        while idx < len(value):
            ch = value[idx]
            if quote == '"' and escaped:
                escape_map = {"n": "\n", "r": "\r", "t": "\t", '"': '"', "\\": "\\"}
                chars.append(escape_map.get(ch, ch))
                escaped = False
            elif quote == '"' and ch == "\\":
                escaped = True
            elif ch == quote:
                closed = True
                idx += 1
                break
            else:
                chars.append(ch)
            idx += 1

        if not closed:
            raise ConfigError(f"Unterminated quoted value in .env at line {lineno}")

        trailing = value[idx:].strip()
        if trailing and not trailing.startswith("#"):
            raise ConfigError(f"Unexpected trailing characters in .env at line {lineno}")
        return "".join(chars)

    for idx, ch in enumerate(value):
        if ch == "#" and idx > 0 and value[idx - 1].isspace():
            return value[:idx].rstrip()
    return value


def load_dotenv(env_path: Path) -> dict[str, str]:
    """Parse a `.env` file without external dependencies."""
    path = Path(env_path)
    if not path.exists():
        return {}

    values: dict[str, str] = {}
    content = path.read_text(encoding="utf-8-sig")
    for lineno, raw_line in enumerate(content.splitlines(), start=1):
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith(("export ", "export\t")):
            line = line[6:].lstrip()
        if "=" not in line:
            raise ConfigError(f"Invalid .env line {lineno}: expected KEY=VALUE")

        key, raw_value = line.split("=", 1)
        key = key.strip()
        if not key:
            raise ConfigError(f"Empty key in .env at line {lineno}")
        values[key] = _parse_dotenv_value(raw_value, lineno)
    return values


def _coerce_typed_field(
    section_name: str,
    field_name: str,
    raw_value: Any,
    expected_type: str,
) -> Any:
    if expected_type == "bool":
        if not isinstance(raw_value, bool):
            raise ConfigError(
                f"Preset field {section_name}.{field_name} must be bool, got {type(raw_value).__name__}"
            )
        return raw_value
    if expected_type == "int":
        if isinstance(raw_value, bool) or not isinstance(raw_value, int):
            raise ConfigError(
                f"Preset field {section_name}.{field_name} must be int, got {type(raw_value).__name__}"
            )
        return raw_value
    if expected_type == "float":
        if isinstance(raw_value, bool) or not isinstance(raw_value, (int, float)):
            raise ConfigError(
                f"Preset field {section_name}.{field_name} must be float, got {type(raw_value).__name__}"
            )
        numeric = float(raw_value)
        if not math.isfinite(numeric):
            raise ConfigError(f"Preset field {section_name}.{field_name} must be finite")
        return numeric
    return raw_value


def _build_section(cls: type[_T], section_name: str, raw_section: Any) -> _T:
    if raw_section is None:
        return cls()
    if not isinstance(raw_section, dict):
        raise ConfigError(f"Preset section '{section_name}' must be a TOML table")

    field_types = {f.name: str(f.type) for f in fields(cls)}
    unknown_keys = sorted(set(raw_section) - set(field_types))
    if unknown_keys:
        raise ConfigError(
            f"Unknown fields in preset section '{section_name}': {', '.join(unknown_keys)}"
        )

    kwargs = {
        key: _coerce_typed_field(section_name, key, value, field_types[key])
        for key, value in raw_section.items()
    }
    return cls(**kwargs)


def load_presets(presets_path: Path) -> dict[str, DspPreset]:
    """Load DSP presets from `config/presets.toml` using stdlib `tomllib`."""
    path = Path(presets_path)
    if not path.is_file():
        raise ConfigError(f"Presets file not found: {path}")

    try:
        with path.open("rb") as fh:
            raw_data = tomllib.load(fh)
    except (OSError, tomllib.TOMLDecodeError) as exc:
        raise ConfigError(f"Failed to parse presets file '{path}': {exc}") from exc

    raw_presets = raw_data.get("presets")
    if not isinstance(raw_presets, dict) or not raw_presets:
        raise ConfigError(f"Presets file '{path}' must define a non-empty [presets] table")

    presets: dict[str, DspPreset] = {}
    for name, table in raw_presets.items():
        if not isinstance(table, dict):
            raise ConfigError(f"Preset '{name}' must be a TOML table")
        description = table.get("description", "")
        if not isinstance(description, str):
            raise ConfigError(f"Preset '{name}.description' must be a string")

        allowed_sections = {"description", "normal", "glitch", "transition", "mastering"}
        unknown_sections = sorted(set(table) - allowed_sections)
        if unknown_sections:
            raise ConfigError(
                f"Unknown sections in preset '{name}': {', '.join(unknown_sections)}"
            )

        presets[name] = DspPreset(
            name=name,
            description=description,
            normal=_build_section(NormalDspConfig, f"{name}.normal", table.get("normal")),
            glitch=_build_section(GlitchDspConfig, f"{name}.glitch", table.get("glitch")),
            transition=_build_section(
                TransitionDspConfig, f"{name}.transition", table.get("transition")
            ),
            mastering=_build_section(
                MasteringConfig, f"{name}.mastering", table.get("mastering")
            ),
        )
    return presets


def _default_project_root() -> Path:
    candidate = Path(__file__).resolve().parents[2]
    if (candidate / "config" / "presets.toml").is_file():
        return candidate
    return Path.cwd()


def _parse_int(values: Mapping[str, str], key: str, default: int) -> int:
    raw = values.get(key)
    if raw is None or not raw.strip():
        return default
    try:
        return int(raw.strip())
    except ValueError as exc:
        raise ConfigError(f"{key} must be an integer, got {raw!r}") from exc


def _parse_positive_int(values: Mapping[str, str], key: str, default: int) -> int:
    value = _parse_int(values, key, default)
    if value <= 0:
        raise ConfigError(f"{key} must be positive, got {value}")
    return value


def _parse_positive_float(values: Mapping[str, str], key: str, default: float) -> float:
    raw = values.get(key)
    if raw is None or not raw.strip():
        return default
    try:
        value = float(raw.strip())
    except ValueError as exc:
        raise ConfigError(f"{key} must be a number, got {raw!r}") from exc
    if not math.isfinite(value) or value <= 0.0:
        raise ConfigError(f"{key} must be a positive finite number, got {raw!r}")
    return value


def _parse_reference_clips(
    raw_audio: str,
    raw_text: str,
    project_root: Path,
    label: str,
) -> tuple[ReferenceClip, ...]:
    audio_entries = [item.strip() for item in raw_audio.split(";") if item.strip()]
    if not audio_entries:
        return ()

    text_entries = [item.strip() for item in raw_text.split(";")] if raw_text.strip() else []
    if len(text_entries) > len(audio_entries):
        raise ConfigError(
            f"{label}_REF_TEXT has {len(text_entries)} entries but "
            f"{label}_REF_AUDIO has only {len(audio_entries)}"
        )

    clips: list[ReferenceClip] = []
    for idx, entry in enumerate(audio_entries):
        path = Path(entry)
        if not path.is_absolute():
            path = (project_root / path).resolve()
        text = text_entries[idx] if idx < len(text_entries) else ""
        clips.append(ReferenceClip(audio_path=path, text=text))
    return tuple(clips)


def load_config(
    project_root: Path | None = None,
    env_path: Path | None = None,
    environ: Mapping[str, str] | None = None,
) -> AppConfig:
    """Load application configuration with precedence: `environ` > `.env` > defaults."""
    root = Path(project_root).resolve() if project_root is not None else _default_project_root()
    resolved_env_path = Path(env_path) if env_path is not None else root / ".env"

    merged: dict[str, str] = load_dotenv(resolved_env_path)
    env_source = os.environ if environ is None else environ
    for key, value in env_source.items():
        merged[key] = str(value)

    raw_backend = merged.get("ORDIS_TTS_BACKEND", "mock").strip().lower() or "mock"
    if raw_backend not in _VALID_BACKENDS:
        allowed = ", ".join(sorted(_VALID_BACKENDS))
        raise ConfigError(f"ORDIS_TTS_BACKEND must be one of ({allowed}), got {raw_backend!r}")
    backend: Literal["mock", "fish_speech"] = (
        "fish_speech" if raw_backend == "fish_speech" else "mock"
    )

    raw_presets_path = merged.get("ORDIS_PRESETS_PATH", "").strip()
    if raw_presets_path:
        presets_path = Path(raw_presets_path)
        if not presets_path.is_absolute():
            presets_path = (root / presets_path).resolve()
    else:
        presets_path = (root / "config" / "presets.toml").resolve()

    presets = load_presets(presets_path)
    preset_name = merged.get("ORDIS_DSP_PRESET", "cloned_enhance").strip() or "cloned_enhance"
    if preset_name not in presets:
        available = ", ".join(sorted(presets))
        raise ConfigError(
            f"Unknown ORDIS_DSP_PRESET {preset_name!r}. Available presets: {available}"
        )

    sample_rate = _parse_positive_int(merged, "ORDIS_SAMPLE_RATE", 24000)
    dsp_chunk_size = _parse_positive_int(merged, "ORDIS_DSP_CHUNK_SIZE", 1024)
    dsp_seed = _parse_int(merged, "ORDIS_DSP_SEED", 42)

    host = merged.get("ORDIS_HOST", "127.0.0.1").strip()
    if not host:
        raise ConfigError("ORDIS_HOST must not be empty")

    port = _parse_positive_int(merged, "ORDIS_PORT", 8789)
    if port > 65535:
        raise ConfigError(f"ORDIS_PORT must be <= 65535, got {port}")
    auth_token = merged.get("ORDIS_VOICE_TOKEN", "").strip()

    api_url = merged.get("FISH_SPEECH_API_URL", "http://127.0.0.1:8080/v1/tts").strip()
    if not api_url:
        raise ConfigError("FISH_SPEECH_API_URL must not be empty")
    api_key = merged.get("FISH_SPEECH_API_KEY", "").strip()
    timeout_sec = _parse_positive_float(merged, "FISH_SPEECH_TIMEOUT_SEC", 60.0)
    normal_ref_id = merged.get("FISH_SPEECH_NORMAL_REF_ID", "").strip()
    glitch_ref_id = merged.get("FISH_SPEECH_GLITCH_REF_ID", "").strip()

    normal_references = _parse_reference_clips(
        merged.get("NORMAL_REF_AUDIO", ""),
        merged.get("NORMAL_REF_TEXT", ""),
        root,
        "NORMAL",
    )
    glitch_references = _parse_reference_clips(
        merged.get("GLITCH_REF_AUDIO", ""),
        merged.get("GLITCH_REF_TEXT", ""),
        root,
        "GLITCH",
    )

    fish_speech = FishSpeechConfig(
        api_url=api_url,
        api_key=api_key,
        timeout_sec=timeout_sec,
        normal_ref_id=normal_ref_id,
        glitch_ref_id=glitch_ref_id,
        normal_references=normal_references,
        glitch_references=glitch_references,
    )

    return AppConfig(
        backend=backend,
        preset_name=preset_name,
        sample_rate=sample_rate,
        dsp_chunk_size=dsp_chunk_size,
        dsp_seed=dsp_seed,
        host=host,
        port=port,
        auth_token=auth_token,
        presets_path=presets_path,
        fish_speech=fish_speech,
        presets=presets,
    )


def _reference_errors(
    mode_label: str,
    ref_id: str,
    clips: tuple[ReferenceClip, ...],
) -> list[str]:
    if ref_id.strip():
        return []
    if not clips:
        return [
            (
                f"fish_speech backend requires a {mode_label} reference ID or at least one "
                f"local {mode_label.upper()}_REF_AUDIO clip."
            )
        ]

    errors: list[str] = []
    for clip in clips:
        if not clip.audio_path.is_file():
            errors.append(f"Missing {mode_label} reference audio file: {clip.audio_path}")
        elif clip.audio_path.stat().st_size <= 0:
            errors.append(f"Empty {mode_label} reference audio file (0 bytes): {clip.audio_path}")
    return errors


def _references_ready(ref_id: str, clips: tuple[ReferenceClip, ...]) -> bool:
    return not _reference_errors("ref", ref_id, clips)


def _normalize_gitignore_pattern(pattern: str) -> str:
    return pattern.strip().lstrip("/")


def _gitignore_matches(patterns: set[str], required: str) -> bool:
    norm_required = _normalize_gitignore_pattern(required)
    if norm_required in patterns:
        return True
    return norm_required.endswith("/") and norm_required[:-1] in patterns


def validate_compliance(config: AppConfig, repo_root: Path | None = None) -> list[str]:
    """Validate runtime reference availability and repository copyright safeguards."""
    errors: list[str] = []

    if config.backend == "fish_speech":
        errors.extend(
            _reference_errors(
                "normal",
                config.fish_speech.normal_ref_id,
                config.fish_speech.normal_references,
            )
        )
        errors.extend(
            _reference_errors(
                "glitch",
                config.fish_speech.glitch_ref_id,
                config.fish_speech.glitch_references,
            )
        )

    if repo_root is not None:
        root = Path(repo_root)
        gitignore_path = root / ".gitignore"
        if not gitignore_path.is_file():
            errors.append(f"Missing .gitignore file at {gitignore_path}")
        else:
            entries = {
                _normalize_gitignore_pattern(line)
                for line in gitignore_path.read_text(encoding="utf-8-sig").splitlines()
                if line.strip() and not line.strip().startswith("#")
            }
            for pattern in _REQUIRED_GITIGNORE_PATTERNS:
                if not _gitignore_matches(entries, pattern):
                    errors.append(
                        f".gitignore is missing required compliance pattern: {pattern!r}"
                    )

        for rel_dir in _COMPLIANCE_SCAN_DIRS:
            scan_dir = root / rel_dir
            if not scan_dir.is_dir():
                continue
            for file_path in sorted(scan_dir.rglob("*")):
                if not file_path.is_file():
                    continue
                if "__pycache__" in file_path.parts:
                    continue
                if file_path.suffix.lower() in _FORBIDDEN_REPO_EXTENSIONS:
                    rel_path = file_path.relative_to(root).as_posix()
                    errors.append(
                        f"Forbidden audio or model weight file inside repository: {rel_path}"
                    )

    return errors


def redacted_health_summary(config: AppConfig) -> dict[str, object]:
    """Build a public `/health` payload with secrets and local paths redacted."""
    normal_ready = _references_ready(
        config.fish_speech.normal_ref_id,
        config.fish_speech.normal_references,
    )
    glitch_ready = _references_ready(
        config.fish_speech.glitch_ref_id,
        config.fish_speech.glitch_references,
    )
    ok = True if config.backend == "mock" else (normal_ready and glitch_ready)
    return {
        "ok": ok,
        "service": "ordis-voice",
        "backend": config.backend,
        "preset": config.preset_name,
        "sample_rate": config.sample_rate,
        "api_key_configured": bool(config.fish_speech.api_key.strip()),
        "normal_ref_ready": normal_ready,
        "glitch_ref_ready": glitch_ready,
    }
