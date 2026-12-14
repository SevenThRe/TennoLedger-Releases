"""FastAPI HTTP server exposing synthesis, streaming, presets, and health endpoints."""

from __future__ import annotations

import asyncio
import base64
import hmac
import json
import re
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field
from starlette.datastructures import Headers
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .config import load_config, redacted_health_summary, validate_compliance
from .models import AppConfig
from .parser import MarkupParseError
from .pipeline import SynthesisStreamFrame, VoicePipeline
from .tts import TTSBackend, TTSError

MAX_SYNTHESIS_TEXT_CHARS = 2000
MAX_CONCURRENT_SYNTHESES = 2
MAX_REQUEST_BODY_BYTES = 64 * 1024
ALLOWED_CORS_ORIGINS = [
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
]
ALLOWED_CORS_ORIGIN_REGEX = r"^https?://(127\.0\.0\.1|localhost)(:\d+)?$"

_URI_RE = re.compile(r"""(?i)\b(?:https?|wss?|socks5h?|socks4a?|file)://[^\s"'<>)\]]+""")
_AUTH_SCHEME_RE = re.compile(r"""(?i)\b(Bearer|Basic|Token|ApiKey|JWT)\s+[A-Za-z0-9._~+/=-]{4,}""")
_KV_SECRET_RE = re.compile(
    r"""(?i)\b(authorization|proxy[-_]?authorization|x-api-key|x-goog-api-key|x-auth-token|api[-_]?key|api_token|auth_token|access_token|refresh_token|client_secret|secret|password|token|key)\s*[:=]\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;'"<>)\]]+)"""
)
_KEY_PREFIX_RE = re.compile(
    r"""\b(?:sk-(?:ant-|proj-|svcacct-)?[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{12,}|(?:sk_|gsk_|xai-|hf_|ghp_|gho_|github_pat_|tvly-)[A-Za-z0-9_-]{8,})\b"""
)
_WIN_PATH_RE = re.compile(r"""(?:[A-Za-z]:[\\/][^\s"'<>)\]]+|\\\\[^\s"'<>)\]]+)""")
_POSIX_PATH_RE = re.compile(r"""(?<![A-Za-z0-9_.:])/(?:[A-Za-z0-9._-]+/)+[A-Za-z0-9._-]+""")


def _redact_tts_error_detail(raw: str, config: AppConfig, auth_token: str = "") -> str:
    text = raw
    for secret in (config.fish_speech.api_key.strip(), auth_token.strip()):
        if secret:
            text = text.replace(secret, "[REDACTED]")
    api_url = config.fish_speech.api_url.strip()
    if api_url:
        text = text.replace(api_url, "[REDACTED_URL]")
    text = _URI_RE.sub("[REDACTED_URL]", text)
    text = _AUTH_SCHEME_RE.sub(r"\1 [REDACTED]", text)
    text = _KV_SECRET_RE.sub(r"\1=[REDACTED]", text)
    text = _KEY_PREFIX_RE.sub("[REDACTED]", text)
    text = _WIN_PATH_RE.sub("[REDACTED_PATH]", text)
    text = _POSIX_PATH_RE.sub("[REDACTED_PATH]", text)
    return text


class _BodySizeLimitMiddleware:
    """Enforce a hard byte limit on HTTP request bodies before JSON parsing."""

    def __init__(self, app: ASGIApp, max_bytes: int = MAX_REQUEST_BODY_BYTES) -> None:
        self.app = app
        self.max_bytes = max(1, int(max_bytes))

    async def _send_too_large(self, scope: Scope, receive: Receive, send: Send) -> None:
        response = JSONResponse(
            status_code=413,
            content={"detail": f"Request body exceeds maximum size of {self.max_bytes} bytes"},
        )
        await response(scope, receive, send)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = Headers(scope=scope)
        content_length = headers.get("content-length")
        if content_length is not None:
            try:
                if int(content_length) > self.max_bytes:
                    await self._send_too_large(scope, receive, send)
                    return
            except ValueError:
                pass

        method = scope.get("method", "GET")
        if (
            method in {"GET", "HEAD", "OPTIONS"}
            and content_length is None
            and "transfer-encoding" not in headers
        ):
            await self.app(scope, receive, send)
            return

        received = 0
        chunks: list[bytes] = []
        more_body = True
        while more_body:
            message = await receive()
            msg_type = message.get("type")
            if msg_type == "http.disconnect":
                return
            if msg_type != "http.request":
                continue
            chunk = message.get("body", b"")
            if chunk:
                received += len(chunk)
                if received > self.max_bytes:
                    await self._send_too_large(scope, receive, send)
                    return
                chunks.append(chunk)
            more_body = bool(message.get("more_body", False))

        full_body = b"".join(chunks)
        body_replayed = False

        async def replay_receive() -> Message:
            nonlocal body_replayed
            if not body_replayed:
                body_replayed = True
                return {"type": "http.request", "body": full_body, "more_body": False}
            return await receive()

        await self.app(scope, replay_receive, send)


class SynthesizeRequest(BaseModel):
    text: str
    preset: str | None = None
    strict: bool = False


class StreamSynthesizeRequest(BaseModel):
    text: str
    preset: str | None = None
    strict: bool = False
    max_chars: int = Field(default=80, ge=16, le=500)


def create_app(
    config: AppConfig | None = None,
    backend: TTSBackend | None = None,
    *,
    auth_token: str | None = None,
    max_text_chars: int = MAX_SYNTHESIS_TEXT_CHARS,
    max_concurrent: int = MAX_CONCURRENT_SYNTHESES,
    max_request_body_bytes: int = MAX_REQUEST_BODY_BYTES,
) -> FastAPI:
    """Create the FastAPI application with strict CORS, auth, limits, and lifecycle."""
    resolved_config = load_config() if config is None else config
    resolved_token = (
        resolved_config.auth_token.strip()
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
        if not provided or not hmac.compare_digest(
            provided.encode("utf-8"), resolved_token.encode("utf-8")
        ):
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

    app.add_middleware(_BodySizeLimitMiddleware, max_bytes=max_request_body_bytes)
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
        try:
            preset = resolved_config.get_preset(req.preset)
            cached_wav = pipeline.get_cached_wav(
                req.text,
                preset_name=preset.name,
                strict_markup=req.strict,
            )
            if cached_wav is not None:
                wav_bytes, cache_hit = cached_wav, True
            else:
                async with synth_semaphore:
                    wav_bytes, cache_hit = await pipeline.synthesize_wav_with_cache_status(
                        req.text,
                        preset_name=preset.name,
                        strict_markup=req.strict,
                    )
        except (MarkupParseError, KeyError, ValueError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except TTSError as exc:
            raise HTTPException(
                status_code=502,
                detail=_redact_tts_error_detail(str(exc), resolved_config, resolved_token),
            ) from exc

        cache_status = "HIT" if cache_hit else "MISS"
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
            def _format_frame(frame: SynthesisStreamFrame) -> str:
                payload = {
                    "index": frame.index,
                    "mode": frame.mode.value,
                    "text": frame.text,
                    "sample_rate": frame.sample_rate,
                    "duration_sec": round(frame.duration_sec, 6),
                    "is_transition": frame.is_transition,
                    "audio_wav_b64": base64.b64encode(frame.wav_bytes).decode("ascii"),
                }
                return json.dumps(payload, ensure_ascii=False) + "\n"

            try:
                cached_frames = pipeline.get_cached_stream(
                    req.text,
                    preset_name=preset.name,
                    strict_markup=req.strict,
                    max_chars=req.max_chars,
                )
                if cached_frames is not None:
                    for frame in cached_frames:
                        yield _format_frame(frame)
                    return

                async for frame in pipeline.synthesize_stream(
                    req.text,
                    preset_name=preset.name,
                    strict_markup=req.strict,
                    max_chars=req.max_chars,
                    segment_semaphore=synth_semaphore,
                ):
                    yield _format_frame(frame)
            except TTSError as exc:
                error_payload = {
                    "type": "error",
                    "error": "tts_error",
                    "detail": _redact_tts_error_detail(str(exc), resolved_config, resolved_token),
                }
                yield json.dumps(error_payload, ensure_ascii=False) + "\n"
                return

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
