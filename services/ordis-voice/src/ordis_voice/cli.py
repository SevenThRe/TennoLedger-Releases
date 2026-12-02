"""Minimalist CLI for synthesis, HTTP serving, reference prep, and compliance checks."""

from __future__ import annotations

import argparse
import asyncio
import sys
from collections.abc import Sequence
from dataclasses import replace
from pathlib import Path

import uvicorn

from .capture import (
    CapturedClip,
    CaptureError,
    find_process_pid,
    record_process_audio,
    split_audio_file,
)
from .config import ConfigError, load_config, validate_compliance
from .dsp import encode_wav_bytes
from .models import AppConfig
from .parser import MarkupParseError
from .pipeline import VoicePipeline
from .prep_ref import prepare_reference_audio
from .server import create_app
from .tts import TTSError


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="ordis-voice")
    subparsers = parser.add_subparsers(dest="command", required=True)

    synth_cmd = subparsers.add_parser("synth", help="Synthesize markup text to a WAV file.")
    synth_cmd.add_argument("text", help="Input text supporting <glitch> tags.")
    synth_cmd.add_argument("-o", "--output", required=True, type=Path, help="Output WAV path.")
    synth_cmd.add_argument(
        "--backend",
        choices=("mock", "fish_speech"),
        default=None,
        help="Override TTS backend.",
    )
    synth_cmd.add_argument("--preset", default=None, help="Override DSP preset name.")
    synth_cmd.add_argument("--strict", action="store_true", help="Enable strict markup parsing.")

    serve_cmd = subparsers.add_parser("serve", help="Run the local HTTP synthesis server.")
    serve_cmd.add_argument("--host", default=None, help="Bind host.")
    serve_cmd.add_argument("--port", type=int, default=None, help="Bind port.")
    serve_cmd.add_argument(
        "--backend",
        choices=("mock", "fish_speech"),
        default=None,
        help="Override TTS backend.",
    )
    serve_cmd.add_argument("--preset", default=None, help="Override DSP preset name.")

    prep_cmd = subparsers.add_parser("prep-ref", help="Prepare local reference audio WAV.")
    prep_cmd.add_argument(
        "--inputs",
        nargs="+",
        required=True,
        type=Path,
        help="Input audio files.",
    )
    prep_cmd.add_argument("-o", "--output", required=True, type=Path, help="Output WAV path.")
    prep_cmd.add_argument("--sample-rate", type=int, default=24000, help="Target sample rate.")
    prep_cmd.add_argument("--gap-ms", type=float, default=180.0, help="Silence gap in ms.")

    check_cmd = subparsers.add_parser("check", help="Validate config and repository compliance.")
    check_cmd.add_argument("--root", type=Path, default=None, help="Project root directory.")

    rec_cmd = subparsers.add_parser(
        "record",
        help="Capture single-process Windows audio (e.g. Warframe.x64.exe) and auto-split WAVs.",
    )
    rec_cmd.add_argument("--process", default="Warframe.x64.exe", help="Target process name.")
    rec_cmd.add_argument("--pid", type=int, default=None, help="Target PID (overrides --process).")
    rec_cmd.add_argument(
        "--out-dir",
        type=Path,
        default=Path("voices/raw/captured"),
        help="Output directory for auto-split WAV clips (gitignored).",
    )
    rec_cmd.add_argument("--prefix", default="zh", help="Output filename prefix.")
    rec_cmd.add_argument("--sample-rate", type=int, default=44100, help="Output WAV sample rate.")
    rec_cmd.add_argument(
        "--threshold-db",
        type=float,
        default=-40.0,
        help="Voice activity RMS threshold in dBFS.",
    )
    rec_cmd.add_argument(
        "--silence-ms",
        type=float,
        default=650.0,
        help="Trailing silence in ms before ending a clip.",
    )
    rec_cmd.add_argument("--min-sec", type=float, default=0.6, help="Minimum clip duration (s).")
    rec_cmd.add_argument(
        "--duration",
        type=float,
        default=0.0,
        help="Stop after N seconds (0 = until Ctrl+C).",
    )
    rec_cmd.add_argument(
        "--wait",
        action="store_true",
        help="Wait until target process starts before capturing.",
    )

    split_cmd = subparsers.add_parser(
        "split",
        help="Split an existing audio recording into clean single-utterance WAV clips.",
    )
    split_cmd.add_argument("input", type=Path, help="Input recording (.wav/.ogg/.flac).")
    split_cmd.add_argument(
        "--out-dir",
        type=Path,
        default=Path("voices/raw/captured"),
        help="Output directory for split clips.",
    )
    split_cmd.add_argument("--prefix", default="clip", help="Output filename prefix.")
    split_cmd.add_argument("--sample-rate", type=int, default=44100, help="Output WAV sample rate.")
    split_cmd.add_argument("--threshold-db", type=float, default=-40.0, help="VAD threshold dBFS.")
    split_cmd.add_argument("--silence-ms", type=float, default=650.0, help="Split silence ms.")
    split_cmd.add_argument("--min-sec", type=float, default=0.6, help="Minimum clip duration (s).")

    return parser


def _apply_overrides(
    config: AppConfig,
    *,
    backend: str | None = None,
    preset: str | None = None,
    host: str | None = None,
    port: int | None = None,
) -> AppConfig:
    updated = config
    if backend is not None:
        if backend == "mock":
            updated = replace(updated, backend="mock")
        elif backend == "fish_speech":
            updated = replace(updated, backend="fish_speech")
        else:
            raise ConfigError(f"Unsupported backend: {backend!r}")
    if preset is not None:
        updated.get_preset(preset)
        updated = replace(updated, preset_name=preset)
    if host is not None:
        stripped_host = host.strip()
        if not stripped_host:
            raise ConfigError("Host must not be empty")
        updated = replace(updated, host=stripped_host)
    if port is not None:
        if not 1 <= port <= 65535:
            raise ConfigError(f"Port must be in [1, 65535], got {port}")
        updated = replace(updated, port=port)
    return updated


async def _run_synth(config: AppConfig, text: str, strict: bool) -> tuple[bytes, float, int]:
    async with VoicePipeline(config) as pipeline:
        buf = await pipeline.synthesize(text, preset_name=config.preset_name, strict_markup=strict)
        return encode_wav_bytes(buf), buf.duration_sec, buf.sample_rate


def _cmd_synth(args: argparse.Namespace) -> int:
    config = _apply_overrides(load_config(), backend=args.backend, preset=args.preset)
    wav_bytes, duration_sec, sample_rate = asyncio.run(_run_synth(config, args.text, args.strict))
    output_path: Path = args.output
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_bytes(wav_bytes)
    print(
        f"wrote {output_path} duration={duration_sec:.2f}s sr={sample_rate} "
        f"backend={config.backend} preset={config.preset_name}"
    )
    return 0


def _cmd_serve(args: argparse.Namespace) -> int:
    config = _apply_overrides(
        load_config(),
        backend=args.backend,
        preset=args.preset,
        host=args.host,
        port=args.port,
    )
    app = create_app(config)
    uvicorn.run(app, host=config.host, port=config.port)
    return 0


def _cmd_prep_ref(args: argparse.Namespace) -> int:
    report = prepare_reference_audio(
        args.inputs,
        args.output,
        target_sample_rate=args.sample_rate,
        gap_ms=args.gap_ms,
    )
    print(
        f"wrote {report.output_path} inputs={report.input_count} "
        f"duration={report.duration_sec:.2f}s sr={report.sample_rate} "
        f"peak={report.peak_db:.1f}dBFS rms={report.rms_db:.1f}dBFS"
    )
    for warning in report.warnings:
        print(f"warn: {warning}", file=sys.stderr)
    return 0


def _resolve_check_root(config: AppConfig, explicit_root: Path | None) -> Path:
    if explicit_root is not None:
        return explicit_root.resolve()
    candidate = config.presets_path.parent.parent
    if (candidate / ".gitignore").is_file():
        return candidate
    return Path.cwd()


def _cmd_check(args: argparse.Namespace) -> int:
    config = load_config(project_root=args.root)
    repo_root = _resolve_check_root(config, args.root)
    issues = validate_compliance(config, repo_root=repo_root)
    if issues:
        for issue in issues:
            print(f"issue: {issue}", file=sys.stderr)
        return 1
    print(
        f"ok backend={config.backend} preset={config.preset_name} "
        f"sample_rate={config.sample_rate} root={repo_root}"
    )
    return 0


def _print_clip(clip: CapturedClip) -> None:
    print(
        f"saved {clip.path} duration={clip.duration_sec:.2f}s sr={clip.sample_rate} "
        f"peak={clip.peak_db:.1f}dBFS rms={clip.rms_db:.1f}dBFS",
        flush=True,
    )


def _cmd_record(args: argparse.Namespace) -> int:
    pid = args.pid if args.pid is not None else find_process_pid(args.process, wait=args.wait)
    print(
        f"recording pid={pid} process={args.process} out={args.out_dir} "
        f"sr={args.sample_rate} (Ctrl+C to stop)",
        flush=True,
    )
    clips = record_process_audio(
        pid,
        args.out_dir,
        prefix=args.prefix,
        target_sample_rate=args.sample_rate,
        threshold_db=args.threshold_db,
        silence_ms=args.silence_ms,
        min_duration_sec=args.min_sec,
        duration_sec=args.duration,
        on_clip=_print_clip,
    )
    print(f"done clips={len(clips)} dir={args.out_dir}")
    return 0


def _cmd_split(args: argparse.Namespace) -> int:
    clips = split_audio_file(
        args.input,
        args.out_dir,
        prefix=args.prefix,
        target_sample_rate=args.sample_rate,
        threshold_db=args.threshold_db,
        silence_ms=args.silence_ms,
        min_duration_sec=args.min_sec,
    )
    for clip in clips:
        _print_clip(clip)
    print(f"done clips={len(clips)} dir={args.out_dir}")
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entry point returning an integer exit code."""
    parser = _build_parser()
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:
        return exc.code if isinstance(exc.code, int) else 1

    try:
        if args.command == "synth":
            return _cmd_synth(args)
        if args.command == "serve":
            return _cmd_serve(args)
        if args.command == "prep-ref":
            return _cmd_prep_ref(args)
        if args.command == "check":
            return _cmd_check(args)
        if args.command == "record":
            return _cmd_record(args)
        if args.command == "split":
            return _cmd_split(args)
    except (
        CaptureError,
        ConfigError,
        MarkupParseError,
        TTSError,
        FileNotFoundError,
        KeyError,
        ValueError,
        OSError,
    ) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    print(f"error: unknown command {args.command!r}", file=sys.stderr)
    return 2
