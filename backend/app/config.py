"""Application settings. Read from environment variables only (no config files)."""

from functools import lru_cache
from typing import Annotated

from pydantic import field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    # env_file is intentionally not set: environment only (Req 17 secrets rule).
    model_config = SettingsConfigDict(extra="ignore")

    database_url: str | None = None
    # Comma-separated list in the env var, e.g. "http://localhost:5173,https://app.example.com".
    allowed_origins: Annotated[list[str], NoDecode] = []
    max_body_bytes: int = 2 * 1024 * 1024  # Req 20.18 default 2 MB
    # Time allowed to open one connection. A far pooler needs about 6 round trips (TCP, SSL, TLS, auth):
    # at 400 ms that is 2.4 s, so 3 s timed out on slow moments. /health has its own short budget.
    db_connect_timeout_seconds: int = 10
    # Pool settings (see .env.example and app/db/engine.py).
    db_pool_size: int = 5
    db_max_overflow: int = 5
    db_pool_timeout_seconds: int = 10
    # Replace a pooled connection after this many seconds of age (a backstop; dead ones are caught by the ping).
    db_pool_recycle_seconds: int = 1800
    # Ping a pooled connection before reuse only if it sat idle at least this long. 0 = ping every reuse.
    db_ping_after_idle_seconds: int = 30
    # Connections opened in the background at startup, so the first request does not pay for them. 0 = off.
    db_prewarm_connections: int = 2
    # "direct", "session" or "transaction" (transaction = Supabase pooler, no prepared statements).
    db_connection_mode: str = "direct"
    # Auth (see app/auth). Server-side only. Issuer is derived from supabase_url.
    supabase_url: str | None = None
    supabase_jwks_url: str | None = None
    jwt_verify_mode: str = "jwks"  # "jwks" or "hs256"
    supabase_jwt_secret: str | None = None  # only read in hs256 mode
    # Public key, kept for reference. The service-role/secret key (SUPABASE_SERVICE_ROLE_KEY or
    # SUPABASE_SECRET_KEY) is deliberately NOT a setting: it is unused, and extra="ignore" skips it.
    supabase_publishable_key: str | None = None

    # AI (server-side only). See .env.example.
    ai_provider: str = "gemini"  # "gemini" or "rule_based"
    gemini_model: str | None = None
    gemini_api_key: str | None = None
    # Thinking effort for Gemini: minimal, low, medium, high, a token number, or off/default.
    gemini_thinking: str = "low"
    # Total budget for the Gemini call(s). The browser gives up 10 s later (AI_TIMEOUT_MS = this + 10 s in
    # frontend/src/api/aiClient.ts), so keep this 10 s or more below that. Testing value: 1000 s.
    ai_timeout_seconds: int = 1000
    prompt_version: str = "v1"
    # Optional override of the folder that holds prompts/<version>/. Default: backend/prompts.
    prompts_dir: str | None = None
    ai_cache_ttl_seconds: int = 3600
    # Taste_Profile (Req 11.11, P1): when a project has fewer than 5 decisions of its own, add a summary of the
    # user's decisions in their other projects, recent ones counting more. Off by default.
    taste_profile_enabled: bool = False
    # Quotas per verified user id.
    ai_quota_per_minute: int = 10
    ai_quota_per_day: int = 100
    # Guests (anonymous users) get a small allowance, so a script that creates many guests cannot use up the
    # Gemini quota. Each guest can still try the co-producer a few times.
    ai_anon_quota_per_minute: int = 2
    ai_anon_quota_per_day: int = 5
    # Guests with no activity for this many days are removed by the cleanup command.
    anon_cleanup_age_days: int = 30

    @field_validator("allowed_origins", mode="before")
    @classmethod
    def _split_origins(cls, v: object) -> object:
        if isinstance(v, str):
            return [o.strip() for o in v.split(",") if o.strip()]
        return v

    @field_validator("allowed_origins")
    @classmethod
    def _no_wildcard(cls, v: list[str]) -> list[str]:
        if "*" in v:
            raise ValueError("ALLOWED_ORIGINS must list explicit origins, not '*'")
        return v

    @field_validator("max_body_bytes")
    @classmethod
    def _positive(cls, v: int) -> int:
        if v <= 0:
            raise ValueError("MAX_BODY_BYTES must be positive")
        return v


@lru_cache
def get_settings() -> Settings:
    return Settings()
