"""FastAPI HTTP server exposing synthesis, streaming, presets, and health endpoints."""

from __future__ import annotations

import asyncio
import base64
import hmac
import json
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel

from .config import load_config, redacted_health_summary, validate_compliance
from .models import AppConfig
from .parser import MarkupParseError
from .pipeline import VoicePipeline
from .tts import TTSBackend, TTSError

MAX_SYNTHESIS_TEXT_CHARS = 2000
MAX_CONCURRENT_SYNTHESES = 2
ALLOWED_CORS_ORIGINS = [
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
]
ALLOWED_CORS_ORIGIN_REGEX = r"^https?://(127\.0\.0\.1|localhost)(:\d+)?$"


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
    *,
    auth_token: str | None = None,
    max_text_chars: int = MAX_SYNTHESIS_TEXT_CHARS,
    max_concurrent: int = MAX_CONCURRENT_SYNTHESES,
) -> FastAPI:
    """Create the FastAPI application with strict CORS, auth, limits, and lifecycle."""
    resolved_config = load_config() if config is None else config
    resolved_token = (
        os.environ.get("ORDIS_VOICE_TOKEN", "").strip()
        if auth_token is None
        else auth_token.strip()
    )
    resolved_max_chars = max(1, int(max_text_chars))
    synth_semaphore = asyncio.Semaphore(max(1, int(max_concurrent)))
    pipeline = VoicePipeline(resolved_config, backend=backend)

    def _require_bearer_token(authorization: str | None = Header(default=None)) -> None:
        if not resolved_token:
            return
        if not authorization or not authorization.startswith("Bearer "):
            raise HTTPException(
                status_code=401,
                detail="Missing or invalid Bearer token",
                headers={"WWW-Authenticate": "Bearer"},
            )
        provided = authorization[7:].strip()
        if not provided or not hmac.compare_digest(provided, resolved_token):
            raise HTTPException(
                status_code=401,
                detail="Invalid Bearer token",
                headers={"WWW-Authenticate": "Bearer"},
            )

    def _validate_text_length(text: str) -> None:
        if len(text) > resolved_max_chars:
            raise HTTPException(
                status_code=400,
                detail=f"Text exceeds maximum length of {resolved_max_chars} characters",
            )

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        try:
            yield
        finally:
            await pipeline.aclose()

    app = FastAPI(title="ordis-voice", version="0.1.0", lifespan=lifespan)
    app.state.config = resolved_config
    app.state.pipeline = pipeline
    app.state.synth_semaphore = synth_semaphore

    app.add_middleware(
        CORSMiddleware,
        allow_origins=ALLOWED_CORS_ORIGINS,
        allow_origin_regex=ALLOWED_CORS_ORIGIN_REGEX,
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
        expose_headers=[
            "X-Ordis-Backend",
            "X-Ordis-Preset",
            "X-Ordis-Sample-Rate",
            "X-Ordis-Cache",
        ],
    )

    @app.get("/health")
    async def health() -> dict[str, object]:
        summary = redacted_health_summary(resolved_config)
        issues = validate_compliance(resolved_config)
        summary["compliance_ok"] = len(issues) == 0
        summary["compliance_issue_count"] = len(issues)
        summary["auth_required"] = bool(resolved_token)
        summary["max_text_chars"] = resolved_max_chars
        summary["cache"] = pipeline.cache_stats()
        return summary

    @app.get("/api/presets", dependencies=[Depends(_require_bearer_token)])
    async def list_presets() -> dict[str, object]:
        return {
            "default": resolved_config.preset_name,
            "presets": [
                {"name": preset.name, "description": preset.description}
                for preset in resolved_config.presets.values()
            ],
        }

    @app.post("/api/synthesize", dependencies=[Depends(_require_bearer_token)])
    async def synthesize(req: SynthesizeRequest) -> Response:
        _validate_text_length(req.text)
        hits_before = pipeline.cache_stats()["hits"]
        try:
            preset = resolved_config.get_preset(req.preset)
            async with synth_semaphore:
                wav_bytes = await pipeline.synthesize_wav(
                    req.text,
                    preset_name=preset.name,
                    strict_markup=req.strict,
                )
        except (MarkupParseError, KeyError, ValueError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except TTSError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc

        cache_status = "HIT" if pipeline.cache_stats()["hits"] > hits_before else "MISS"
        return Response(
            content=wav_bytes,
            media_type="audio/wav",
            headers={
                "X-Ordis-Backend": pipeline.backend.name,
                "X-Ordis-Preset": preset.name,
                "X-Ordis-Sample-Rate": str(resolved_config.sample_rate),
                "X-Ordis-Cache": cache_status,
            },
        )

    @app.post("/api/synthesize/stream", dependencies=[Depends(_require_bearer_token)])
    async def synthesize_stream(req: StreamSynthesizeRequest) -> StreamingResponse:
        _validate_text_length(req.text)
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
            async with synth_semaphore:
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
