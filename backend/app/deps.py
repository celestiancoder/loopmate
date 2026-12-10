"""FastAPI dependencies: the shared engine, the database session and the verified current user.

The user id comes only from the verified token (`sub`). Tests replace
`get_token_verifier` (or `get_current_user`) through `app.dependency_overrides`.
"""

import logging
import threading
from collections.abc import Iterator

from fastapi import Depends, FastAPI, Header, Request
from sqlalchemy import Engine
from sqlalchemy.orm import Session, sessionmaker

from app.ai.taste import make_memory_source
from app.ai.orchestrator import AiOrchestrator
from app.ai.providers.base import AiProvider
from app.ai.providers.registry import ProviderConfigError, get_provider
from app.ai.providers.rule_based import RuleBasedProvider
from app.auth.supabase_hs256 import SupabaseHS256Verifier
from app.auth.supabase_jwks import SupabaseJwksVerifier
from app.auth.verifier import AuthUser, TokenVerifier, auth_unavailable, unauthorized
from app.config import Settings
from app.db.engine import create_app_engine, describe_db_error, prewarm
from app.errors import AppError

log = logging.getLogger(__name__)


def db_unavailable() -> AppError:
    return AppError(503, "db_unavailable", "The database is temporarily unavailable.")


_engine_lock = threading.Lock()


def get_engine(app: FastAPI) -> Engine:
    """The app's one shared, pooled engine (also used by /health). Created on first use.

    No connection is opened here. Raises `db_unavailable` (503) when DATABASE_URL is missing.
    """
    state = app.state
    engine = getattr(state, "engine", None)
    if engine is None:
        with _engine_lock:  # two first requests at once must not build two engines
            engine = getattr(state, "engine", None)
            if engine is None:
                settings: Settings = state.settings
                try:
                    engine = create_app_engine(settings)
                except RuntimeError:
                    raise db_unavailable() from None
                state.session_factory = sessionmaker(bind=engine, expire_on_commit=False)
                state.engine = engine
    return engine


def _session_factory(request: Request) -> sessionmaker[Session]:
    state = request.app.state
    factory = getattr(state, "session_factory", None)
    if factory is None:
        get_engine(request.app)
        factory = state.session_factory
    return factory


def start_pool_prewarm(app: FastAPI) -> threading.Thread | None:
    """Open DB_PREWARM_CONNECTIONS pooled connections in a background thread.

    Never blocks or fails startup: no DATABASE_URL or an unreachable database only logs a warning.
    """
    settings: Settings = app.state.settings
    count = min(settings.db_prewarm_connections, settings.db_pool_size)
    if count <= 0 or not settings.database_url:
        return None

    def run() -> None:
        try:
            prewarm(get_engine(app), count)
        except Exception as err:  # noqa: BLE001
            log.warning("db pool prewarm failed (%s)", describe_db_error(err))

    thread = threading.Thread(target=run, name="db-prewarm", daemon=True)
    thread.start()
    return thread


def get_db(request: Request) -> Iterator[Session]:
    """One SQLAlchemy session per request. Closed (and rolled back if open) afterwards."""
    session = _session_factory(request)()
    try:
        yield session
    finally:
        session.close()


def _build_primary_provider(settings: Settings) -> AiProvider:
    """The configured provider. Falls back to rule-based (with a warning) when Gemini is not usable."""
    if settings.ai_provider.strip().lower() == "gemini" and not (settings.gemini_api_key and settings.gemini_model):
        log.warning("AI_PROVIDER=gemini but GEMINI_API_KEY or GEMINI_MODEL is missing; using the rule-based provider")
        return RuleBasedProvider()
    try:
        return get_provider(settings)
    except ProviderConfigError as exc:
        log.warning("AI provider is not available (%s); using the rule-based provider", exc)
        return RuleBasedProvider()


def get_orchestrator(request: Request, db: Session = Depends(get_db)) -> AiOrchestrator:
    """One orchestrator per request. The provider is built once per app and cached on app.state."""
    state = request.app.state
    provider = getattr(state, "ai_provider", None)
    if provider is None:
        provider = _build_primary_provider(state.settings)
        state.ai_provider = provider
    return AiOrchestrator(
        db,
        state.settings,
        primary=provider,
        fallback=RuleBasedProvider(),
        memory_source=make_memory_source(state.settings),
    )


def _build_verifier(settings: Settings) -> TokenVerifier:
    try:
        if settings.jwt_verify_mode == "hs256":
            return SupabaseHS256Verifier(
                secret=settings.supabase_jwt_secret or "",
                supabase_url=settings.supabase_url or "",
            )
        return SupabaseJwksVerifier(
            jwks_url=settings.supabase_jwks_url,
            supabase_url=settings.supabase_url or "",
        )
    except ValueError as exc:
        log.error("token verifier is not configured: %s", exc)
        raise auth_unavailable() from None


def get_token_verifier(request: Request) -> TokenVerifier:
    """Verifier chosen by JWT_VERIFY_MODE, built once per app."""
    state = request.app.state
    verifier = getattr(state, "token_verifier", None)
    if verifier is None:
        verifier = _build_verifier(state.settings)
        state.token_verifier = verifier
    return verifier


def get_current_user(
    request: Request,
    authorization: str | None = Header(default=None),
    verifier: TokenVerifier = Depends(get_token_verifier),
) -> AuthUser:
    """Read `Authorization: Bearer <token>` and return the verified user, or 401."""
    if not authorization:
        log.warning("token rejected: no_authorization_header")
        raise unauthorized()
    parts = authorization.split(" ")
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1]:
        log.warning("token rejected: malformed_authorization_header")
        raise unauthorized()
    user = verifier.verify(parts[1])
    # Only for the access log, which hashes it. Set after verification, from `sub` only.
    request.scope.setdefault("state", {})["user_id"] = user.id
    return user
