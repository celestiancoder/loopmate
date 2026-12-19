"""App factory: CORS, request-id, body size limit and the one error envelope."""

import logging
import re
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import InterfaceError, OperationalError
from sqlalchemy.exc import TimeoutError as SATimeoutError
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.cors import CORSMiddleware
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.api.v1 import ai, decisions, health, me, projects, songs
from app.config import Settings, get_settings
from app.deps import start_pool_prewarm
from app.errors import AppError
from app.logging_config import AccessLogMiddleware, configure_logging
from app.schemas.ai import register_ai_components
from app.schemas.errors import STATUS_CODES, FieldError, build_error
from app.startup_checks import assert_no_exposed_secrets

log = logging.getLogger(__name__)

REQUEST_ID_HEADER = "x-request-id"
_SAFE_ID = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
API_PREFIX = "/api/v1"


def _request_id(scope: Scope) -> str:
    return scope.get("state", {}).get("request_id", "unknown")


def _error_response(
    request_id: str,
    status_code: int,
    code: str,
    message: str,
    *,
    details: list[FieldError] | None = None,
    retry_after_seconds: int | None = None,
) -> JSONResponse:
    headers = {"X-Request-ID": request_id}
    if retry_after_seconds is not None:
        headers["Retry-After"] = str(retry_after_seconds)
    return JSONResponse(
        build_error(
            code=code,
            message=message,
            request_id=request_id,
            details=details,
            retry_after_seconds=retry_after_seconds,
        ),
        status_code=status_code,
        headers=headers,
    )


class RequestIdMiddleware:
    """Takes a safe incoming X-Request-ID or makes a UUID; echoes it on every response."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        incoming = dict(scope["headers"]).get(REQUEST_ID_HEADER.encode(), b"").decode("latin-1")
        rid = incoming if _SAFE_ID.match(incoming) else str(uuid.uuid4())
        scope.setdefault("state", {})["request_id"] = rid

        async def send_with_id(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = [(k, v) for k, v in message.get("headers", []) if k.lower() != b"x-request-id"]
                headers.append((b"x-request-id", rid.encode()))
                message = {**message, "headers": headers}
            await send(message)

        await self.app(scope, receive, send_with_id)


class _BodyTooLarge(Exception):
    pass


class BodySizeLimitMiddleware:
    """Rejects with 413 from Content-Length before reading, and counts streamed bytes otherwise."""

    def __init__(self, app: ASGIApp, max_bytes: int) -> None:
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        declared = dict(scope["headers"]).get(b"content-length")
        if declared is not None:
            try:
                too_big = int(declared) > self.max_bytes
            except ValueError:
                too_big = False  # malformed length: server layer rejects it
            if too_big:
                await self._reject(scope, receive, send)
                return

        received = 0
        exceeded = False

        async def counting_receive() -> Message:
            nonlocal received, exceeded
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.max_bytes:
                    # FastAPI turns any exception raised while reading the body into a 400,
                    # so mark it and replace the app's response with the 413 below.
                    exceeded = True
                    raise _BodyTooLarge
            return message

        async def tracking_send(message: Message) -> None:
            if not exceeded:
                await send(message)

        try:
            await self.app(scope, counting_receive, tracking_send)
        except _BodyTooLarge:
            pass
        if exceeded:
            await self._reject(scope, receive, send)

    async def _reject(self, scope: Scope, receive: Receive, send: Send) -> None:
        mb = self.max_bytes / (1024 * 1024)
        response = _error_response(
            _request_id(scope),
            413,
            "payload_too_large",
            f"Request body is larger than the {mb:g} MB limit.",
        )
        await response(scope, receive, send)


def _field_name(loc: tuple) -> str:
    parts = [str(p) for p in loc if p not in ("body", "query", "path", "header", "cookie")]
    return ".".join(parts) if parts else ".".join(str(p) for p in loc)


async def _app_error_handler(request: Request, exc: AppError) -> JSONResponse:
    return _error_response(
        _request_id(request.scope),
        exc.status_code,
        exc.code,
        exc.message,
        details=exc.details,
        retry_after_seconds=exc.retry_after_seconds,
    )


async def _validation_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    # Field names and messages only. The submitted values are never echoed back.
    details = [FieldError(field=_field_name(e["loc"]), message=e["msg"]) for e in exc.errors()]
    names = ", ".join(dict.fromkeys(d.field for d in details))
    return _error_response(
        _request_id(request.scope),
        422,
        "validation_error",
        f"Invalid request. Check these fields: {names}.",
        details=details,
    )


async def _http_handler(request: Request, exc: StarletteHTTPException) -> JSONResponse:
    code = STATUS_CODES.get(exc.status_code, "http_error")
    message = exc.detail if isinstance(exc.detail, str) else code
    return _error_response(_request_id(request.scope), exc.status_code, code, message)


async def _db_error_handler(request: Request, exc: Exception) -> JSONResponse:
    # Connection failures and pool timeouts. Details only in logs.
    rid = _request_id(request.scope)
    log.warning("database unavailable request_id=%s (%s)", rid, type(exc).__name__)
    return _error_response(rid, 503, "db_unavailable", "The database is temporarily unavailable.")


async def _unhandled_handler(request: Request, exc: Exception) -> JSONResponse:
    # Details only in logs, never in the response.
    rid = _request_id(request.scope)
    log.error("unhandled error request_id=%s", rid, exc_info=exc)
    return _error_response(rid, 500, "internal_error", "Something went wrong on our side.")


@asynccontextmanager
async def _lifespan(app: FastAPI) -> AsyncIterator[None]:
    # Open pooled DB connections in the background; startup never waits for or fails on them.
    start_pool_prewarm(app)
    yield
    engine = getattr(app.state, "engine", None)
    if engine is not None:
        engine.dispose()  # close pooled connections cleanly so the pooler frees them at once


def create_app(settings: Settings | None = None) -> FastAPI:
    assert_no_exposed_secrets()
    settings = settings or get_settings()
    configure_logging(settings)
    # FastAPI's built-in OpenTelemetry layer is not used here; turn it off so a
    # mismatched opentelemetry-api can never break requests.
    app = FastAPI(
        title="AI Music Co-Producer API",
        version="1.0.0",
        lifespan=_lifespan,
        telemetry={"tracing": False, "metrics": False, "logs": False},
    )
    app.state.settings = settings

    app.add_exception_handler(AppError, _app_error_handler)
    app.add_exception_handler(RequestValidationError, _validation_handler)
    app.add_exception_handler(StarletteHTTPException, _http_handler)
    app.add_exception_handler(OperationalError, _db_error_handler)
    app.add_exception_handler(InterfaceError, _db_error_handler)
    app.add_exception_handler(SATimeoutError, _db_error_handler)
    app.add_exception_handler(Exception, _unhandled_handler)

    app.include_router(health.router, prefix=API_PREFIX)
    app.include_router(me.router, prefix=API_PREFIX)
    app.include_router(projects.router, prefix=API_PREFIX)
    app.include_router(decisions.router, prefix=API_PREFIX)
    app.include_router(ai.router, prefix=API_PREFIX)
    app.include_router(songs.router, prefix=API_PREFIX)
    register_ai_components(app)

    # Last added runs first (outermost): request id, then CORS, then size limit.
    app.add_middleware(BodySizeLimitMiddleware, max_bytes=settings.max_body_bytes)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
        expose_headers=["X-Request-ID", "Retry-After"],
    )
    app.add_middleware(AccessLogMiddleware)  # inside RequestIdMiddleware: needs the request id
    app.add_middleware(RequestIdMiddleware)
    return app


# Run with: uvicorn app.main:create_app --factory
