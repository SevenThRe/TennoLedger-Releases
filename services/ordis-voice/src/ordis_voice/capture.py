"""Windows per-process WASAPI audio capture and streaming VAD utterance splitter."""

from __future__ import annotations

import csv
import io
import math
import subprocess
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

import numpy as np
import soundfile as sf

from .dsp.stitcher import resample_audio
from .models import AudioBuffer


class CaptureError(RuntimeError):
    """Raised when process discovery or audio capture fails."""


@dataclass(frozen=True, slots=True)
class CapturedClip:
    index: int
    path: Path
    sample_rate: int
    duration_sec: float
    peak_db: float
    rms_db: float


class PcmChunkSource(Protocol):
    """Minimal byte-stream interface satisfied by `proctap.ProcessAudioCapture`."""

    def start(self) -> None: ...

    def stop(self) -> None: ...

    def read(self, timeout: float = 1.0) -> bytes | None: ...


def parse_tasklist_csv(csv_text: str, process_name: str) -> list[int]:
    """Extract matching PIDs (case-insensitive) from Windows `tasklist /FO CSV /NH` output."""
    target = process_name.strip().lower()
    if not target:
        return []
    pids: list[int] = []
    reader = csv.reader(io.StringIO(csv_text))
    for row in reader:
        if len(row) < 2:
            continue
        name = row[0].strip().lower()
        if name == target or (not target.endswith(".exe") and name == f"{target}.exe"):
            try:
                pids.append(int(row[1].strip()))
            except ValueError:
                continue
    return pids


def find_process_pid(
    process_name: str = "Warframe.x64.exe",
    *,
    wait: bool = False,
    poll_interval_sec: float = 1.0,
    timeout_sec: float = 0.0,
) -> int:
    """Locate a running process PID by executable name on Windows."""
    if sys.platform != "win32":
        raise CaptureError("Per-process WASAPI recording is currently supported on Windows only")

    deadline = time.monotonic() + timeout_sec if timeout_sec > 0.0 else None
    while True:
        proc = subprocess.run(
            ["tasklist", "/FO", "CSV", "/NH"],
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode != 0:
            raise CaptureError(f"Failed to enumerate Windows processes: {proc.stderr.strip()}")
        pids = parse_tasklist_csv(proc.stdout, process_name)
        if pids:
            return pids[0]
        if not wait:
            raise CaptureError(
                f"Process '{process_name}' is not running. Launch the game first or pass --wait."
            )
        if deadline is not None and time.monotonic() >= deadline:
            raise CaptureError(f"Timed out waiting for process '{process_name}'")
        time.sleep(max(0.1, poll_interval_sec))


class UtteranceSegmenter:
    """Stateful streaming RMS-based voice activity segmenter with pre-roll buffer."""

    def __init__(
        self,
        sample_rate: int,
        *,
        threshold_db: float = -40.0,
        silence_ms: float = 650.0,
        pre_roll_ms: float = 180.0,
        min_duration_sec: float = 0.6,
        max_duration_sec: float = 20.0,
        frame_ms: float = 20.0,
    ) -> None:
        if sample_rate <= 0:
            raise ValueError(f"sample_rate must be positive, got {sample_rate}")
        if min_duration_sec <= 0.0 or max_duration_sec <= min_duration_sec:
            raise ValueError("Expected 0 < min_duration_sec < max_duration_sec")

        self._sample_rate = int(sample_rate)
        self._threshold_lin = 10.0 ** (threshold_db / 20.0)
        self._frame_len = max(1, round(frame_ms * self._sample_rate / 1000.0))
        self._silence_frames = max(1, round(silence_ms / frame_ms))
        self._pre_roll_frames = max(0, round(pre_roll_ms / frame_ms))
        self._min_samples = max(1, round(min_duration_sec * self._sample_rate))
        self._max_samples = max(self._min_samples, round(max_duration_sec * self._sample_rate))

        self._pending = np.empty(0, dtype=np.float32)
        self._pre_roll: list[np.ndarray] = []
        self._active_frames: list[np.ndarray] = []
        self._active_samples = 0
        self._in_speech = False
        self._trailing_silent = 0

    def _finalize_utterance(self, *, trim_trailing_silence: bool) -> np.ndarray | None:
        if not self._active_frames:
            self._reset_active()
            return None

        frames = self._active_frames
        if trim_trailing_silence and self._trailing_silent > 2:
            keep_tail = min(2, self._trailing_silent)
            cut = self._trailing_silent - keep_tail
            frames = frames[:-cut] if cut < len(frames) else frames

        audio = np.concatenate(frames).astype(np.float32, copy=False)
        self._reset_active()
        if audio.size < self._min_samples:
            return None
        return np.ascontiguousarray(audio, dtype=np.float32)

    def _reset_active(self) -> None:
        self._active_frames = []
        self._active_samples = 0
        self._in_speech = False
        self._trailing_silent = 0

    def push(self, mono_chunk: np.ndarray) -> list[np.ndarray]:
        """Feed a mono float32 chunk and return any completed utterances."""
        arr = np.asarray(mono_chunk, dtype=np.float32)
        if arr.ndim != 1:
            raise ValueError(f"Expected 1D mono array, got shape {arr.shape}")
        if arr.size == 0:
            return []

        buf = np.concatenate([self._pending, arr]) if self._pending.size > 0 else arr
        completed: list[np.ndarray] = []
        flen = self._frame_len
        pos = 0
        limit = buf.size - (buf.size % flen)

        while pos < limit:
            frame = buf[pos : pos + flen]
            pos += flen
            rms = math.sqrt(float(np.mean(frame.astype(np.float64) ** 2)))
            is_voiced = rms >= self._threshold_lin

            if not self._in_speech:
                if is_voiced:
                    self._in_speech = True
                    self._trailing_silent = 0
                    self._active_frames = [*self._pre_roll, frame]
                    self._active_samples = sum(f.size for f in self._active_frames)
                    self._pre_roll = []
                else:
                    if self._pre_roll_frames > 0:
                        self._pre_roll.append(frame)
                        if len(self._pre_roll) > self._pre_roll_frames:
                            self._pre_roll.pop(0)
            else:
                self._active_frames.append(frame)
                self._active_samples += frame.size
                if is_voiced:
                    self._trailing_silent = 0
                else:
                    self._trailing_silent += 1

                if self._trailing_silent >= self._silence_frames:
                    clip = self._finalize_utterance(trim_trailing_silence=True)
                    if clip is not None:
                        completed.append(clip)
                elif self._active_samples >= self._max_samples:
                    clip = self._finalize_utterance(trim_trailing_silence=False)
                    if clip is not None:
                        completed.append(clip)

        self._pending = np.ascontiguousarray(buf[limit:], dtype=np.float32)
        return completed

    def flush(self) -> np.ndarray | None:
        """Emit any in-progress utterance at end-of-stream."""
        if self._pending.size > 0 and self._in_speech:
            self._active_frames.append(self._pending)
            self._active_samples += self._pending.size
        self._pending = np.empty(0, dtype=np.float32)
        return self._finalize_utterance(trim_trailing_silence=True)


def pcm_bytes_to_mono_float32(raw_bytes: bytes, channels: int = 2) -> np.ndarray:
    """Convert interleaved float32 PCM bytes (from `proctap`) into mono float32."""
    if not raw_bytes:
        return np.empty(0, dtype=np.float32)
    stride = 4 * channels
    usable = len(raw_bytes) - (len(raw_bytes) % stride)
    if usable <= 0:
        return np.empty(0, dtype=np.float32)
    arr = np.frombuffer(raw_bytes[:usable], dtype=np.float32)
    if channels == 1:
        return np.ascontiguousarray(arr, dtype=np.float32)
    stereo = arr.reshape(-1, channels)
    return np.ascontiguousarray(stereo.mean(axis=1, dtype=np.float32), dtype=np.float32)


def _save_clip(
    samples: np.ndarray,
    source_sample_rate: int,
    output_dir: Path,
    prefix: str,
    index: int,
    target_sample_rate: int,
) -> CapturedClip:
    buf = AudioBuffer(samples=samples, sample_rate=source_sample_rate)
    if target_sample_rate != source_sample_rate:
        buf = resample_audio(buf, target_sample_rate)

    # Remove tiny DC offset that can exist in loopback captures.
    clean = buf.samples - float(np.mean(buf.samples, dtype=np.float64))
    clean = np.clip(clean, -1.0, 1.0).astype(np.float32, copy=False)

    peak = float(np.max(np.abs(clean))) if clean.size > 0 else 0.0
    rms = math.sqrt(float(np.mean(clean.astype(np.float64) ** 2))) if clean.size > 0 else 0.0
    peak_db = 20.0 * math.log10(max(peak, 1e-12))
    rms_db = 20.0 * math.log10(max(rms, 1e-12))

    output_dir.mkdir(parents=True, exist_ok=True)
    path = output_dir / f"{prefix}_{index:03d}.wav"
    sf.write(path, clean, buf.sample_rate, subtype="PCM_16")
    return CapturedClip(
        index=index,
        path=path,
        sample_rate=buf.sample_rate,
        duration_sec=clean.size / float(buf.sample_rate),
        peak_db=peak_db,
        rms_db=rms_db,
    )


def _next_clip_index(output_dir: Path, prefix: str) -> int:
    if not output_dir.exists():
        return 1
    highest = 0
    for path in output_dir.glob(f"{prefix}_*.wav"):
        stem = path.stem[len(prefix) + 1 :]
        if stem.isdigit():
            highest = max(highest, int(stem))
    return highest + 1


def split_audio_file(
    input_path: Path,
    output_dir: Path,
    *,
    prefix: str = "clip",
    target_sample_rate: int = 44100,
    threshold_db: float = -40.0,
    silence_ms: float = 650.0,
    min_duration_sec: float = 0.6,
    max_duration_sec: float = 20.0,
) -> list[CapturedClip]:
    """Split an existing `.wav`/`.ogg`/`.flac` recording into clean single-utterance WAV files."""
    path = Path(input_path)
    if not path.is_file():
        raise FileNotFoundError(f"Audio file not found: {path}")

    data, src_sr = sf.read(path, dtype="float32")
    arr = np.asarray(data, dtype=np.float32)
    if arr.ndim == 2:
        arr = arr.mean(axis=1, dtype=np.float32)

    segmenter = UtteranceSegmenter(
        int(src_sr),
        threshold_db=threshold_db,
        silence_ms=silence_ms,
        min_duration_sec=min_duration_sec,
        max_duration_sec=max_duration_sec,
    )
    clips: list[CapturedClip] = []
    next_idx = _next_clip_index(output_dir, prefix)

    chunk_size = max(1024, int(src_sr // 4))
    for start in range(0, arr.size, chunk_size):
        for utt in segmenter.push(arr[start : start + chunk_size]):
            clips.append(
                _save_clip(utt, int(src_sr), output_dir, prefix, next_idx, target_sample_rate)
            )
            next_idx += 1

    trailing = segmenter.flush()
    if trailing is not None:
        clips.append(
            _save_clip(trailing, int(src_sr), output_dir, prefix, next_idx, target_sample_rate)
        )
    return clips


def _default_proctap_source(pid: int) -> tuple[PcmChunkSource, int, int]:
    try:
        import proctap
    except ImportError as exc:
        raise CaptureError(
            "proc-tap is not installed. Run `uv sync` on Windows to enable process recording."
        ) from exc

    tap = proctap.ProcessAudioCapture(pid=pid, resample_quality="best")
    return tap, int(proctap.STANDARD_SAMPLE_RATE), int(proctap.STANDARD_CHANNELS)


def record_process_audio(
    pid: int,
    output_dir: Path,
    *,
    prefix: str = "zh",
    target_sample_rate: int = 44100,
    threshold_db: float = -40.0,
    silence_ms: float = 650.0,
    min_duration_sec: float = 0.6,
    max_duration_sec: float = 20.0,
    duration_sec: float = 0.0,
    on_clip: Callable[[CapturedClip], None] | None = None,
    source_factory: Callable[[int], tuple[PcmChunkSource, int, int]] | None = None,
) -> list[CapturedClip]:
    """Capture audio exclusively from `pid` via WASAPI Process Loopback and auto-split utterances."""
    if pid <= 0:
        raise CaptureError(f"PID must be positive, got {pid}")

    factory = source_factory or _default_proctap_source
    source, src_sr, channels = factory(pid)
    segmenter = UtteranceSegmenter(
        src_sr,
        threshold_db=threshold_db,
        silence_ms=silence_ms,
        min_duration_sec=min_duration_sec,
        max_duration_sec=max_duration_sec,
    )
    clips: list[CapturedClip] = []
    next_idx = _next_clip_index(output_dir, prefix)
    deadline = time.monotonic() + duration_sec if duration_sec > 0.0 else None

    source.start()
    try:
        while True:
            if deadline is not None and time.monotonic() >= deadline:
                break
            raw = source.read(timeout=0.2)
            if raw is None:
                continue
            mono = pcm_bytes_to_mono_float32(raw, channels=channels)
            for utt in segmenter.push(mono):
                clip = _save_clip(
                    utt,
                    src_sr,
                    output_dir,
                    prefix,
                    next_idx,
                    target_sample_rate,
                )
                clips.append(clip)
                next_idx += 1
                if on_clip is not None:
                    on_clip(clip)
    except KeyboardInterrupt:
        pass
    finally:
        source.stop()

    trailing = segmenter.flush()
    if trailing is not None:
        clip = _save_clip(
            trailing,
            src_sr,
            output_dir,
            prefix,
            next_idx,
            target_sample_rate,
        )
        clips.append(clip)
        if on_clip is not None:
            on_clip(clip)

    return clips


__all__ = [
    "CaptureError",
    "CapturedClip",
    "PcmChunkSource",
    "UtteranceSegmenter",
    "find_process_pid",
    "parse_tasklist_csv",
    "pcm_bytes_to_mono_float32",
    "record_process_audio",
    "split_audio_file",
]
