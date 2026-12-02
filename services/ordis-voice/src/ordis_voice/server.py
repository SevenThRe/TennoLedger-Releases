"""FastAPI HTTP server exposing synthesis, streaming, presets, and health endpoints."""

from __future__ import annotations

import base64
import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel

from .config import load_config, redacted_health_summary, validate_compliance
from .models import AppConfig
from .parser import MarkupParseError
from .pipeline import VoicePipeline
from .tts import TTSBackend, TTSError


class SynthesizeRequest(BaseModel):
    text: str
    preset: str | None = None
    strict: bool = False


class StreamSynthesizeRequest(BaseModel):
    text: str
    preset: str | None = None
    strict: bool = False
    max_chars: int = 80


def create_app(
    config: AppConfig | None = None,
    backend: TTSBackend | None = None,
) -> FastAPI:
    """Create the FastAPI application with CORS and managed pipeline lifecycle."""
    resolved_config = load_config() if config is None else config
    pipeline = VoicePipeline(resolved_config, backend=backend)

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        try:
            yield
        finally:
            await pipeline.aclose()

    app = FastAPI(title="ordis-voice", version="0.1.0", lifespan=lifespan)
    app.state.config = resolved_config
    app.state.pipeline = pipeline

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-Ordis-Backend", "X-Ordis-Preset", "X-Ordis-Sample-Rate"],
    )

    @app.get("/health")
    async def health() -> dict[str, object]:
        summary = redacted_health_summary(resolved_config)
        issues = validate_compliance(resolved_config)
        summary["compliance_ok"] = len(issues) == 0
        summary["compliance_issue_count"] = len(issues)
        return summary

    @app.get("/api/presets")
    async def list_presets() -> dict[str, object]:
        return {
            "default": resolved_config.preset_name,
            "presets": [
                {"name": preset.name, "description": preset.description}
                for preset in resolved_config.presets.values()
            ],
        }

    @app.post("/api/synthesize")
    async def synthesize(req: SynthesizeRequest) -> Response:
        try:
            preset = resolved_config.get_preset(req.preset)
            wav_bytes = await pipeline.synthesize_wav(
                req.text,
                preset_name=preset.name,
                strict_markup=req.strict,
            )
        except (MarkupParseError, KeyError, ValueError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except TTSError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc

        return Response(
            content=wav_bytes,
            media_type="audio/wav",
            headers={
                "X-Ordis-Backend": pipeline.backend.name,
                "X-Ordis-Preset": preset.name,
                "X-Ordis-Sample-Rate": str(resolved_config.sample_rate),
            },
        )

    @app.post("/api/synthesize/stream")
    async def synthesize_stream(req: StreamSynthesizeRequest) -> StreamingResponse:
        try:
            preset, _chunks = pipeline.prepare_stream_segments(
                req.text,
                preset_name=req.preset,
                strict_markup=req.strict,
                max_chars=req.max_chars,
            )
        except (MarkupParseError, KeyError, ValueError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        async def ndjson_stream() -> AsyncIterator[str]:
            async for frame in pipeline.synthesize_stream(
                req.text,
                preset_name=preset.name,
                strict_markup=req.strict,
                max_chars=req.max_chars,
            ):
                payload = {
                    "index": frame.index,
                    "mode": frame.mode.value,
                    "text": frame.text,
                    "sample_rate": frame.sample_rate,
                    "duration_sec": round(frame.duration_sec, 6),
                    "is_transition": frame.is_transition,
                    "audio_wav_b64": base64.b64encode(frame.wav_bytes).decode("ascii"),
                }
                yield json.dumps(payload, ensure_ascii=False) + "\n"

        return StreamingResponse(
            ndjson_stream(),
            media_type="application/x-ndjson",
            headers={
                "X-Ordis-Backend": pipeline.backend.name,
                "X-Ordis-Preset": preset.name,
                "X-Ordis-Sample-Rate": str(resolved_config.sample_rate),
            },
        )

    return app
